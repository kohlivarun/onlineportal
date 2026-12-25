ALTER TABLE "Session" ADD COLUMN "mfaAt" TIMESTAMPTZ(3);
ALTER TABLE "OAuthAttempt" ADD COLUMN "linkSessionId" UUID;

CREATE TABLE "StaffMfa" (
    "userId" UUID NOT NULL,
    "encryptedKey" TEXT NOT NULL,
    "lastCounter" BIGINT,
    CONSTRAINT "StaffMfa_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "StaffMfa_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "StaffProvisionEvent" (
    id UUID NOT NULL,
    "userId" UUID NOT NULL,
    role "Role" NOT NULL,
    operator VARCHAR(120) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffProvisionEvent_pkey" PRIMARY KEY (id),
    CONSTRAINT "StaffProvisionEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "StaffProvisionEvent_userId_createdAt_idx" ON "StaffProvisionEvent"("userId", "createdAt");
