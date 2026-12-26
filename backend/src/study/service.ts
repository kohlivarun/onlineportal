import { randomUUID } from 'node:crypto';
import { withLearnerLesson } from '../curriculum/access.js';
import { ApiError } from '../errors.js';
import type { LessonStudy, Prisma, RevisionStatus } from '../generated/prisma/client.js';
import { videoReference, type PlaybackProvider } from './video.js';

import { bucketSeconds, watchCoverage } from './coverage.js';
const maximumVideoSeconds = 28800;
const unavailable = () => new ApiError(503, 'PLAYBACK_UNAVAILABLE', 'Protected video playback is not available for this lesson.');

function key(enrollmentId: string, batchLessonId: string) {
  return { enrollmentId_batchLessonId: { enrollmentId, batchLessonId } };
}

function save(transaction: Prisma.TransactionClient, enrollmentId: string, batchLessonId: string, batchId: string,
  data: Partial<Pick<LessonStudy,
    'note' | 'noteUpdatedAt' | 'coveredAt' | 'revision' | 'firstOpenedAt' | 'lastOpenedAt' | 'playbackId' |
    'playbackSequence' | 'lastSampleAt' | 'videoSecond' | 'segmentStartSecond'>>) {
  return transaction.lessonStudy.upsert({
    where: key(enrollmentId, batchLessonId),
    create: { enrollmentId, batchLessonId, batchId, ...data },
    update: data,
  });
}

function progress(state: LessonStudy | null, buckets: number, duration: number | null) {
  return {
    note: state?.note ?? null,
    noteUpdatedAt: state?.noteUpdatedAt ?? null,
    revision: state?.revision ?? 'NOT_STARTED',
    firstOpenedAt: state?.firstOpenedAt ?? null,
    lastOpenedAt: state?.lastOpenedAt ?? null,
    videoSecond: state?.videoSecond ?? null,
    durationSeconds: duration,
    ...watchCoverage(buckets, duration),
  };
}

export function readStudy(userId: string, enrollmentId: string, lessonId: string) {
  return withLearnerLesson(enrollmentId, lessonId, userId, async (transaction, lesson) => {
    const state = await transaction.lessonStudy.findUnique({
      where: key(enrollmentId, lessonId), include: { _count: { select: { watched: true } } },
    });
    return progress(state, state?._count.watched ?? 0, lesson.durationSeconds);
  });
}

export function updateStudy(userId: string, enrollmentId: string, lessonId: string,
  changes: { note?: string | null; revision?: RevisionStatus }) {
  return withLearnerLesson(enrollmentId, lessonId, userId, async (transaction, _lesson, batch) => {
    const state = await save(transaction, enrollmentId, lessonId, batch.id, {
      ...changes, ...(changes.note !== undefined && { noteUpdatedAt: new Date() }),
    });
    return { note: state.note, noteUpdatedAt: state.noteUpdatedAt, revision: state.revision };
  }, true);
}

export function markCovered(userId: string, enrollmentId: string, lessonId: string) {
  return withLearnerLesson(enrollmentId, lessonId, userId, async (transaction, lesson, batch) => {
    if (!lesson.covered) await save(transaction, enrollmentId, lessonId, batch.id, { coveredAt: new Date() });
  }, true);
}

export function markOpened(userId: string, enrollmentId: string, lessonId: string) {
  return withLearnerLesson(enrollmentId, lessonId, userId, async (transaction, _lesson, batch) => {
    const previous = await transaction.lessonStudy.findUnique({
      where: key(enrollmentId, lessonId), select: { firstOpenedAt: true },
    });
    const now = new Date();
    await save(transaction, enrollmentId, lessonId, batch.id, {
      firstOpenedAt: previous?.firstOpenedAt ?? now, lastOpenedAt: now,
    });
  }, true);
}

export async function startPlayback(userId: string, enrollmentId: string, lessonId: string, provider?: PlaybackProvider) {
  const grant = await withLearnerLesson(enrollmentId, lessonId, userId, async (_transaction, lesson, _batch, accessEnd) => {
    const source = lesson.type === 'VIDEO' && lesson.assetRef && videoReference(lesson.assetRef);
    if (!source) throw unavailable();
    if (source.provider === 'youtube') return source;
    const ttl = Math.min(120, Math.floor((accessEnd.getTime() - Date.now()) / 1000));
    if (ttl < 10) throw unavailable();
    return { ...source, ttl };
  });
  if (grant.provider === 'youtube') return grant;
  if (!provider) throw unavailable();
  const token = await provider(grant.videoId, grant.ttl);
  return withLearnerLesson(enrollmentId, lessonId, userId, async (transaction, lesson, batch) => {
    const playbackId = randomUUID();
    const state = await save(transaction, enrollmentId, lessonId, batch.id, {
      playbackId, playbackSequence: 0, lastSampleAt: null, segmentStartSecond: null,
    });
    return { provider: 'vdocipher' as const, ...token, playbackId, resumeSecond: state.videoSecond, durationSeconds: lesson.durationSeconds };
  }, true);
}

export function samplePlayback(userId: string, enrollmentId: string, lessonId: string,
  sample: { playbackId: string; sequence: number; position: number; continuous: boolean }) {
  return withLearnerLesson(enrollmentId, lessonId, userId, async (transaction, lesson) => {
    const state = await transaction.lessonStudy.findUnique({ where: key(enrollmentId, lessonId) });
    if (lesson.type !== 'VIDEO' || !state || state.playbackId !== sample.playbackId) {
      throw new ApiError(409, 'PLAYBACK_SESSION_CHANGED', 'Start playback again to continue saving your position.');
    }
    if (sample.position > (lesson.durationSeconds ?? maximumVideoSeconds)) {
      throw new ApiError(422, 'POSITION_OUT_OF_RANGE', 'The video position is outside its configured duration.');
    }

    if (sample.sequence > state.playbackSequence) {
      const now = new Date();
      const elapsed = state.lastSampleAt ? (now.getTime() - state.lastSampleAt.getTime()) / 1000 : 0;
      const before = state.videoSecond ?? sample.position;
      const delta = sample.position - before;
      const credible = sample.continuous && elapsed >= 1.25 && elapsed <= 22 && delta > 0 && delta <= elapsed * 2.5 + 2;
      const segmentStart = credible ? state.segmentStartSecond ?? before : sample.position;

      if (credible) {
        const first = Math.max(Math.ceil(segmentStart / bucketSeconds), Math.floor(before / bucketSeconds));
        const limit = Math.floor(sample.position / bucketSeconds);
        if (limit > first) {
          await transaction.videoWatchBucket.createMany({
            data: Array.from({ length: limit - first }, (_, offset) =>
              ({ enrollmentId, batchLessonId: lessonId, bucket: first + offset })),
            skipDuplicates: true,
          });
        }
      }

      await transaction.lessonStudy.update({
        where: key(enrollmentId, lessonId),
        data: { videoSecond: sample.position, playbackSequence: sample.sequence, lastSampleAt: now, segmentStartSecond: segmentStart },
      });
    }
  }, true);
}
