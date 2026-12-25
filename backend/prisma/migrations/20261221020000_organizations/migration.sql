-- CreateEnum
CREATE TYPE "OrganizationEventType" AS ENUM ('ORGANIZATION_CREATED', 'MEMBER_GRANTED', 'MEMBER_REVOKED', 'QUOTA_SET', 'RELEASE_SET');

-- AlterTable
ALTER TABLE "Enrollment" ADD COLUMN     "organizationId" UUID;

-- CreateTable
CREATE TABLE "Organization" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "contactEmail" VARCHAR(254),
    "disabledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationMember" (
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("organizationId","userId")
);

-- CreateTable
CREATE TABLE "OrganizationBatch" (
    "organizationId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "quota" INTEGER NOT NULL,

    CONSTRAINT "OrganizationBatch_pkey" PRIMARY KEY ("organizationId","batchId")
);

-- CreateTable
CREATE TABLE "OrganizationLessonRelease" (
    "organizationId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "batchLessonId" UUID NOT NULL,
    "releasesAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrganizationLessonRelease_pkey" PRIMARY KEY ("organizationId","batchLessonId")
);

-- CreateTable
CREATE TABLE "OrganizationEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "targetId" UUID,
    "action" "OrganizationEventType" NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- CreateIndex
CREATE INDEX "OrganizationMember_userId_revokedAt_idx" ON "OrganizationMember"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "OrganizationBatch_batchId_idx" ON "OrganizationBatch"("batchId");

-- CreateIndex
CREATE INDEX "OrganizationLessonRelease_organizationId_batchId_idx" ON "OrganizationLessonRelease"("organizationId", "batchId");

-- CreateIndex
CREATE INDEX "OrganizationEvent_organizationId_createdAt_idx" ON "OrganizationEvent"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Enrollment_organizationId_batchId_revokedAt_idx" ON "Enrollment"("organizationId", "batchId", "revokedAt");

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_organizationId_batchId_fkey" FOREIGN KEY ("organizationId", "batchId") REFERENCES "OrganizationBatch"("organizationId", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_organizationId_userId_fkey" FOREIGN KEY ("organizationId", "userId") REFERENCES "OrganizationMember"("organizationId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationBatch" ADD CONSTRAINT "OrganizationBatch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationBatch" ADD CONSTRAINT "OrganizationBatch_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationLessonRelease" ADD CONSTRAINT "OrganizationLessonRelease_organizationId_batchId_fkey" FOREIGN KEY ("organizationId", "batchId") REFERENCES "OrganizationBatch"("organizationId", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationLessonRelease" ADD CONSTRAINT "OrganizationLessonRelease_batchLessonId_batchId_fkey" FOREIGN KEY ("batchLessonId", "batchId") REFERENCES "BatchLesson"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationEvent" ADD CONSTRAINT "OrganizationEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationEvent" ADD CONSTRAINT "OrganizationEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "OrganizationBatch" ADD CONSTRAINT "OrganizationBatch_quota_bounds"
  CHECK (quota BETWEEN 0 AND 100000);
