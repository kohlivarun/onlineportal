CREATE TABLE "AnnouncementRecipient" (
  "eventId" UUID NOT NULL,
  "enrollmentId" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  PRIMARY KEY ("eventId", "enrollmentId"),
  CONSTRAINT "AnnouncementRecipient_eventId_batchId_fkey"
    FOREIGN KEY ("eventId", "batchId") REFERENCES "BatchEvent"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AnnouncementRecipient_enrollmentId_batchId_fkey"
    FOREIGN KEY ("enrollmentId", "batchId") REFERENCES "Enrollment"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AnnouncementRecipient_enrollmentId_batchId_idx" ON "AnnouncementRecipient"("enrollmentId", "batchId");
