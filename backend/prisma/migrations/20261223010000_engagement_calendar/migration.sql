-- CreateEnum
CREATE TYPE "BatchEventKind" AS ENUM ('WEBINAR', 'TEST', 'GENERAL', 'ANNOUNCEMENT');

-- CreateTable
CREATE TABLE "BatchEvent" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "kind" "BatchEventKind" NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "meetingUrl" VARCHAR(2048),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,
    "publishedAt" TIMESTAMPTZ(3),
    "publishedById" UUID,
    "canceledAt" TIMESTAMPTZ(3),
    "canceledById" UUID,

    CONSTRAINT "BatchEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementRead" (
    "enrollmentId" UUID NOT NULL,
    "batchEventId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "readAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnouncementRead_pkey" PRIMARY KEY ("enrollmentId","batchEventId")
);

-- CreateIndex
CREATE INDEX "BatchEvent_batchId_startsAt_idx" ON "BatchEvent"("batchId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "BatchEvent_id_batchId_key" ON "BatchEvent"("id", "batchId");

-- AddForeignKey
ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_canceledById_fkey" FOREIGN KEY ("canceledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRead" ADD CONSTRAINT "AnnouncementRead_enrollmentId_batchId_fkey" FOREIGN KEY ("enrollmentId", "batchId") REFERENCES "Enrollment"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRead" ADD CONSTRAINT "AnnouncementRead_batchEventId_batchId_fkey" FOREIGN KEY ("batchEventId", "batchId") REFERENCES "BatchEvent"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "BatchEvent"
    ADD CONSTRAINT "BatchEvent_ordered_window" CHECK ("startsAt" < "endsAt"),
    ADD CONSTRAINT "BatchEvent_meeting_kind" CHECK ("meetingUrl" IS NULL OR "kind" IN ('WEBINAR', 'GENERAL'));
