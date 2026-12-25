-- CreateEnum
CREATE TYPE "RevisionStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'UNDERSTOOD', 'NEEDS_REVISION', 'REVISIT');

-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN     "durationSeconds" INTEGER;

-- CreateTable
CREATE TABLE "LessonStudy" (
    "enrollmentId" UUID NOT NULL,
    "batchLessonId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "revision" "RevisionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "note" TEXT,
    "noteUpdatedAt" TIMESTAMPTZ(3),
    "firstOpenedAt" TIMESTAMPTZ(3),
    "lastOpenedAt" TIMESTAMPTZ(3),
    "videoSecond" INTEGER,
    "playbackId" UUID,
    "playbackSequence" INTEGER NOT NULL DEFAULT 0,
    "segmentStartSecond" INTEGER,
    "lastSampleAt" TIMESTAMPTZ(3),

    CONSTRAINT "LessonStudy_pkey" PRIMARY KEY ("enrollmentId","batchLessonId")
);

-- CreateTable
CREATE TABLE "VideoWatchBucket" (
    "enrollmentId" UUID NOT NULL,
    "batchLessonId" UUID NOT NULL,
    "bucket" INTEGER NOT NULL,

    CONSTRAINT "VideoWatchBucket_pkey" PRIMARY KEY ("enrollmentId","batchLessonId","bucket")
);

-- CreateIndex
CREATE INDEX "LessonStudy_enrollmentId_lastOpenedAt_idx" ON "LessonStudy"("enrollmentId", "lastOpenedAt");

-- AddForeignKey
ALTER TABLE "LessonStudy" ADD CONSTRAINT "LessonStudy_enrollmentId_batchId_fkey" FOREIGN KEY ("enrollmentId", "batchId") REFERENCES "Enrollment"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LessonStudy" ADD CONSTRAINT "LessonStudy_batchLessonId_batchId_fkey" FOREIGN KEY ("batchLessonId", "batchId") REFERENCES "BatchLesson"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoWatchBucket" ADD CONSTRAINT "VideoWatchBucket_enrollmentId_batchLessonId_fkey" FOREIGN KEY ("enrollmentId", "batchLessonId") REFERENCES "LessonStudy"("enrollmentId", "batchLessonId") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_video_duration_bounds"
  CHECK ("durationSeconds" IS NULL OR (type = 'VIDEO' AND "durationSeconds" BETWEEN 1 AND 28800));
ALTER TABLE "LessonStudy" ADD CONSTRAINT "LessonStudy_video_position_bounds"
  CHECK ("videoSecond" IS NULL OR "videoSecond" BETWEEN 0 AND 28800);
ALTER TABLE "VideoWatchBucket" ADD CONSTRAINT "VideoWatchBucket_bounds"
  CHECK (bucket BETWEEN 0 AND 5759);
