CREATE TYPE "BatchDelivery" AS ENUM ('CLASSROOM', 'LIVE', 'ONLINE');
ALTER TABLE "CourseModule" ADD COLUMN "batchOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Lesson" ADD COLUMN "batchOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Batch" ADD COLUMN "createdAt" TIMESTAMPTZ(3),
  ADD COLUMN "delivery" "BatchDelivery", ADD COLUMN "restrictPrevious" BOOLEAN, ADD COLUMN "contentRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Batch" ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "BatchModule" ADD COLUMN "removedAt" TIMESTAMPTZ(3);
ALTER TABLE "BatchLesson" ADD COLUMN "removedAt" TIMESTAMPTZ(3),
  ADD COLUMN "inheritsRelease" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deadlineAt" TIMESTAMPTZ(3);
UPDATE "BatchLesson" AS lesson SET "inheritsRelease" = true
FROM "BatchModule" AS section WHERE lesson."batchModuleId" = section.id AND lesson."releasesAt" = section."releasesAt";
ALTER TABLE "LessonStudy" ADD COLUMN "coveredAt" TIMESTAMPTZ(3);
