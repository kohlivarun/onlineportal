-- CreateEnum
CREATE TYPE "LectureType" AS ENUM ('CLASSROOM', 'ONLINE');

-- CreateEnum
CREATE TYPE "LectureStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('NOT_MARKED', 'PRESENT', 'ABSENT', 'LATE', 'EXCUSED');

-- CreateEnum
CREATE TYPE "LectureAction" AS ENUM ('CREATED', 'ROSTER_FROZEN', 'COMPLETED', 'CANCELLED', 'ATTENDANCE_MARKED');

-- CreateTable
CREATE TABLE "Lecture" (
    "id" UUID NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" TEXT NOT NULL,
    "type" "LectureType" NOT NULL,
    "instructor" VARCHAR(120),
    "venue" VARCHAR(240),
    "meetingUrl" VARCHAR(2048),
    "timezone" VARCHAR(80) NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "rosterFrozenAt" TIMESTAMPTZ(3),
    "status" "LectureStatus" NOT NULL DEFAULT 'SCHEDULED',

    CONSTRAINT "Lecture_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LectureBatch" (
    "lectureId" UUID NOT NULL,
    "batchId" UUID NOT NULL,

    CONSTRAINT "LectureBatch_pkey" PRIMARY KEY ("lectureId","batchId")
);

-- CreateTable
CREATE TABLE "LectureRoster" (
    "lectureId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'NOT_MARKED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "remarks" VARCHAR(1000),
    "markedAt" TIMESTAMPTZ(3),
    "markedById" UUID,

    CONSTRAINT "LectureRoster_pkey" PRIMARY KEY ("lectureId","userId")
);

-- CreateTable
CREATE TABLE "LectureRosterLink" (
    "lectureId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "enrollmentId" UUID NOT NULL,
    "batchId" UUID NOT NULL,

    CONSTRAINT "LectureRosterLink_pkey" PRIMARY KEY ("lectureId","enrollmentId")
);

-- CreateTable
CREATE TABLE "LectureEvent" (
    "id" UUID NOT NULL,
    "lectureId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" "LectureAction" NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "details" JSONB,

    CONSTRAINT "LectureEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Lecture_startsAt_id_idx" ON "Lecture"("startsAt", "id");

-- CreateIndex
CREATE INDEX "LectureBatch_batchId_lectureId_idx" ON "LectureBatch"("batchId", "lectureId");

-- CreateIndex
CREATE INDEX "LectureRoster_userId_lectureId_idx" ON "LectureRoster"("userId", "lectureId");

-- CreateIndex
CREATE INDEX "LectureRosterLink_lectureId_userId_idx" ON "LectureRosterLink"("lectureId", "userId");

-- CreateIndex
CREATE INDEX "LectureRosterLink_lectureId_batchId_idx" ON "LectureRosterLink"("lectureId", "batchId");

-- CreateIndex
CREATE INDEX "LectureEvent_lectureId_at_idx" ON "LectureEvent"("lectureId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_id_batchId_userId_key" ON "Enrollment"("id", "batchId", "userId");

-- AddForeignKey
ALTER TABLE "LectureBatch" ADD CONSTRAINT "LectureBatch_lectureId_fkey" FOREIGN KEY ("lectureId") REFERENCES "Lecture"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureBatch" ADD CONSTRAINT "LectureBatch_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureRoster" ADD CONSTRAINT "LectureRoster_lectureId_fkey" FOREIGN KEY ("lectureId") REFERENCES "Lecture"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureRoster" ADD CONSTRAINT "LectureRoster_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureRoster" ADD CONSTRAINT "LectureRoster_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureRosterLink" ADD CONSTRAINT "LectureRosterLink_lectureId_userId_fkey" FOREIGN KEY ("lectureId", "userId") REFERENCES "LectureRoster"("lectureId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureRosterLink" ADD CONSTRAINT "LectureRosterLink_lectureId_batchId_fkey" FOREIGN KEY ("lectureId", "batchId") REFERENCES "LectureBatch"("lectureId", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureRosterLink" ADD CONSTRAINT "LectureRosterLink_enrollmentId_batchId_userId_fkey" FOREIGN KEY ("enrollmentId", "batchId", "userId") REFERENCES "Enrollment"("id", "batchId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureEvent" ADD CONSTRAINT "LectureEvent_lectureId_fkey" FOREIGN KEY ("lectureId") REFERENCES "Lecture"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureEvent" ADD CONSTRAINT "LectureEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "Lecture"
  ADD CONSTRAINT "Lecture_valid_window" CHECK ("startsAt" < "endsAt"),
  ADD CONSTRAINT "Lecture_matches_location"
    CHECK (("type" = 'ONLINE' AND "venue" IS NULL) OR ("type" = 'CLASSROOM' AND "meetingUrl" IS NULL AND "venue" IS NOT NULL));
