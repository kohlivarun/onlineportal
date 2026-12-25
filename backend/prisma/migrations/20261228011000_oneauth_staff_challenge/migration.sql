-- CreateTable
CREATE TABLE "StaffOAuthChallenge" (
    "digest" CHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StaffOAuthChallenge_pkey" PRIMARY KEY ("digest")
);

-- CreateIndex
CREATE INDEX "StaffOAuthChallenge_userId_expiresAt_idx" ON "StaffOAuthChallenge"("userId", "expiresAt");

-- AddForeignKey
ALTER TABLE "StaffOAuthChallenge" ADD CONSTRAINT "StaffOAuthChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

