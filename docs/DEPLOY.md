# Deploy & development workflow

## Daily development (no rebuilds)
`pnpm dev` → http://localhost:5173 — code changes appear instantly (hot reload). No Windows build needed.

## Share a public HTTPS link from this PC (no account)
1. `pnpm start` (production mode, API + web on :4000)
2. In a second terminal: `pnpm share` → prints `https://xxxx.lhr.life` (changes each run; free tunnel by localhost.run)

## Permanent free hosting: Neon (database) + Vercel (app) — current production
Live: **https://instagramleed.vercel.app** · repo: `github.com/amirreza-ez/instagramleed` · every push to `main` deploys automatically.

1. **Neon** — neon.tech → New project (region: `eu-central-1`) → copy two connection strings:
   - *pooled* → `DATABASE_URL` (use `?pgbouncer=true&connection_limit=1`)
   - *direct* → `DIRECT_URL` (used only by `prisma migrate deploy` during the build)
2. **Vercel** — vercel.com → Add New Project → import the repo. `vercel.json` already sets:
   - install: `pnpm install --filter @eazazi/api... --filter @eazazi/web...`
   - build: `prisma generate` → API build → `DATABASE_URL=$DIRECT_URL prisma migrate deploy` → web build
   - output: `apps/web/dist`, API as the serverless function `api/index.js` (60 s max, region `fra1`), `/f/:slug` rewritten to the SPA
3. **Environment variables** (Vercel → Settings → Environment Variables, Production + Preview):

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | Neon pooled URL |
   | `DIRECT_URL` | Neon direct URL |
   | `JWT_SECRET`, `ENCRYPTION_KEY` | 32+ random characters each |
   | `APP_URL` | `https://instagramleed.vercel.app` |
   | `API_URL` | `https://instagramleed.vercel.app` |
   | `CORS_ORIGINS` | `https://instagramleed.vercel.app` |
   | `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | first super-admin (password only used on first deploy) |
   | `SEED_SAMPLE_DATA` | leave empty in production (sample leads are demo data) |
   | `META_APP_ID`, `META_APP_SECRET`, `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` | only after the Meta app exists — see `META_SETUP.md` |

4. Open the URL and log in with the seeded admin. Migrations run during every build, so schema changes ship with the deploy.

Vercel Hobby notes: serverless functions sleep between requests (first hit after idle takes a few seconds); background work uses `waitUntil` so jobs keep running after the response. Neon free: 0.5 GB storage.

**Iran note:** `*.vercel.app` is filtered by Iranian ISPs; the app is reachable with a VPN or a custom domain. If it must be reachable without VPN for clients, put a Cloudflare-proxied domain in front (Vercel → Domains) or host the Docker image on an Iranian provider.

## Alternative: one machine / VPS
`pnpm start` on the server, or `docker compose up -d --build` with `PG_PASSWORD`, `JWT_SECRET`, `ENCRYPTION_KEY`, `SEED_ADMIN_PASSWORD` in `.env`, behind Caddy/Nginx for TLS. `render.yaml` still works for Render Starter if a paid host is preferred.

## Windows installer — only when a version is final
`pnpm desktop:dist`, then set the server address on the login screen to the production URL (Vercel or your own server). Add `app://eazazi` to `CORS_ORIGINS` on the server.
