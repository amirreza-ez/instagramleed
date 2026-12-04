# Migrating from Neon to Supabase

Supabase becomes the single source of truth; Neon is retired afterwards. Nothing here deletes data — the copy
script only inserts/updates rows in the target.

## 0. Prerequisites

- A Supabase project (region: closest to `fra1`, e.g. `eu-central-1`).
- Both connection strings from **Project Settings → Database → Connection string**:
  - **Pooled** (port `6543`, add `?pgbouncer=true&connection_limit=1`) → `DATABASE_URL`
  - **Direct** (port `5432`) → `DIRECT_URL`
- A fresh JSON backup from the live app: Settings → پروفایل سازمان → «دانلود پشتیبان کامل (JSON)». Store it in `backups/`.

## 1. Rehearse on a copy (never skip this)

```bash
# target: a scratch Supabase project or a local Postgres
pnpm -C apps/api exec prisma migrate deploy            # needs DIRECT_URL pointing at the target
SOURCE_DATABASE_URL="$NEON_DIRECT_URL" TARGET_DATABASE_URL="$SCRATCH_DIRECT_URL" \
  node scripts/migrate-neon-to-supabase.mjs
```

The script prints source/target row counts per table and exits non-zero on any mismatch. Re-running it is safe
(idempotent upserts).

## 2. Cut over

1. Put the site in maintenance if the business needs zero drift (optional; the copy takes a minute).
2. Run the same command with `TARGET_DATABASE_URL="$SUPABASE_DIRECT_URL"`.
3. In Vercel → Settings → Environment Variables (Production + Preview), set:
   - `DATABASE_URL` = Supabase **pooled** URL
   - `DIRECT_URL` = Supabase **direct** URL
   Keep every other variable unchanged.
4. Redeploy (Vercel → Deployments → Redeploy, or push any commit). The build runs `prisma migrate deploy` against
   `DIRECT_URL` and fails loudly if a migration cannot apply.
5. Open `/api/health` and confirm `status: "ok"`, `db: "ok"` and that `migration` names the newest migration.
6. Log in and spot-check: dashboard counts, a lead, the prospecting queue, settings.

## 3. Rollback

Vercel keeps the previous deployment. Point `DATABASE_URL`/`DIRECT_URL` back at Neon and redeploy — Neon is left
untouched for exactly this reason. Do not delete the Neon project until at least one full week of normal use on
Supabase.

## 4. After the move

- Neon project: keep for one week, then delete.
- Keep a daily logical backup (see `docs/DEPLOY.md`).
- Supabase free tier **pauses idle projects after ~1 week** — either add a daily keep-alive (a scheduled request to
  `/api/health` already touches the database) or use the Pro plan for a paying product.
- `service_role` keys are never used by this app: authentication is ours, the API connects with the Postgres URL
  only. If Storage is added later, keep the key server-side only.
