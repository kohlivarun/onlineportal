-- CreateEnum
CREATE TYPE "CourseVersionAction" AS ENUM ('ARCHIVED', 'RESTORED');

-- AlterTable
ALTER TABLE "CourseVersion" ADD COLUMN     "archivedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "CourseVersionEvent" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" "CourseVersionAction" NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourseVersionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CourseVersionEvent_versionId_at_idx" ON "CourseVersionEvent"("versionId", "at");

-- AddForeignKey
ALTER TABLE "CourseVersionEvent" ADD CONSTRAINT "CourseVersionEvent_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseVersionEvent" ADD CONSTRAINT "CourseVersionEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "CourseVersion" ADD CONSTRAINT "CourseVersion_archived_requires_publication"
  CHECK ("archivedAt" IS NULL OR "publishedAt" IS NOT NULL);
