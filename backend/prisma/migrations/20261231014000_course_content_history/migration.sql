CREATE TABLE "CourseContentRevision" (
  "versionId" UUID NOT NULL REFERENCES "CourseVersion"("id") ON DELETE RESTRICT,
  "revision" INTEGER NOT NULL,
  "editedAt" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
  "snapshot" JSONB NOT NULL,
  PRIMARY KEY ("versionId", "revision")
);
