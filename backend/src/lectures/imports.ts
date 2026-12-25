import { createHash } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { AttendanceStatus, type Prisma } from '../generated/prisma/client.js';
import { lockOrganization, requireOrganizationBatch } from '../organizations/policy.js';
import { attendanceWorkbook, importLimit, readAttendanceWorkbook } from './workbook.js';
import { lockLecture } from './service.js';

type Context = { actorId: string; lectureId: string; batchId: string; organizationId: string | null };
const snapshotRow = z.object({ enrollmentId: z.uuid(), userId: z.uuid(), revision: z.number().int().nonnegative() });
const snapshotSchema = z.array(snapshotRow).max(importLimit);
const changeSchema = z.object({
  userId: z.uuid(), row: z.number().int(), revision: z.number().int().nonnegative(),
  status: z.enum(AttendanceStatus), previousStatus: z.enum(AttendanceStatus),
  remarks: z.string().nullable(), previousRemarks: z.string().nullable(), displayName: z.string(),
});
const errorsSchema = z.array(z.object({ row: z.number().int().nullable(), message: z.string() }));
type Changes = z.infer<typeof changeSchema>[];
type Errors = z.infer<typeof errorsSchema>;
const missing = () => new ApiError(404, 'NOT_FOUND', 'Attendance workbook or lecture batch was not found.');
const stale = () => new ApiError(409, 'ATTENDANCE_STALE', 'Attendance or authorization changed. Download a fresh workbook.');
const contextFilter = ({ actorId, lectureId, batchId, organizationId }: Context) => ({ actorId, lectureId, batchId, organizationId });
const historyFilter = ({ lectureId, batchId, organizationId }: Context) => ({ lectureId, batchId, organizationId });
const scope = (context: Context) => ({ organizationId: context.organizationId!, batchId: context.batchId });

async function batchAccess(transaction: Prisma.TransactionClient, context: Context, lock = false) {
  if (context.organizationId) {
    if (lock) await lockOrganization(transaction, context.organizationId);
    await requireOrganizationBatch(transaction, scope(context), context.actorId);
  }
  const pair = await transaction.lectureBatch.findUnique({
    where: { lectureId_batchId: { lectureId: context.lectureId, batchId: context.batchId } },
    select: {
      lecture: { select: { title: true, timezone: true, startsAt: true, rosterFrozenAt: true, status: true } },
      batch: { select: { name: true, version: { select: { title: true } } } },
    },
  });
  if (!pair) throw missing();
  return pair;
}

function markable(status: string, frozen: Date | null) {
  if (status === 'CANCELLED' || !frozen) {
    throw new ApiError(409, 'ROSTER_UNAVAILABLE', 'A frozen roster is required for a lecture that has not been cancelled.');
  }
}

async function scopedRows(transaction: Prisma.TransactionClient, context: Context) {
  const links = { batchId: context.batchId, ...(context.organizationId && { enrollment: { organizationId: context.organizationId } }) };
  const rows = await transaction.lectureRoster.findMany({
    where: {
      lectureId: context.lectureId, enrollments: {
        some: links,
        ...(context.organizationId && { none: { OR: [
          { enrollment: { organizationId: null } },
          { enrollment: { organizationId: { not: context.organizationId } } },
        ] } }),
      },
    },
    orderBy: [{ user: { displayName: 'asc' } }, { userId: 'asc' }], take: importLimit + 1,
    select: {
      userId: true, revision: true, status: true, remarks: true, user: { select: { displayName: true } },
      enrollments: { where: links, select: { enrollmentId: true }, take: 1 },
    },
  });
  if (rows.length > importLimit) throw new ApiError(422, 'ROSTER_LIMIT', 'The roster exceeds the workbook limit.');
  return rows.map(({ enrollments, user, ...row }) => ({ ...row, enrollmentId: enrollments[0].enrollmentId, displayName: user.displayName }));
}

export async function downloadAttendance(context: Context) {
  const workbook = await db.$transaction(async transaction => {
    const { lecture, batch } = await batchAccess(transaction, context);
    markable(lecture.status, lecture.rosterFrozenAt);
    const rows = await scopedRows(transaction, context);
    if (!rows.length) throw new ApiError(422, 'EMPTY_ROSTER', 'There are no attendance rows you can mark in this batch.');
    const template = await transaction.attendanceWorkbook.create({
      data: {
        ...contextFilter(context), expiresAt: new Date(Date.now() + 4 * 3_600_000),
        snapshot: rows.map(({ userId, enrollmentId, revision }) => ({ userId, enrollmentId, revision })),
      },
      select: { id: true },
    });
    return { token: template.id, lecture: lecture.title, batch: batch.name, course: batch.version.title,
      startsAt: lecture.startsAt, timezone: lecture.timezone,
      rows: rows.map(row => [row.enrollmentId, row.userId, row.displayName, row.status, row.remarks ?? '']),
    };
  }, { isolationLevel: 'RepeatableRead' });
  return attendanceWorkbook(workbook);
}

const previewFields = {
  id: true, rowCount: true, changes: true, errors: true, confirmedAt: true, expiresAt: true,
} as const;

function publicPreview(preview: Prisma.AttendanceImportGetPayload<{ select: typeof previewFields }>) {
  const changes = z.array(changeSchema).parse(preview.changes);
  const errors = errorsSchema.parse(preview.errors);
  return {
    id: preview.id, rowCount: preview.rowCount, confirmedAt: preview.confirmedAt, expiresAt: preview.expiresAt,
    changes, errors, canConfirm: errors.length === 0 && changes.length > 0 && preview.expiresAt > new Date() && !preview.confirmedAt,
  };
}

export async function previewAttendance(context: Context, file: Buffer) {
  // Authorize the selected batch before parsing a workbook and recheck inside the transaction.
  await db.$transaction(transaction => batchAccess(transaction, context));
  const parsed = await readAttendanceWorkbook(file);
  const checksum = createHash('sha256').update(file).digest('hex');
  return db.$transaction(async transaction => {
    await batchAccess(transaction, context, true);
    const template = await transaction.attendanceWorkbook.findFirst({
      where: { id: parsed.token, ...contextFilter(context) },
      select: { id: true, expiresAt: true, snapshot: true },
    });
    if (!template) throw missing();
    const lecture = await lockLecture(transaction, context.lectureId);
    const key = { workbookId_checksum: { workbookId: template.id, checksum } };
    const existing = await transaction.attendanceImport.findUnique({ where: key, select: previewFields });
    if (existing?.confirmedAt) return publicPreview(existing);
    if (template.expiresAt <= new Date()) throw stale();
    markable(lecture.status, lecture.rosterFrozenAt);
    if (existing) return publicPreview(existing);
    const snapshot = new Map(snapshotSchema.parse(template.snapshot).map(row => [row.enrollmentId, row]));
    const current = new Map((await scopedRows(transaction, context)).map(row => [row.enrollmentId, row]));
    const errors: Errors = [];
    const changes: Changes = [];
    const seen = new Set<string>();
    for (const row of parsed.rows) {
      const expected = snapshot.get(row.enrollmentId);
      const now = current.get(row.enrollmentId);
      if (!expected || row.userId !== expected.userId || !now || now.userId !== expected.userId) {
        errors.push({ row: row.row, message: 'The row identifiers do not match this authorized roster.' });
        continue;
      }
      if (seen.has(row.enrollmentId)) {
        errors.push({ row: row.row, message: 'This enrollment appears more than once.' });
        continue;
      }
      seen.add(row.enrollmentId);
      if (now.revision !== expected.revision) {
        errors.push({ row: row.row, message: 'Attendance changed since download. Download a fresh workbook.' });
        continue;
      }
      const status = z.enum(AttendanceStatus).safeParse(row.status);
      if (!status.success || (row.remarks?.length ?? 0) > 1000 || /[\x00-\x08\x0B\x0C\x0E-\x1F]/u.test(row.remarks ?? '')) {
        errors.push({ row: row.row, message: 'Choose a listed attendance status and keep remarks within 1,000 characters.' });
        continue;
      }
      if (status.data !== now.status || row.remarks !== now.remarks) {
        changes.push({ row: row.row, userId: now.userId, displayName: now.displayName, revision: now.revision,
          previousStatus: now.status, previousRemarks: now.remarks, status: status.data, remarks: row.remarks });
      }
    }
    if (seen.size !== snapshot.size) errors.push({ row: null, message: `${snapshot.size - seen.size} original roster rows are missing.` });
    const preview = await transaction.attendanceImport.create({
      data: { workbookId: template.id, checksum, rowCount: parsed.rows.length, changes, errors,
        expiresAt: new Date(Math.min(Date.now() + 3_600_000, template.expiresAt.getTime())) },
      select: previewFields,
    });
    return publicPreview(preview);
  }, { timeout: 15_000 });
}

export async function confirmAttendance(context: Context, id: string) {
  return db.$transaction(async transaction => {
    await batchAccess(transaction, context, true);
    const lecture = await lockLecture(transaction, context.lectureId);
    const preview = await transaction.attendanceImport.findFirst({
      where: { id, workbook: contextFilter(context) }, select: { ...previewFields, workbook: { select: { snapshot: true } } },
    });
    if (!preview) throw missing();
    const changes = z.array(changeSchema).parse(preview.changes);
    if (preview.confirmedAt) return { id, confirmedAt: preview.confirmedAt, changed: changes.length };
    markable(lecture.status, lecture.rosterFrozenAt);
    if (preview.expiresAt <= new Date()) throw stale();
    if (!changes.length || errorsSchema.parse(preview.errors).length) {
      throw new ApiError(422, 'IMPORT_NOT_READY', 'Preview a workbook with valid changes before confirming.');
    }
    const current = new Map((await scopedRows(transaction, context)).map(row => [row.enrollmentId, row]));
    if (snapshotSchema.parse(preview.workbook.snapshot).some(row => {
      const live = current.get(row.enrollmentId);
      return !live || live.userId !== row.userId || live.revision !== row.revision;
    })) throw stale();
    const now = new Date();
    const updated = await transaction.$executeRaw`
      UPDATE "LectureRoster" roster
      SET status = item.status::"AttendanceStatus", remarks = item.remarks, revision = roster.revision + 1,
        "markedById" = ${context.actorId}::uuid, "markedAt" = ${now.toISOString()}::timestamptz
      FROM jsonb_to_recordset(${JSON.stringify(changes)}::jsonb)
        AS item("userId" uuid, status text, remarks text, revision integer)
      WHERE roster."lectureId" = ${context.lectureId}::uuid AND roster."userId" = item."userId" AND roster.revision = item.revision
    `;
    if (updated !== changes.length) throw stale();
    await transaction.lectureEvent.createMany({
      data: changes.map(change => ({
        lectureId: context.lectureId, actorId: context.actorId, action: 'ATTENDANCE_MARKED',
        details: { userId: change.userId, previousStatus: change.previousStatus, status: change.status,
          previousRemarks: change.previousRemarks, remarks: change.remarks, revision: change.revision + 1,
          source: context.organizationId ? 'INSTITUTION_XLSX' : 'PLATFORM_XLSX',
          batchId: context.batchId, organizationId: context.organizationId, importId: id },
      })),
    });
    const imported = await transaction.attendanceImport.update({
      where: { id }, data: { confirmedAt: now }, select: { checksum: true },
    });
    await transaction.lectureEvent.create({
      data: { lectureId: context.lectureId, actorId: context.actorId, action: 'ATTENDANCE_IMPORTED',
        details: { id, changed: changes.length, checksum: imported.checksum,
          batchId: context.batchId, organizationId: context.organizationId },
      },
    });
    return { id, confirmedAt: now, changed: changes.length };
  }, { timeout: 20_000 });
}

export async function importErrors(context: Context, id: string) {
  return db.$transaction(async transaction => {
    await batchAccess(transaction, context);
    const row = await transaction.attendanceImport.findFirst({
      where: { id, workbook: contextFilter(context) }, select: { errors: true, expiresAt: true },
    });
    if (!row || row.expiresAt <= new Date()) throw missing();
    return 'Row,Error\r\n' + errorsSchema.parse(row.errors).map(error =>
      (error.row ?? '') + ',"' + error.message.replaceAll('"', '""') + '"\r\n',
    ).join('');
  }, { isolationLevel: 'RepeatableRead' });
}

export async function importHistory(context: Context) {
  return db.$transaction(async transaction => {
    await batchAccess(transaction, context);
    const rows = await transaction.attendanceImport.findMany({
      where: { workbook: historyFilter(context), confirmedAt: { not: null } },
      orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }], take: 51,
      select: { id: true, rowCount: true, confirmedAt: true, changes: true,
        workbook: { select: { actor: { select: { displayName: true } } } } },
    });
    return { rows: rows.slice(0, 50).map(row => ({
      id: row.id, rowCount: row.rowCount, changed: Array.isArray(row.changes) ? row.changes.length : 0,
      confirmedAt: row.confirmedAt, operator: row.workbook.actor.displayName,
    })), truncated: rows.length > 50 };
  }, { isolationLevel: 'RepeatableRead' });
}
