#!/usr/bin/env node
/**
 * Validates environment variables before the app starts, so a missing or malformed value fails loudly with a
 * readable message instead of crashing at the first request.
 *
 * Usage: node scripts/check-env.mjs [--production]
 * Exit code 0 = ok (warnings allowed), 1 = blocking problems.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const production = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const errors = [];
const warnings = [];
const ok = [];

const has = (k) => (process.env[k] ?? '').trim().length > 0;
const need = (k, why) => { if (has(k)) ok.push(k); else errors.push(`${k} is required${why ? ` — ${why}` : ''}`); };
const secret = (k, min = 32) => {
  if (!has(k)) return errors.push(`${k} is required (${min}+ characters)`);
  if (process.env[k].length < min) errors.push(`${k} must be at least ${min} characters (currently ${process.env[k].length})`);
  if (/^(changeme|secret|test|password)/i.test(process.env[k])) errors.push(`${k} looks like a placeholder`);
  ok.push(k);
};
const url = (k, required = true) => {
  if (!has(k)) return required ? errors.push(`${k} is required (a URL)`) : warnings.push(`${k} is empty`);
  try { const u = new URL(process.env[k]); if (!/^https?:|^postgres/.test(u.protocol)) errors.push(`${k} has an unexpected scheme (${u.protocol})`); else ok.push(k); }
  catch { errors.push(`${k} is not a valid URL`); }
};

need('DATABASE_URL', 'Postgres connection string (Neon/Supabase pooled URL in production)');
if (has('DATABASE_URL') && !/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL)) errors.push('DATABASE_URL must start with postgresql://');
secret('JWT_SECRET');
secret('ENCRYPTION_KEY', 32);
url('APP_URL', production);
url('API_URL', production);

if (production) {
  if (process.env.EMBEDDED_PG === 'true') warnings.push('EMBEDDED_PG=true in production — the bundled database is for single-machine use only');
  if ((process.env.APP_URL ?? '').includes('localhost')) errors.push('APP_URL points at localhost in production');
  if (!has('SEED_ADMIN_PASSWORD')) warnings.push('SEED_ADMIN_PASSWORD is empty — the seeded admin keeps its previous password');
  if (process.env.SEED_SAMPLE_DATA === 'true') warnings.push('SEED_SAMPLE_DATA=true adds demo leads — turn it off in production');
  if ((process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean).length === 0) warnings.push('CORS_ORIGINS is empty — browser requests from another origin will fail');
}

// Optional integrations: report status, never block.
const optional = [
  ['META_APP_ID', 'Meta/Facebook login'], ['META_APP_SECRET', 'Meta webhook signatures'],
  ['INSTAGRAM_APP_ID', 'Instagram login'], ['INSTAGRAM_APP_SECRET', 'Instagram login'],
  ['META_WEBHOOK_VERIFY_TOKEN', 'Meta webhook handshake'],
  ['WHATSAPP_TOKEN', 'WhatsApp Cloud API'], ['WHATSAPP_PHONE_NUMBER_ID', 'WhatsApp Cloud API'],
  ['NOQTE_API_KEY', 'AI features'],
];
const disabled = [];
for (const [k, feature] of optional) if (!has(k)) disabled.push(`${feature} (${k})`);

const report = () => {
  console.log('\nEAZAZI LEAD — environment check' + (production ? ' (production)' : '') + '\n');
  console.log(`  ok        ${ok.length}`);
  if (disabled.length) console.log(`  optional  ${disabled.length} not set — these features stay off: ${disabled.join(', ')}`);
  for (const w of warnings) console.log(`  warning   ${w}`);
  for (const e of errors) console.log(`  ERROR     ${e}`);
  console.log(errors.length ? `\n${errors.length} blocking problem(s).\n` : '\nAll required variables are present.\n');
};
report();
process.exit(errors.length ? 1 : 0);
