-- Filters used by the lead list and the prospecting queue
CREATE INDEX "Lead_organizationId_assigneeId_idx" ON "Lead"("organizationId", "assigneeId");
CREATE INDEX "Lead_organizationId_priority_createdAt_idx" ON "Lead"("organizationId", "priority", "createdAt");
