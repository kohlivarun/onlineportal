import { z } from 'zod';
import { LessonType, ResourceType } from '../generated/prisma/client.js';
import { videoReference } from '../study/video.js';

export const uuid = z.uuid();
const title = z.string().trim().min(1).max(180);
const description = z.string().trim().max(4000);
const internalRef = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
export const deferred = (type: LessonType) => type === 'MCQ' || type === 'CODING_QUESTION';
const windowTime = z.iso.datetime({ offset: true }).transform(value => new Date(value));

function normalizeVideoReference(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return value;
  let id: string | null = null;
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
  if (['youtube.com', 'www.youtube.com'].includes(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else if (/^\/(embed|shorts)\//.test(url.pathname)) id = url.pathname.split('/')[2];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? 'youtube/' + id : value;
}

function https(value: string, youtube = false) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (!youtube || ['www.youtube.com', 'youtube.com', 'youtu.be'].includes(url.hostname));
  } catch {
    return false;
  }
}

const lessonInput = z.object({
  title,
  description,
  type: z.enum(LessonType),
  required: z.boolean(),
  assetRef: z.string().trim().min(1).max(400).optional(),
  durationSeconds: z.number().int().min(1).max(28800).optional(),
}).strict().transform(item => item.type === 'VIDEO' && item.assetRef ? { ...item, assetRef: normalizeVideoReference(item.assetRef) } : item).superRefine((item, ctx) => {
  if (item.required && deferred(item.type)) {
    ctx.addIssue({ code: 'custom', path: ['required'], message: 'Pending assessments cannot block progression.' });
  }
  if (item.assetRef && (item.type === 'VIDEO' ? !videoReference(item.assetRef)
    : !internalRef.test(item.assetRef) || item.assetRef.split('/').includes('..'))) {
    ctx.addIssue({ code: 'custom', path: ['assetRef'], message: 'Enter a provider ID or private object reference.' });
  }
  if (item.durationSeconds !== undefined && !['VIDEO', 'MCQ', 'CODING_QUESTION'].includes(item.type)) {
    ctx.addIssue({ code: 'custom', path: ['durationSeconds'], message: 'Duration can be configured for videos, quizzes, and coding rounds.' });
  }
});

const resource = z.object({
  title,
  type: z.enum(ResourceType),
  reference: z.string().trim().min(1).max(2048),
}).strict().refine(item => {
  if (item.type === 'YOUTUBE' || item.type === 'LINK') return https(item.reference, item.type === 'YOUTUBE');
  return item.reference.length <= 400 && internalRef.test(item.reference) && !item.reference.split('/').includes('..');
}, { path: ['reference'], message: 'Enter an approved HTTPS link or a private object reference.' });

export const draftInput = z.object({
  revision: z.number().int().nonnegative(),
  title,
  description,
  modules: z.array(z.object({ title, lessons: z.array(lessonInput).max(40) }).strict()).max(24),
  resources: z.array(resource).max(30),
}).strict();
export type DraftInput = z.infer<typeof draftInput>;

export const courseInput = z.object({
  slug: z.string().trim().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title,
  description,
}).strict();

const delivery = z.enum(['CLASSROOM', 'LIVE', 'ONLINE']);
export const batchInput = z.object({
  delivery: delivery.optional(),
  versionId: uuid,
  name: title,
  timezone: z.string().trim().max(80).refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value); }
    catch { return false; }
  }, 'Enter an IANA timezone.'),
  startsAt: windowTime,
  endsAt: windowTime,
  modules: z.array(z.object({
    moduleId: uuid,
    releasesAt: windowTime,
    deadlineAt: windowTime,
    lessons: z.array(z.object({ lessonId: uuid, releasesAt: windowTime }).strict()).max(40).default([]),
  }).strict()).min(1).max(24),
}).strict();
export type BatchInput = z.infer<typeof batchInput>;
export const batchWindowInput = z.object({ name: title, startsAt: windowTime, endsAt: windowTime, delivery: delivery.optional() }).strict()
  .refine(item => item.startsAt < item.endsAt);
export const lessonReleaseInput = z.object({ releasesAt: windowTime }).strict();

export const batchContentInput = z.object({
  revision: z.number().int().nonnegative(),
  restrictPrevious: z.boolean(),
  sections: z.array(z.object({
    id: uuid, releasesAt: windowTime, deadlineAt: windowTime,
    lessons: z.array(z.object({
      id: uuid, releasesAt: windowTime.nullable(), deadlineAt: windowTime.nullable(),
    }).strict()),
  }).strict()),
}).strict();
