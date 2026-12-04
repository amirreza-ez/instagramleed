-- Help centre: quick-start progress per organisation, first-run tour flag per user
ALTER TABLE "Organization" ADD COLUMN "onboarding" JSONB;
ALTER TABLE "User" ADD COLUMN "tourSeenAt" TIMESTAMP(3);
