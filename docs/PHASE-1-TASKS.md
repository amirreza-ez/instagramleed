# Phase 1 tasks — UI guide & simplification

Gate for every task: `pnpm -C apps/api test` · `pnpm -C apps/web test` · `pnpm build` green.
Commit per task (or per small group). Push only at the end of the phase.

## P1-1 Navigation

| # | Task | Files | Done when |
|---|---|---|---|
| 1.1 | Replace flat `NAV` with a grouped model: `{ title, items[] }` × 4 groups (کار روزانه / جذب سرنخ / ارتباط / گزارش و تنظیم) | `apps/web/src/components/Layout.tsx` | Sidebar renders 4 titled groups; super-admin item hidden for others |
| 1.2 | Route the brief's items to real destinations: فرم لید → Settings «وب‌هوک و API» tab (form link + create); قالب پیام → Prospecting templates section; واتساپ → `/integrations` card (placeholder until phase 2, marked «به‌زودی» with a disabled state, not a dead link) | `Layout.tsx`, `pages/Settings.tsx`, `pages/Prospecting.tsx` | Every nav item lands somewhere real |
| 1.3 | Collapsible bottom group (گزارش و تنظیم), collapsed by default; remember state | `Layout.tsx` | Reload keeps the group's state |
| 1.4 | Mobile drawer keeps groups and closes on navigate; active item highlighted per group | `Layout.tsx` | Works at 360 px |

## P1-2 Page intros

| # | Task | Files | Done when |
|---|---|---|---|
| 2.1 | Audit all 16 pages: each `PageHeader` has a one-line «این صفحه چه می‌کند» + «اولین قدم» | `apps/web/src/pages/*.tsx` | No page without a subtitle |
| 2.2 | Persian-ise technical titles (e.g. Prospecting → «پیدا کردن مشتری»، Discovery → «جذب از اینستاگرام») consistently in nav, page header and help | pages + `Layout.tsx` | One name per feature everywhere |

## P1-3 Help centre `/help`

| # | Task | Files | Done when |
|---|---|---|---|
| 3.1 | Route + page shell with tabs: شروع سریع، واژه‌نامه، سؤالات متداول، جست‌وجو | `main.tsx`, `pages/Help.tsx` | Page loads, lazy chunk, RTL |
| 3.2 | Quick start: 5 steps, each with one-line text, «انجامش بده» link, done checkbox; progress stored server-side on the organisation (new non-destructive column, e.g. `Organization.onboarding Json?`) via `PATCH /org/onboarding` | `pages/Help.tsx`, `modules/crm.ts`, `schema.prisma` + migration | Progress survives reload and device change |
| 3.3 | Glossary: 15 terms with one-line Persian definitions | `pages/Help.tsx` (or `content/glossary.ts`) | All 15 present, searchable |
| 3.4 | FAQ: 10 real questions (Instagram not connecting, duplicate lead, Excel error, why message not sent, plan limits, trial, Meta review, data safety, backup, cancelling) | `content/faq.ts` | 10 entries, accordion, deep-linkable |
| 3.5 | Client-side search over steps/glossary/FAQ with keyboard support | `pages/Help.tsx` | Query returns matching sections |

## P1-4 Contextual help & empty states

| # | Task | Files | Done when |
|---|---|---|---|
| 4.1 | `HelpHint` component: "؟" button → drawer with Persian text + «بیشتر در راهنما» link to `/help#section` | `components/HelpHint.tsx` | Placed on Meta connect, import, prospecting, billing |
| 4.2 | `Empty` upgraded: title + explanation + up to 3 action buttons | `components/ui.tsx` | Backwards compatible with existing callers |
| 4.3 | Empty states for leads, tasks, campaigns, imports, prospecting queue, templates, segments, reports, integrations | pages | No blank list pages; each offers a next action |

## P1-5 First-run tour

| # | Task | Files | Done when |
|---|---|---|---|
| 5.1 | Tour component anchored on real elements (nav item, search, add-lead button, help link): 4 steps, next/skip, Esc, focus management, `aria-live` | `components/Tour.tsx` | Keyboard-only usable |
| 5.2 | Show once after first login (server flag `User.tourSeenAt` or org setting), replayable from `/help` | `Layout.tsx`, `pages/Help.tsx`, `modules/auth.ts` | Skipping persists; replay works |

## P1-6 Form simplification

| # | Task | Files | Done when |
|---|---|---|---|
| 6.1 | Lead form: Simple (name, phone/username, source, status, assignee) / Advanced (rest, collapsed) toggle, default Simple | `pages/Leads.tsx`, `pages/LeadDetail.tsx` | Existing fields all reachable |
| 6.2 | Campaign form: same pattern | `pages/Campaigns.tsx` | Same |
| 6.3 | Remember the chosen mode per user (localStorage) | both | Mode persists |

## P1-7 Tests & gate

| # | Task | Done when |
|---|---|---|
| 7.1 | API test: onboarding progress PATCH persists and is org-isolated | New case in `apps/api/test/api.e2e.spec.ts` |
| 7.2 | Web unit test: help content shape (5 steps, 15 terms, 10 FAQ) + search returns matches | `apps/web/src/lib/help.test.ts` |
| 7.3 | E2E: nav groups visible, `/help` loads, tour appears once and can be skipped | `apps/web/e2e/help.spec.ts` |
| 7.4 | All three gates green; phase report delivered | Report format from the brief |

## Open questions blocking P1

1. **Extension path (phase 2) vs. the hard limit «بدون اسکرپینگ اینستاگرام»** — reading the rendered DOM of instagram.com is still automated extraction of Instagram data, even when user-initiated and without auto-scroll. Needs an explicit decision before phase 2.
2. Nav items without a real destination today: «فرم لید» and «قالب پیام» are sections inside other pages — deep links are proposed above; a dedicated page for either is also possible.
3. Onboarding/tour flags: organisation-level (shared across devices) is proposed; user-level is the alternative.
