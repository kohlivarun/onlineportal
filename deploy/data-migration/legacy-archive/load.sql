-- These projected records describe ended enrollments. This importer does not create active access.
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL TIME ZONE 'UTC';
SELECT set_config('classroom.archive_cutoff', :'cutoff', true) AS archive_cutoff \gset
SELECT set_config('classroom.archive_fingerprint', :'fingerprint', true) AS archive_fingerprint \gset

CREATE TEMP TABLE source_courses (id bigint PRIMARY KEY, title varchar(180) NOT NULL, slug varchar(100) NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE source_batches (
  id bigint PRIMARY KEY, course_id bigint NOT NULL, name varchar(180) NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL
) ON COMMIT DROP;
CREATE TEMP TABLE source_modules (
  run_id bigint, section_id bigint, position int NOT NULL, title varchar(180) NOT NULL, premium boolean NOT NULL,
  deadline int, cascade_deadline int, PRIMARY KEY (run_id, section_id)
) ON COMMIT DROP;
CREATE TEMP TABLE source_lessons (
  run_id bigint, section_id bigint, relation_id bigint, content_id bigint NOT NULL, position int NOT NULL,
  title varchar(180) NOT NULL, kind text NOT NULL, PRIMARY KEY (run_id, relation_id)
) ON COMMIT DROP;
CREATE TEMP TABLE source_learners (id bigint PRIMARY KEY, oneauth_id bigint NOT NULL UNIQUE) ON COMMIT DROP;
CREATE TEMP TABLE source_enrollments (
  id bigint PRIMARY KEY, run_id bigint NOT NULL, learner_id bigint NOT NULL, granted_at timestamptz NOT NULL,
  source_expiry bigint NOT NULL, premium boolean NOT NULL, UNIQUE (run_id, learner_id)
) ON COMMIT DROP;
CREATE TEMP TABLE source_outcomes (outcome text PRIMARY KEY, count int NOT NULL) ON COMMIT DROP;

\copy source_courses FROM 'courses.csv' CSV
\copy source_batches FROM 'batches.csv' CSV
\copy source_modules FROM 'modules.csv' CSV
\copy source_lessons FROM 'lessons.csv' CSV
\copy source_learners FROM 'learners.csv' CSV
\copy source_enrollments FROM 'enrollments.csv' CSV
\copy source_outcomes FROM 'outcomes.csv' CSV

CREATE TEMP VIEW expected_counts AS SELECT jsonb_build_object(
  'courses', (SELECT count(*) FROM source_courses),
  'batches', (SELECT count(*) FROM source_batches),
  'modules', (SELECT count(*) FROM source_modules),
  'lessons', (SELECT count(*) FROM source_lessons),
  'learners', (SELECT count(*) FROM source_learners),
  'enrollments', (SELECT count(*) FROM source_enrollments)
) AS counts;

DO $checks$
DECLARE archive_cutoff timestamptz := current_setting('classroom.archive_cutoff')::timestamptz;
BEGIN
  IF current_database() <> 'classroom_history_rehearsal' OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'Legacy import requires the isolated socket-only target';
  END IF;
  IF archive_cutoff > statement_timestamp() OR EXISTS (
    SELECT 1 FROM source_batches WHERE ends_at > archive_cutoff OR starts_at >= ends_at
  ) OR EXISTS (
    SELECT 1 FROM source_enrollments WHERE to_timestamp(source_expiry) > archive_cutoff OR granted_at > archive_cutoff
  ) THEN
    RAISE EXCEPTION 'The historical importer cannot process current or future access';
  END IF;
  IF (SELECT count(*) FROM source_enrollments) <> coalesce(
    (SELECT count FROM source_outcomes WHERE outcome = 'eligible_history'), 0
  ) THEN
    RAISE EXCEPTION 'Projected enrollment counts do not balance';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "LegacyImportRun" WHERE source = 'amoeba.archive' AND (
      cutoff <> archive_cutoff OR fingerprint <> current_setting('classroom.archive_fingerprint') OR
      "rowCounts" <> (SELECT counts FROM expected_counts)
    )
  ) THEN
    RAISE EXCEPTION 'This rehearsal database already contains a different source projection';
  END IF;
END
$checks$;

SELECT EXISTS(SELECT 1 FROM "LegacyImportRun" WHERE source = 'amoeba.archive') AS replay \gset
\if :replay
\else
DO $fresh$
BEGIN
  IF EXISTS (SELECT 1 FROM "User") OR EXISTS (SELECT 1 FROM "Course")
    OR EXISTS (SELECT 1 FROM "LegacyLearningRef") THEN
    RAISE EXCEPTION 'First historical import requires an empty Classroom target';
  END IF;
END
$fresh$;

INSERT INTO "LegacyLearningRef" ("source","sourceKey","entity","targetId","details")
SELECT 'amoeba.public.courses', id::text, 'COURSE'::"LegacyLearningEntity", gen_random_uuid(), jsonb_build_object('originalSlug',slug) FROM source_courses
UNION ALL
SELECT 'amoeba.public.runs', id::text, 'COURSE_VERSION'::"LegacyLearningEntity", gen_random_uuid(), jsonb_build_object('courseId',course_id) FROM source_batches
UNION ALL
SELECT 'amoeba.public.runs', id::text, 'BATCH'::"LegacyLearningEntity", gen_random_uuid(), jsonb_build_object('courseId',course_id) FROM source_batches
UNION ALL
SELECT 'amoeba.public.sections', run_id||':'||section_id, 'MODULE'::"LegacyLearningEntity", gen_random_uuid(),
  jsonb_build_object('runId',run_id,'sectionId',section_id,'premium',premium,'legacyDeadline',deadline,'legacyCascadeDeadline',cascade_deadline) FROM source_modules
UNION ALL
SELECT 'amoeba.public.section_contents', run_id||':'||relation_id, 'LESSON'::"LegacyLearningEntity", gen_random_uuid(),
  jsonb_build_object('runId',run_id,'contentId',content_id,'sourceType',kind) FROM source_lessons
UNION ALL
SELECT 'amoeba.public.run_attempts', id::text, 'ENROLLMENT'::"LegacyLearningEntity", gen_random_uuid(),
  jsonb_build_object('runId',run_id,'legacyGrantedAt',granted_at,'legacyExpiryEpoch',source_expiry,'premium',premium) FROM source_enrollments;

INSERT INTO "Course" (id,slug)
SELECT ref."targetId", 'amoeba-course-' || c.id
FROM source_courses c JOIN "LegacyLearningRef" ref ON ref.entity = 'COURSE' AND ref."sourceKey" = c.id::text;

INSERT INTO "CourseVersion" (id,"courseId",number,title,description,"publishedAt","archivedAt")
SELECT version."targetId", course."targetId", row_number() OVER (PARTITION BY b.course_id ORDER BY b.starts_at,b.id)::int,
  c.title, '', current_setting('classroom.archive_cutoff')::timestamptz, current_setting('classroom.archive_cutoff')::timestamptz
FROM source_batches b JOIN source_courses c ON c.id = b.course_id
JOIN "LegacyLearningRef" course ON course.entity = 'COURSE' AND course."sourceKey" = c.id::text
JOIN "LegacyLearningRef" version ON version.entity = 'COURSE_VERSION' AND version."sourceKey" = b.id::text;

INSERT INTO "Batch" (id,"versionId",name,timezone,"startsAt","endsAt")
SELECT batch."targetId", version."targetId", b.name, 'UTC', b.starts_at, b.ends_at
FROM source_batches b
JOIN "LegacyLearningRef" batch ON batch.entity = 'BATCH' AND batch."sourceKey" = b.id::text
JOIN "LegacyLearningRef" version ON version.entity = 'COURSE_VERSION' AND version."sourceKey" = b.id::text;

INSERT INTO "CourseModule" (id,"versionId",position,title)
SELECT module."targetId", version."targetId", m.position, m.title
FROM source_modules m
JOIN "LegacyLearningRef" module ON module.entity = 'MODULE' AND module."sourceKey" = m.run_id||':'||m.section_id
JOIN "LegacyLearningRef" version ON version.entity = 'COURSE_VERSION' AND version."sourceKey" = m.run_id::text;

INSERT INTO "Lesson" (id,"moduleId",position,type,title,description,required)
SELECT lesson."targetId", module."targetId", l.position, (CASE l.kind
  WHEN 'lecture' THEN 'VIDEO' WHEN 'video' THEN 'VIDEO' WHEN 'document' THEN 'NOTES'
  WHEN 'code-challenge' THEN 'CODING_QUESTION' WHEN 'qna' THEN 'MCQ' WHEN 'csv' THEN 'DATA_SCIENCE_ASSIGNMENT'
  END)::"LessonType", l.title, '', false
FROM source_lessons l
JOIN "LegacyLearningRef" module ON module.entity = 'MODULE' AND module."sourceKey" = l.run_id||':'||l.section_id
JOIN "LegacyLearningRef" lesson ON lesson.entity = 'LESSON' AND lesson."sourceKey" = l.run_id||':'||l.relation_id;

INSERT INTO "BatchModule" (id,"batchId","versionId","moduleId","releasesAt","deadlineAt")
SELECT gen_random_uuid(), b.id,b."versionId", "CourseModule".id,b."startsAt",b."endsAt"
FROM "Batch" b JOIN "CourseModule" ON "CourseModule"."versionId" = b."versionId";

INSERT INTO "BatchLesson" (id,"batchModuleId","moduleId","batchId","lessonId","releasesAt")
SELECT gen_random_uuid(), bm.id,bm."moduleId",bm."batchId", l.id,bm."releasesAt"
FROM "BatchModule" bm JOIN "Lesson" l ON l."moduleId" = bm."moduleId";

CREATE TEMP TABLE target_learners ON COMMIT DROP AS SELECT *,gen_random_uuid() AS target_id FROM source_learners;
INSERT INTO "User" (id,"displayName",role,"verifiedAt","updatedAt")
SELECT target_id, 'Legacy learner ' || id, 'STUDENT', statement_timestamp(), statement_timestamp() FROM target_learners;
INSERT INTO "AuthIdentity" (id,provider,subject,"userId")
SELECT gen_random_uuid(), 'ONEAUTH', oneauth_id::text, target_id FROM target_learners;
INSERT INTO "LegacyUserRef" (source,key,"userId")
SELECT 'amoeba.public.users', id::text, target_id FROM target_learners;

INSERT INTO "Enrollment" (id,"userId","batchId","grantedAt")
SELECT enrollment."targetId", learner.target_id, batch."targetId", e.granted_at
FROM source_enrollments e JOIN target_learners learner ON learner.id = e.learner_id
JOIN "LegacyLearningRef" batch ON batch.entity = 'BATCH' AND batch."sourceKey" = e.run_id::text
JOIN "LegacyLearningRef" enrollment ON enrollment.entity = 'ENROLLMENT' AND enrollment."sourceKey" = e.id::text;

INSERT INTO "LegacyImportRun" (source,cutoff,fingerprint,"rowCounts")
SELECT 'amoeba.archive', current_setting('classroom.archive_cutoff')::timestamptz,
  current_setting('classroom.archive_fingerprint'), counts FROM expected_counts;
\endif

DO $verify$
BEGIN
  IF (SELECT count(*) FROM "Course") <> (SELECT count(*) FROM source_courses) OR
     (SELECT count(*) FROM "CourseVersion") <> (SELECT count(*) FROM source_batches) OR
     (SELECT count(*) FROM "Batch") <> (SELECT count(*) FROM source_batches) OR
     (SELECT count(*) FROM "CourseModule") <> (SELECT count(*) FROM source_modules) OR
     (SELECT count(*) FROM "BatchModule") <> (SELECT count(*) FROM source_modules) OR
     (SELECT count(*) FROM "Lesson") <> (SELECT count(*) FROM source_lessons) OR
     (SELECT count(*) FROM "BatchLesson") <> (SELECT count(*) FROM source_lessons) OR
     (SELECT count(*) FROM "Enrollment") <> (SELECT count(*) FROM source_enrollments) OR
     (SELECT count(*) FROM "AuthIdentity" WHERE provider = 'ONEAUTH') <> (SELECT count(*) FROM source_learners) OR
     (SELECT count(*) FROM "User") <> (SELECT count(*) FROM source_learners) OR
     (SELECT count(*) FROM "Credential") <> 0 OR
     EXISTS (SELECT 1 FROM "Batch" WHERE "endsAt" > current_setting('classroom.archive_cutoff')::timestamptz) THEN
    RAISE EXCEPTION 'Historical import verification failed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM source_enrollments s
    LEFT JOIN "LegacyLearningRef" ref ON ref.entity = 'ENROLLMENT' AND ref."sourceKey" = s.id::text
    LEFT JOIN "Enrollment" e ON e.id = ref."targetId"
    LEFT JOIN "LegacyLearningRef" b ON b.entity = 'BATCH' AND b."sourceKey" = s.run_id::text
    LEFT JOIN "LegacyUserRef" u ON u.source = 'amoeba.public.users' AND u.key = s.learner_id::text
    WHERE e.id IS NULL OR e."batchId" IS DISTINCT FROM b."targetId" OR e."userId" IS DISTINCT FROM u."userId"
      OR e."grantedAt" IS DISTINCT FROM s.granted_at::timestamptz(3)
      OR (ref.details ->> 'legacyGrantedAt')::timestamptz IS DISTINCT FROM s.granted_at
  ) THEN
    RAISE EXCEPTION 'Historical enrollment lineage did not reconcile';
  END IF;
END
$verify$;
SELECT jsonb_build_object(
  'mode', CASE WHEN :'replay'::boolean THEN 'verified_replay' ELSE 'locally_imported' END,
  'cutoff', current_setting('classroom.archive_cutoff'),
  'rows', counts,
  'legacyEnrollmentOutcomes', (SELECT jsonb_object_agg(outcome,count) FROM source_outcomes),
  'activeEnrollmentsCreated', 0,
  'copiedOneAuthCredentials', 0
) FROM expected_counts;
COMMIT;
