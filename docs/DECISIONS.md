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

### D-006 · WhatsApp channel uses per-organisation credentials with an env fallback
2026-12-04. The token is stored AES-256-GCM encrypted per organisation, so each business can connect its own number; a server-wide env fallback keeps single-tenant deployments simple. Sending rules (opt-out list, 24-hour window, daily cap) are enforced server-side, never in the UI.

### D-007 · AI defaults to a deterministic mock, never a silent failure
2026-12-04. `AI_ENABLED=false` or a missing key switches every feature to a local heuristic that returns the same JSON shape. The UI shows the suggestion as unavailable instead of breaking, and no request waits on the gateway when it is off.

### D-008 · AI budget and cache are shared, not per user
2026-12-04. Prompt-hash cache in Postgres (24 h TTL) and a daily USD budget shared per organisation and globally. When the budget is spent the router degrades to the non-AI path and the admin panel shows the spend — no error is surfaced to the sales agent.

### D-009 · Prospecting agent runs synchronously with a hard bound
2026-12-04. A run is capped at 60 candidates and 1.2 s between Graph calls so it finishes inside one serverless invocation; the run row records counters. A durable queue (pg-boss) can replace this later without changing the API surface.

### D-010 · No response-compression dependency
2026-12-04. Vercel compresses at the edge and self-hosted deployments sit behind Caddy/Nginx, so adding `compression` to the API would duplicate work and grow the bundle. Revisit only if the API is exposed directly.
