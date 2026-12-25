import { db } from '../db.js';
import { config } from '../config.js';
import { calendarEnrollments } from '../curriculum/access.js';

import { audience } from './events.js';

type DisplayEntry = {
  id: string;
  kind: string;
  at: Date;
  title: string;
  state?: string;
  lessonId?: string;
  eventId?: string;
  canOpen?: boolean;
  canViewEvent?: boolean;
};

export async function learnerCalendar(userId: string, from: Date, to: Date, enrollmentId?: string) {
  return db.$transaction(async transaction => {
    const now = new Date();
    const scope = await calendarEnrollments(transaction, userId, now, from, to, enrollmentId);
    const batchIds = [...new Set(scope.enrollments.map(row => row.batchId))];
    const events = await transaction.batchEvent.findMany({
      where: {
        batchId: { in: batchIds },
        publishedAt: { not: null }, canceledAt: null, startsAt: { gte: from, lt: to },
        AND: [
          { OR: [{ kind: { not: 'ANNOUNCEMENT' } }, { startsAt: { lte: now } }] },
          { OR: scope.enrollments.map(row => ({ batchId: row.batchId, OR: audience(row.id, row.organizationId) })) },
        ],
      },
      select: { id: true, batchId: true, kind: true, startsAt: true, title: true },
      take: 1001, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
    const entries = scope.enrollments.flatMap(enrollment => {
      const batch: DisplayEntry[] = [
        { id: 'start', kind: 'BATCH_START', at: enrollment.startsAt, title: enrollment.name },
        { id: 'end', kind: 'BATCH_END', at: enrollment.endsAt, title: enrollment.name },
      ];
      const schedule: DisplayEntry[] = enrollment.modules.flatMap(module => [
        { id: module.id + ':release', kind: 'MODULE_RELEASE', at: module.releasesAt, title: module.title, state: module.state },
        { id: module.id + ':deadline', kind: 'MODULE_DEADLINE', at: module.deadlineAt, title: module.title, state: module.state },
        ...module.lessons.map(lesson => ({
          id: lesson.id, kind: 'LESSON_RELEASE', at: lesson.releasesAt, title: lesson.title,
          lessonId: lesson.id, canOpen: lesson.open,
          state: lesson.open ? 'AVAILABLE' : lesson.releasesAt > now ? 'UPCOMING' : 'LOCKED',
        })),
      ]);
      const upcoming = events.filter(event => event.batchId === enrollment.batchId).map(event => ({
        id: event.id, kind: event.kind, at: event.startsAt, title: event.title, eventId: event.id,
        canViewEvent: enrollment.startsAt <= now,
      }));
      return [...batch, ...schedule, ...upcoming].filter(entry => entry.at >= from && entry.at < to)
        .map(entry => ({
          ...entry, id: enrollment.id + ':' + entry.id,
          enrollmentId: enrollment.id, batchName: enrollment.name, courseTitle: enrollment.title, timezone: enrollment.timezone,
        }));
    });
    const lectures = await transaction.lecture.findMany({
      where: {
        startsAt: { gte: from, lt: to }, status: { not: 'CANCELLED' },
        batches: { some: { batchId: { in: batchIds } } },
      },
      select: { id: true, title: true, startsAt: true, timezone: true, type: true,
        batches: { where: { batchId: { in: batchIds } }, select: { batchId: true } } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 1001,
    });
    const lectureEntries = lectures.map(lecture => {
      const associated = scope.enrollments.filter(enrollment => lecture.batches.some(batch => batch.batchId === enrollment.batchId));
      return {
        id: 'lecture:' + lecture.id, lectureId: lecture.id, kind: 'LECTURE', title: lecture.title,
        at: lecture.startsAt, timezone: lecture.timezone, delivery: lecture.type,
        courseTitle: [...new Set(associated.map(row => row.title))].join(', '),
        batchName: [...new Set(associated.map(row => row.name))].join(', '),
        canViewEvent: associated.some(row => row.startsAt <= now),
      };
    });
    const combined = [...entries, ...lectureEntries];
    combined.sort((left, right) => left.at.getTime() - right.at.getTime() || left.id.localeCompare(right.id));
    return {
      timezone: enrollmentId ? scope.enrollments[0].timezone : config.CLASSROOM_ACTIVITY_TIMEZONE,
      entries: combined.slice(0, 1000), truncated: scope.capped || combined.length > 1000 || events.length > 1000 || lectures.length > 1000,
    };
  }, { isolationLevel: 'RepeatableRead' });
}
