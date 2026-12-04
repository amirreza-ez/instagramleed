#!/usr/bin/env node
/**
 * Copies every row from one Postgres database to another (Neon → Supabase), in dependency order.
 *
 * Safe by design: idempotent (upsert by primary key), verifies row counts before and after, and never deletes
 * anything in the target. Refuses to run when the source and target point at the same database.
 *
 * Usage:
 *   SOURCE_DATABASE_URL="postgresql://…neon…" TARGET_DATABASE_URL="postgresql://…supabase…" \
 *     node scripts/migrate-neon-to-supabase.mjs [--dry-run] [--only=Lead,Task]
 */
import { PrismaClient } from '@prisma/client';

const source = process.env.SOURCE_DATABASE_URL;
const target = process.env.TARGET_DATABASE_URL;
const dryRun = process.argv.includes('--dry-run');
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);

if (!source || !target) {
  console.error('Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL.');
  process.exit(1);
}
if (source === target) {
  console.error('Source and target are identical — refusing to run.');
  process.exit(1);
}

/** Parents before children; every model in the schema appears exactly once. */
const ORDER = [
  'Plan', 'Organization', 'User', 'Membership', 'Category', 'Campaign', 'Segment',
  'Lead', 'Task', 'Activity', 'MessageTemplate', 'Subscription', 'Invoice',
  'Integration', 'IntegrationLog', 'WebhookEvent', 'Job', 'AuditLog', 'RefreshToken',
  'WhatsappAccount', 'WhatsappMessage', 'OptOut', 'AiUsage', 'AiCache',
];

const src = new PrismaClient({ datasources: { db: { url: source } } });
const dst = new PrismaClient({ datasources: { db: { url: target } } });

const CHUNK = 500;
const plural = (m) => m.charAt(0).toLowerCase() + m.slice(1);

async function countAll(client, model) {
  try { return await client[plural(model)].count(); } catch { return null; }
}

async function copyModel(model) {
  const delegate = plural(model);
  if (!src[delegate] || !dst[delegate]) return { model, skipped: 'not in client' };
  const total = await src[delegate].count();
  let copied = 0;
  for (let skip = 0; skip < total; skip += CHUNK) {
    const rows = await src[delegate].findMany({ skip, take: CHUNK });
    if (!rows.length) break;
    if (dryRun) { copied += rows.length; continue; }
    // createMany would be faster but cannot upsert; per-row upsert keeps the script idempotent.
    for (const row of rows) {
      const id = row.id ?? row.hash ?? row.email ?? row.code;
      const where = row.id ? { id: row.id } : row.hash ? { hash: row.hash } : row.email ? { email: row.email } : { code: row.code };
      await dst[delegate].upsert({ where, create: row, update: row });
      copied++;
    }
  }
  return { model, copied, total };
}

(async () => {
  console.log(`\nNeon → Supabase copy${dryRun ? ' (dry run)' : ''}\n`);
  const before = {};
  const after = {};
  let failed = false;
  try {
    for (const model of ORDER) {
      if (only.length && !only.includes(model)) continue;
      before[model] = await countAll(src, model);
      const r = await copyModel(model);
      after[model] = await countAll(dst, model);
      if (r.skipped) { console.log(`  ${model.padEnd(18)} skipped (${r.skipped})`); continue; }
      const okCount = (after[model] ?? 0) >= (before[model] ?? 0);
      if (!okCount) failed = true;
      console.log(`  ${model.padEnd(18)} source ${String(before[model] ?? '?').padStart(6)}  target ${String(after[model] ?? '?').padStart(6)}  ${okCount ? 'ok' : 'MISMATCH'}`);
    }
  } catch (e) {
    failed = true;
    console.error('\nCopy failed:', e.message);
  } finally {
    await src.$disconnect();
    await dst.$disconnect();
  }
  console.log(failed ? '\nRow counts do not match — nothing was deleted; fix and re-run.\n' : '\nAll models copied and verified.\n');
  process.exit(failed ? 1 : 0);
})();
