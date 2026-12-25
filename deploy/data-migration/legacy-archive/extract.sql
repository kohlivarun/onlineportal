-- Run against the socket-only legacy restore. No credentials, profile data, media URLs or access tokens are exported.
SET TIME ZONE 'UTC';

CREATE TEMP VIEW historical_runs AS
SELECT r.id, r."courseId" AS course_id, left(coalesce(nullif(btrim(r.name), ''), 'Legacy batch ' || r.id), 180) AS name,
  to_timestamp(r.start) AS starts_at, to_timestamp(r."end") AS ends_at
FROM runs r JOIN courses c ON c.id = r."courseId"
WHERE r.status::text = 'published' AND c.status::text = 'published'
  AND r."deletedAt" IS NULL AND c."deletedAt" IS NULL
  AND r.start > 0 AND r.start < r."end" AND to_timestamp(r."end") <= :'cutoff'::timestamptz;

CREATE TEMP VIEW historical_modules AS
SELECT r.id AS run_id, s.id AS section_id,
  (row_number() OVER (PARTITION BY r.id ORDER BY s."order" NULLS LAST, s.id) - 1)::int AS position,
  left(coalesce(nullif(btrim(s.name), ''), 'Legacy section ' || s.id), 180) AS title,
  coalesce(s.premium, false) AS premium, s.deadline, s.cascade_deadline
FROM historical_runs r JOIN sections s ON
  (s."runId" = r.id AND (s."courseId" IS NULL OR s."courseId" = r.course_id))
  OR (s."runId" IS NULL AND s."courseId" = r.course_id AND NOT EXISTS (
    SELECT 1 FROM sections other WHERE other."runId" = r.id AND other."deletedAt" IS NULL
      AND other.status::text = 'published' AND (other."courseId" IS NULL OR other."courseId" = r.course_id)
  ))
WHERE s."deletedAt" IS NULL AND s.status::text = 'published';

CREATE TEMP VIEW historical_attempts AS
SELECT a.id, a."runId" AS run_id, a."userId" AS learner_id, u.oneauth_id,
  a."createdAt" AS granted_at, a."end" AS source_expiry, coalesce(a.premium, false) AS premium,
  CASE
    WHEN a."deletedAt" IS NOT NULL THEN 'soft_deleted_attempt'
    WHEN a.revoked IS TRUE THEN 'revoked_attempt'
    WHEN u.id IS NULL THEN 'missing_learner'
    WHEN identity.id IS NULL THEN 'unmatched_oneauth_subject'
    WHEN identity.deleted THEN 'deleted_oneauth_subject'
    WHEN r.id IS NULL THEN 'batch_outside_archive_scope'
    WHEN a."createdAt" IS NULL OR a."createdAt" > :'cutoff'::timestamptz OR a."end" IS NULL OR
      a."end" <= 0 OR to_timestamp(a."end") > :'cutoff'::timestamptz THEN 'unsupported_access_window'
    ELSE 'eligible_history'
  END AS outcome
FROM run_attempts a
LEFT JOIN users u ON u.id = a."userId"
LEFT JOIN rehearsal_oneauth_subjects identity ON identity.id = u.oneauth_id
LEFT JOIN historical_runs r ON r.id = a."runId";

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

\copy (SELECT c.id, left(coalesce(nullif(btrim(c.title), ''), 'Legacy course ' || c.id), 180), left(coalesce(c.slug, ''), 100) FROM courses c WHERE EXISTS (SELECT 1 FROM historical_runs r WHERE r.course_id = c.id) ORDER BY c.id) TO 'courses.csv' CSV
\copy (SELECT id, course_id, name, starts_at, ends_at FROM historical_runs ORDER BY id) TO 'batches.csv' CSV
\copy (SELECT run_id, section_id, position, title, premium, deadline, cascade_deadline FROM historical_modules ORDER BY run_id, position) TO 'modules.csv' CSV
\copy (SELECT m.run_id, m.section_id, sc.id, c.id, (row_number() OVER (PARTITION BY m.run_id, m.section_id ORDER BY sc."order" NULLS LAST, sc.id)-1)::int, left(coalesce(nullif(btrim(c.title), ''), 'Legacy lesson ' || c.id), 180), c.contentable FROM historical_modules m JOIN section_contents sc ON sc."sectionId" = m.section_id JOIN contents c ON c.id = sc."contentId" WHERE sc."deletedAt" IS NULL AND c."deletedAt" IS NULL AND c.status::text = 'published' AND c.contentable IN ('lecture','video','document','code-challenge','qna','csv') ORDER BY m.run_id, m.position, sc."order" NULLS LAST, sc.id) TO 'lessons.csv' CSV
\copy (SELECT DISTINCT learner_id, oneauth_id FROM historical_attempts WHERE outcome = 'eligible_history' ORDER BY learner_id) TO 'learners.csv' CSV
\copy (SELECT id, run_id, learner_id, granted_at, source_expiry, premium FROM historical_attempts WHERE outcome = 'eligible_history' ORDER BY id) TO 'enrollments.csv' CSV
\copy (SELECT outcome, count(*) FROM historical_attempts GROUP BY outcome ORDER BY outcome) TO 'outcomes.csv' CSV

COMMIT;
