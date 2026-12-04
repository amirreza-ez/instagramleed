# Roadmap v1.1 — EAZAZI LEAD

Source: executive brief v1.1 (2026-12-04). This file is the working copy; the brief itself stays in the chat.

## Working rules (apply to every phase)

- Speak Persian to the owner; all code, comments, identifiers, commit messages and `docs/` files in English.
- Read before touching: `README.md`, `docs/DEPLOY.md`, `docs/META_SETUP.md`, `docs/STATUS.md`, `apps/api/prisma/schema.prisma`, `apps/api/src/modules/*`, `apps/web/src/pages/*`.
- Phase gate — all three green or the phase is not done: `pnpm -C apps/api test`, `pnpm -C apps/web test`, `pnpm build`.
- Small, frequent commits with clear English messages. Push to `main` only at the end of a phase, only with green tests (push = production deploy).
- No destructive migration (DROP / rename / data loss) without explicit approval. Back up first.
- Bug protocol: write the failing test that reproduces it → find the root cause → minimal fix → green test.
- External library/service failing or expired: pick a working alternative, record it in `docs/DECISIONS.md`, report it in the phase report. Never silently drop it.
- Never leave mocks or "temporarily disabled" code in the main path. Unfinished work sits behind an off-by-default feature flag and is declared.
- Secrets only via env. Report leaked keys for rotation.

## Hard limits (non-negotiable)

No Instagram scraping · no automated Instagram login · no headless browser on Instagram pages · no bot-detection evasion, fingerprint spoofing, rotating proxies or CAPTCHA solving · no bulk automated DMs/comments/follows · no ToS/robots.txt circumvention. Sending is human-driven. If a request can only be met by crossing these lines: stop, explain, propose two legal alternatives, do not implement.

## Execution order

| # | Phase | Depends on |
|---|---|---|
| 1 | UI navigation + help centre | nothing — start now |
| 3 | Supabase migration + CI/CD sync | phase 1 |
| 2 | Connection paths (extension, WhatsApp, form) | phase 3 |
| 4 | AI layer via Noqte gateway | phase 2 |
| 5 | Agent-based prospecting | phase 4 |
| 6 | Performance + visual polish | phase 5 |

Rationale for 3 before 2 (owner's choice, agreed): the database move is less risky before four new surfaces exist. Phase 2 adds tables (WhatsApp messages, opt-outs), which then land on Supabase directly.

---

## Phase 1 — UI guide & simplification

Goal: a new user reaches their first lead without help.

1. **Navigation** — regroup the sidebar into 4 labelled groups, frequent items on top, admin/settings collapsed at the bottom:
   - کار روزانه: داشبورد، سرنخ‌ها، وظایف
   - جذب سرنخ: پیج‌یابی، فرم لید، ایمپورت، کمپین‌ها
   - ارتباط: اتصال اینستاگرام، واتساپ، قالب پیام
   - گزارش و تنظیم: گزارش‌ها، صورت‌حساب، تنظیمات، پنل مدیریت
   Every page gets a one-line Persian description of what it does and what the first step is.
2. **`/help` centre** — 5-step quick start (connect Instagram → build lead form → import first list → first campaign → see first lead), each step with a one-line explanation, a "do it" button and a done-check; glossary of 15 project terms; help search; 10 real FAQ entries.
3. **Contextual help** — a "?" button on sensitive areas (Meta connect, import, prospecting, billing) opening a drawer with Persian text and a deep link into `/help`. Proper empty states everywhere (no blank pages), e.g. leads: "no leads yet — three ways" with three buttons.
4. **First-run tour** — 4 steps on real elements (not an image slider), shown once, skippable, replayable from `/help`.
5. **Form simplification** — long forms (lead, campaign) get Simple (required fields) and Advanced (collapsed) modes; default Simple.

**Acceptance:** a new user starts at `/help` and reaches the first lead unaided; no page without a one-line description and an empty state.

## Phase 2 — Connection paths (replacement for the blocked route)

Official Meta connection needs App Review + Business Verification. Build four cards in `/integrations`, each with a real status (active / ready / needs key) and a step-by-step guide:

- **A — Official Meta OAuth.** Existing code; add the wizard that says exactly what to click in Meta for Developers, where to paste what, and checks status per step. Without keys: clear message to use B or C meanwhile.
- **B — Helper browser extension (Chrome/Edge, MV3).** Not automation: a manual assistant. On a profile/DM page the user has already opened, it injects a small "add to CRM" button; on click it reads only the data of that open page (username, display name, bio, public link, public phone if written in bio) and posts it to `POST /api/prospecting/ingest` with the user's token. It shows a "already in CRM — status …" badge. On a follower/following list the user opened, it "collects" the visible usernames in one click into the prospecting queue — only what is rendered at that moment, no auto-scroll, no auto-click, no pagination. A "prepare message" button copies the template to the clipboard.
  **Absolutely forbidden in the extension:** sending messages, auto like/follow/comment, auto scroll/navigation, network requests to Instagram domains from the extension, headless, hiding automation, any "human-like" technique.
  Technical: `apps/extension`, MV3, permissions limited to `activeTab`, `storage`, `scripting` and the app domain; content script only on instagram.com; user token for API calls; server-side rate limit on ingest (e.g. 60/min per organisation); options page for API URL + token.
- **C — Manual entry + lead form.** "Add lead" always one click away from any page; the public `/f/:slug` form with a "create form" button and a ready-made template; guide for Meta Lead Ads webhooks (code exists, needs guide + status).
- **D — WhatsApp Cloud API** (primary outreach channel). Connect Phone Number ID, WABA ID, permanent token. Approved template messages for the first touch; free-form only inside the 24-hour reply window. Inbound webhook + delivery status (sent/delivered/read/failed) into the lead timeline. Lead page gets a simple chat box with history and a "send with WhatsApp" button. Opt-out: "stop" sends the contact to a blocklist. Per-organisation daily send cap in settings, like prospecting.

**Acceptance:** all four cards visible with real status and Persian guidance; B and C work with no external key; D is structurally complete with env and shows a clear message (no crash) when the key is absent.

## Phase 3 — Supabase migration + automatic sync

- **Database (Neon → Supabase).** Supabase Postgres becomes the single source of truth; Neon retired. `DATABASE_URL` = pooled (port 6543, `?pgbouncer=true&connection_limit=1`); `DIRECT_URL` = direct (5432) for `prisma migrate`. Add `directUrl = env("DIRECT_URL")` to the datasource. All four existing migrations must run from scratch on Supabase. Back up first with the Settings JSON backup into `backups/`.
- **`scripts/migrate-neon-to-supabase.mjs`** — read Neon, write Supabase in dependency order, idempotent, row counts compared before/after, hard error and no deletion on mismatch. **`docs/MIGRATION-SUPABASE.md`** with steps and rollback.
- **Supabase Storage** — JSON backups, export files, organisation avatars in a private bucket with short-lived signed URLs. `service_role` key server-side only. RLS enabled as a second layer, policies documented.
- **Automatic sync chain:** push to `main` → GitHub Actions (install → prisma generate → typecheck → test → build) → Vercel deploy on green → build runs `prisma migrate deploy` on Supabase → post-deploy smoke test (`/api/health` + one real route) → notification (phase 5). `.github/workflows/ci.yml` + `deploy.yml`; red tests block deploy. Review `vercel.json` so a failed migration fails the build.
- **`/api/health`** completed: database, migration version, integrations status, app version.
- **Automatic backup:** daily cron logical dump to Supabase Storage, 30-day retention; monthly restore drill on a separate database with a written result.
- **`scripts/check-env.mjs`** — validate every required env var and report missing/malformed instead of crashing at runtime.

**Risks to report, not skip:** Supabase free tier pauses idle projects after ~1 week (daily keep-alive or Pro); Vercel Hobby is not licensed for commercial use; `*.vercel.app` is filtered in Iran (local tests, final check with VPN).

**Acceptance:** production data fully on Supabase with matching row counts, all tests green on the new database, and one real push through the whole chain returning a green health check.

## Phase 4 — AI layer via the Noqte gateway

- **Provider abstraction** in `apps/api/src/modules/ai/`: `provider.ts` with `complete`, `classify`, `extractJson`, `embed`; implementations `noqte` and `mock`. Env: `NOQTE_BASE_URL`, `NOQTE_API_KEY`, `NOQTE_MODEL_TINY/SMALL/LARGE`, `AI_DAILY_BUDGET_USD`, `AI_ENABLED`. Confirm model names against the gateway's real model list and record the result in `docs/DECISIONS.md`. With `AI_ENABLED=false` everything works on mock and never crashes.
- **Cost-aware router** (`router.ts`): task→tier classification; prompt+input hash cache in Postgres with TTL; short system prompt, JSON-only output validated by zod, realistic `max_tokens`; batching (e.g. 10 leads per request); retry with backoff and fallback from large to small model with conservative output; per-organisation and global daily budget → degrade to the non-AI path with a clear admin message (no error, no silence); metrics per call (tokens in/out, model, estimated cost, latency, success) and an "AI usage" admin page with a daily chart and top-cost tasks.
- **Six real use cases only**, each with a "regenerate" button and none ever sent without approval: lead score/intent (tiny, batched), reply draft (human edits and approves), import column-mapping assistant (small), duplicate-merge suggestion, auto tag/category with approval, daily Persian summary.
- **Privacy:** mask phone and email before sending; log prompts in the audit log; `AI_ENABLED=false` kills everything instantly.

**Acceptance:** with a real key all six work; the usage page shows real cost; with the key off the app works fully and only AI buttons are disabled.

## Phase 5 — Agent-based prospecting

An enrichment/search agent that reads only allowed sources and outputs *suggestions*, never actions.

- **Allowed sources:** Meta Business Discovery API; lists the owner supplies; web search for public business pages (their own site, public directories); CRM data.
- **Agent cycle:** goal ("mobile shops in Tehran") → plan (queries, sources) → search → normalise (existing phone/username normalisation) → dedupe + blocklist → enrich (site, city, category) → AI fit score → suggestion queue.
- Each suggestion: score reason, source, "add to leads" / "reject".
- Sending is not automated in this phase: the agent suggests, the owner approves, delivery goes through phase 2 paths B/C/D.
- Runs on a durable queue (pg-boss on the same Postgres) with pause/resume and a daily cap — not inside the web process.
- Cost and call counts per run visible in the panel.

**Acceptance:** one real run from goal to suggestion queue with ≥20 real, non-duplicated results; no request leaves the source allowlist (enforced in code).

## Phase 6 — Speed and looks

| Metric | Target |
|---|---|
| Lighthouse Performance (web, mobile) | ≥ 90 |
| LCP | < 2.5 s |
| API p95 on list routes | < 300 ms |
| Initial bundle | < 200 KB gzip |
| Leads page with 5,000 records | smooth scroll |

Web: per-route code splitting, correct TanStack `staleTime`, list virtualisation, no waterfall requests, Vazirmatn subset + `font-display: swap`, `loading="lazy"` with explicit dimensions. API: hunt N+1, indexes on filter/sort fields, mandatory pagination, narrow Prisma `select`, response compression. Visual: one spacing/radius/type scale, semantic status colours, dark mode, sufficient contrast — a daily work tool, not a decorative dashboard.

**Acceptance:** the table filled with real Lighthouse numbers and a simple API benchmark in the phase report.

## Bug protocol

Reproduce with a failing test → root cause, not symptom → minimal correct fix → green. Architectural causes go in `docs/DECISIONS.md`.

High-risk areas to actively test: organisation isolation (no query without `organizationId`), RBAC on every route, Meta webhook signature, CSV formula injection, Persian/Arabic/English phone normalisation and Persian digits, Jalali dates and `Asia/Tehran`, Windows-1256 import encoding, webhook and message idempotency, behaviour with no external keys (no crashes).

## Phase report format

After each phase, in Persian and short: what was built (key files) · gates (API tests / web tests / build — green or red with numbers) · what still needs an external key · decisions logged in `docs/DECISIONS.md` · remaining risks · next step. Then wait for approval; never start the next phase on your own.
