-- CreateEnum
CREATE TYPE "LegacyLearningEntity" AS ENUM ('COURSE', 'COURSE_VERSION', 'BATCH', 'MODULE', 'LESSON', 'ENROLLMENT');

-- CreateTable
CREATE TABLE "LegacyLearningRef" (
    "source" VARCHAR(120) NOT NULL,
    "sourceKey" VARCHAR(120) NOT NULL,
    "entity" "LegacyLearningEntity" NOT NULL,
    "targetId" UUID NOT NULL,
    "details" JSONB NOT NULL,
    "importedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegacyLearningRef_pkey" PRIMARY KEY ("source","sourceKey","entity")
);

-- CreateTable
CREATE TABLE "LegacyImportRun" (
    "source" VARCHAR(120) NOT NULL,
    "cutoff" TIMESTAMPTZ(3) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "rowCounts" JSONB NOT NULL,
    "importedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegacyImportRun_pkey" PRIMARY KEY ("source")
);

-- CreateIndex
CREATE UNIQUE INDEX "LegacyLearningRef_entity_targetId_key" ON "LegacyLearningRef"("entity", "targetId");

