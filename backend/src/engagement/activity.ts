import { db } from '../db.js';
import { firstVisibleBatchStart } from '../curriculum/enrollment-window.js';
import { config } from '../config.js';

const span = 365;
const dayMilliseconds = 86_400_000;
const dateOrder = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.CLASSROOM_ACTIVITY_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

function dayKey(value: Date) {
  const parts = Object.fromEntries(dateOrder.formatToParts(value).map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function shift(day: string, amount: number) {
  return new Date(Date.parse(day + 'T00:00:00Z') + amount * dayMilliseconds).toISOString().slice(0, 10);
}

export async function learningActivity(userId: string, now = new Date()) {
  const timezone = config.CLASSROOM_ACTIVITY_TIMEZONE;
  const today = dayKey(now);
  const first = shift(today, 1 - span);
  const records = await db.$queryRaw<{ date: string; completed: number; last: Date }[]>`
    SELECT to_char(timezone(${timezone}::text, completion."completedAt"), 'YYYY-MM-DD') AS date,
      count(*)::int AS completed, max(completion."completedAt") AS last
    FROM "LessonCompletion" completion
    JOIN "Enrollment" enrollment ON enrollment.id = completion."enrollmentId"
    JOIN "Batch" batch ON batch.id = enrollment."batchId"
    WHERE batch."startsAt" >= ${firstVisibleBatchStart}
      AND enrollment."userId" = ${userId}::uuid
      AND completion."completedAt" <= ${now.toISOString()}::timestamptz
      AND completion."completedAt" >= (${first}::date::timestamp AT TIME ZONE ${timezone}::text)
      AND (enrollment."revokedAt" IS NULL OR completion."completedAt" <= enrollment."revokedAt")
    GROUP BY 1 ORDER BY 1
  `;
  const active = new Set(records.map(record => record.date));
  let longest = 0;
  let streak = 0;
  for (let offset = 0; offset < span; offset++) {
    streak = active.has(shift(first, offset)) ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  const recent = Array.from({ length: 35 }, (_, index) => shift(today, index - 34));
  let current = 0;
  const end = active.has(today) ? today : shift(today, -1);
  while (active.has(shift(end, -current))) current++;
  return {
    timezone, today, current, longest, windowDays: span,
    lastActivity: records.at(-1)?.last ?? null,
    days: recent.map(date => ({ date, completed: records.find(record => record.date === date)?.completed ?? 0 })),
  };
}
