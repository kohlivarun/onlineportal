-- AlterEnum
ALTER TYPE "LectureAction" ADD VALUE 'ATTENDANCE_IMPORTED';

-- CreateTable
CREATE TABLE "AttendanceWorkbook" (
    "id" UUID NOT NULL,
    "lectureId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "organizationId" UUID,
    "actorId" UUID NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AttendanceWorkbook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceImport" (
    "id" UUID NOT NULL,
    "workbookId" UUID NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "changes" JSONB NOT NULL,
    "errors" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AttendanceImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceWorkbook_lectureId_batchId_organizationId_idx" ON "AttendanceWorkbook"("lectureId", "batchId", "organizationId");

-- CreateIndex
CREATE INDEX "AttendanceWorkbook_actorId_expiresAt_idx" ON "AttendanceWorkbook"("actorId", "expiresAt");

-- CreateIndex
CREATE INDEX "AttendanceImport_workbookId_confirmedAt_idx" ON "AttendanceImport"("workbookId", "confirmedAt");

-- CreateIndex
CREATE INDEX "AttendanceImport_expiresAt_confirmedAt_idx" ON "AttendanceImport"("expiresAt", "confirmedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceImport_workbookId_checksum_key" ON "AttendanceImport"("workbookId", "checksum");

-- AddForeignKey
ALTER TABLE "AttendanceWorkbook" ADD CONSTRAINT "AttendanceWorkbook_lectureId_batchId_fkey" FOREIGN KEY ("lectureId", "batchId") REFERENCES "LectureBatch"("lectureId", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceWorkbook" ADD CONSTRAINT "AttendanceWorkbook_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceWorkbook" ADD CONSTRAINT "AttendanceWorkbook_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceImport" ADD CONSTRAINT "AttendanceImport_workbookId_fkey" FOREIGN KEY ("workbookId") REFERENCES "AttendanceWorkbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

