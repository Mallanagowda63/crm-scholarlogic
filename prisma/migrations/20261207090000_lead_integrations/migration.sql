-- Lead sources connected to outside lead forms (Meta, Google Ads, any webhook)
CREATE TABLE "LeadIntegration" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "hookToken" TEXT NOT NULL,
    "secrets" TEXT NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "leadCount" INTEGER NOT NULL DEFAULT 0,
    "lastLeadAt" TIMESTAMP(3),
    "lastTestAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeadIntegration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LeadIntegration_key_key" ON "LeadIntegration"("key");
CREATE UNIQUE INDEX "LeadIntegration_hookToken_key" ON "LeadIntegration"("hookToken");

CREATE TABLE "ExternalLead" (
    "id" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "studentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalLead_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExternalLead_integrationId_externalId_key" ON "ExternalLead"("integrationId", "externalId");
ALTER TABLE "ExternalLead" ADD CONSTRAINT "ExternalLead_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "LeadIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;
