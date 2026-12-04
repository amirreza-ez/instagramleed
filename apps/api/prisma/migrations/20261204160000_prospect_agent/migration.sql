-- Prospecting agent: runs and human-approved suggestions
CREATE TABLE "ProspectRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT,
    "goal" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "stats" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "ProspectRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProspectRun_organizationId_createdAt_idx" ON "ProspectRun"("organizationId", "createdAt");

CREATE TABLE "ProspectSuggestion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT,
    "source" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "instagramUsername" TEXT,
    "businessName" TEXT,
    "city" TEXT,
    "website" TEXT,
    "phone" TEXT,
    "reason" TEXT,
    "score" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "leadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProspectSuggestion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProspectSuggestion_organizationId_instagramUsername_key" ON "ProspectSuggestion"("organizationId", "instagramUsername");
CREATE INDEX "ProspectSuggestion_organizationId_status_score_idx" ON "ProspectSuggestion"("organizationId", "status", "score");

ALTER TABLE "ProspectRun" ADD CONSTRAINT "ProspectRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProspectSuggestion" ADD CONSTRAINT "ProspectSuggestion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProspectSuggestion" ADD CONSTRAINT "ProspectSuggestion_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ProspectRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
