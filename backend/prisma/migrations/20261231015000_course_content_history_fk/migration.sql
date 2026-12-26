ALTER TABLE "CourseContentRevision"
  DROP CONSTRAINT "CourseContentRevision_versionId_fkey",
  ADD CONSTRAINT "CourseContentRevision_versionId_fkey"
  FOREIGN KEY ("versionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
