-- Configurable safe daily outreach cap per organisation
ALTER TABLE "Organization" ADD COLUMN "dailyOutreachLimit" INTEGER NOT NULL DEFAULT 25;
