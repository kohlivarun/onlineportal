-- AlterTable
ALTER TABLE "BatchEvent" ADD COLUMN     "targetEnrollmentId" UUID,
ADD COLUMN     "targetOrganizationId" UUID;

-- AddForeignKey
ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_targetEnrollmentId_batchId_fkey" FOREIGN KEY ("targetEnrollmentId", "batchId") REFERENCES "Enrollment"("id", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_targetOrganizationId_batchId_fkey" FOREIGN KEY ("targetOrganizationId", "batchId") REFERENCES "OrganizationBatch"("organizationId", "batchId") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "BatchEvent" ADD CONSTRAINT "BatchEvent_valid_audience" CHECK (
  num_nonnulls("targetEnrollmentId", "targetOrganizationId") <= 1 AND
  ("kind" = 'ANNOUNCEMENT' OR num_nonnulls("targetEnrollmentId", "targetOrganizationId") = 0)
);
