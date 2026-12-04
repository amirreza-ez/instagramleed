# Decisions

Architecture/product decisions with the reasoning behind them. Newest first.

## Pending (need owner decision)

### D-000 · Phase order: 3 (Supabase) before 2 (connection paths)
**Status:** agreed with the owner in the v1.1 brief.
**Why:** moving the database is lower risk before four new surfaces exist; phase 2 adds tables (WhatsApp messages, opt-outs) that then land on Supabase directly instead of needing a second migration wave.
**Caveat:** the move must be rehearsed on a copy and verified by row counts before Neon is retired.

### D-001 · Browser extension reading Instagram DOM vs. the hard limit "no Instagram scraping"
**Status:** open.
**Issue:** phase 2 path B injects a button into instagram.com and reads the rendered profile/follower list the user has already opened. Even user-initiated and without auto-scroll, this is automated extraction of Instagram data and likely conflicts with the project's hard limits and Instagram's terms.
**Options:** (a) drop path B; (b) keep only the clipboard/"prepare message" helper that reads nothing; (c) owner accepts the risk explicitly and it is documented here.
**Not implemented until decided.**

### D-002 · Phase 5 "web search" source
**Status:** open.
**Issue:** the agent needs a search provider (Bing/Google/Serper/Brave). No key exists.
**Options:** Meta Business Discovery only; owner-supplied lists only; or add a paid search API key.

### D-003 · Onboarding/tour progress storage
**Status:** proposal — organisation-level (`Organization.onboarding` JSON) for the quick-start steps, user-level (`User.tourSeenAt`) for the first-run tour.

## Decided

### D-004 · Daily outreach cap is an organisation setting
2026-12-04. Was a hard-coded 25; now `Organization.dailyOutreachLimit` (1–200), editable in Settings, read by the prospecting queue. Keeps the safety rule visible and adjustable per business.

### D-005 · Organisation backup as JSON download, not Storage (for now)
2026-12-04. `GET /org/backup` returns a full JSON snapshot (integration secrets excluded) so the owner can keep off-site copies while Neon has no automatic backups. Supabase Storage + cron lands in phase 3.
