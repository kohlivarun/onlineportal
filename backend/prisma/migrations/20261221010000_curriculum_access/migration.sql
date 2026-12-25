-- CreateEnum
CREATE TYPE "LessonType" AS ENUM ('VIDEO', 'PDF', 'NOTES', 'CODING_QUESTION', 'MCQ', 'WEB_ASSIGNMENT', 'DATA_SCIENCE_ASSIGNMENT');

-- CreateEnum
CREATE TYPE "ResourceType" AS ENUM ('PDF', 'ZIP', 'VDOCIPHER', 'YOUTUBE', 'LINK');

-- CreateTable
CREATE TABLE "Course" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourseVersion" (
    "id" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "title" VARCHAR(180) NOT NULL,
    "description" TEXT NOT NULL,
    "publishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CourseVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourseModule" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" VARCHAR(180) NOT NULL,

    CONSTRAINT "CourseModule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lesson" (
    "id" UUID NOT NULL,
    "moduleId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" "LessonType" NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL,
    "assetRef" VARCHAR(400),

    CONSTRAINT "Lesson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourseResource" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" "ResourceType" NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "reference" VARCHAR(2048) NOT NULL,

    CONSTRAINT "CourseResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Batch" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "timezone" VARCHAR(80) NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchModule" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "moduleId" UUID NOT NULL,
    "releasesAt" TIMESTAMPTZ(3) NOT NULL,
    "deadlineAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BatchModule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchLesson" (
    "id" UUID NOT NULL,
    "batchModuleId" UUID NOT NULL,
    "moduleId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "releasesAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BatchLesson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Enrollment" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "grantedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Enrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LessonCompletion" (
    "enrollmentId" UUID NOT NULL,
    "batchLessonId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "completedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LessonCompletion_pkey" PRIMARY KEY ("enrollmentId","batchLessonId")
);

-- CreateTable
CREATE TABLE "EnrollmentEvent" (
    "id" UUID NOT NULL,
    "enrollmentId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnrollmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Course_slug_key" ON "Course"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "CourseVersion_courseId_number_key" ON "CourseVersion"("courseId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "CourseModule_id_versionId_key" ON "CourseModule"("id", "versionId");

-- CreateIndex
CREATE UNIQUE INDEX "CourseModule_versionId_position_key" ON "CourseModule"("versionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Lesson_id_moduleId_key" ON "Lesson"("id", "moduleId");

-- CreateIndex
CREATE UNIQUE INDEX "Lesson_moduleId_position_key" ON "Lesson"("moduleId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "CourseResource_versionId_position_key" ON "CourseResource"("versionId", "position");

-- CreateIndex
CREATE INDEX "Batch_versionId_startsAt_idx" ON "Batch"("versionId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Batch_id_versionId_key" ON "Batch"("id", "versionId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchModule_id_moduleId_batchId_key" ON "BatchModule"("id", "moduleId", "batchId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchModule_batchId_moduleId_key" ON "BatchModule"("batchId", "moduleId");

-- CreateIndex
CREATE INDEX "BatchLesson_lessonId_moduleId_idx" ON "BatchLesson"("lessonId", "moduleId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchLesson_id_batchId_key" ON "BatchLesson"("id", "batchId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchLesson_batchModuleId_lessonId_key" ON "BatchLesson"("batchModuleId", "lessonId");

-- CreateIndex
CREATE INDEX "Enrollment_batchId_revokedAt_idx" ON "Enrollment"("batchId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_userId_batchId_key" ON "Enrollment"("userId", "batchId");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_id_batchId_key" ON "Enrollment"("id", "batchId");

-- CreateIndex
CREATE INDEX "EnrollmentEvent_enrollmentId_createdAt_idx" ON "EnrollmentEvent"("enrollmentId", "createdAt");

-- AddForeignKey
ALTER TABLE "CourseVersion" ADD CONSTRAINT "CourseVersion_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseModule" ADD CONSTRAINT "CourseModule_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "CourseModule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseResource" ADD CONSTRAINT "CourseResource_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchModule" ADD CONSTRAINT "BatchModule_batchId_versionId_fkey" FOREIGN KEY ("batchId", "versionId") REFERENCES "Batch"("id", "versionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchModule" ADD CONSTRAINT "BatchModule_moduleId_versionId_fkey" FOREIGN KEY ("moduleId", "versionId") REFERENCES "CourseModule"("id", "versionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchLesson" ADD CONSTRAINT "BatchLesson_batchModuleId_moduleId_batchId_fkey" FOREIGN KEY ("batchModuleId", "moduleId", "batchId") REFERENCES "BatchModule"("id", "moduleId", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchLesson" ADD CONSTRAINT "BatchLesson_lessonId_moduleId_fkey" FOREIGN KEY ("lessonId", "moduleId") REFERENCES "Lesson"("id", "moduleId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LessonCompletion" ADD CONSTRAINT "LessonCompletion_enrollmentId_batchId_fkey" FOREIGN KEY ("enrollmentId", "batchId") REFERENCES "Enrollment"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LessonCompletion" ADD CONSTRAINT "LessonCompletion_batchLessonId_batchId_fkey" FOREIGN KEY ("batchLessonId", "batchId") REFERENCES "BatchLesson"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LessonCompletion" ADD CONSTRAINT "LessonCompletion_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnrollmentEvent" ADD CONSTRAINT "EnrollmentEvent_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnrollmentEvent" ADD CONSTRAINT "EnrollmentEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "Batch" ADD CONSTRAINT "Batch_valid_window" CHECK ("startsAt" < "endsAt");
ALTER TABLE "BatchModule" ADD CONSTRAINT "BatchModule_valid_window" CHECK ("releasesAt" < "deadlineAt");
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_pending_assessment_is_optional"
  CHECK (NOT required OR type NOT IN ('CODING_QUESTION', 'MCQ'));
ALTER TABLE "EnrollmentEvent" ADD CONSTRAINT "EnrollmentEvent_valid_action"
  CHECK (action IN ('GRANTED', 'REVOKED'));
