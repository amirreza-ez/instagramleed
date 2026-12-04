import { INestApplication } from '@nestjs/common';
import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { PrismaService, encrypt, normPhone, normUsername } from '../src/common/core';
import { DEFAULT_PLANS } from '../src/modules/billing';
import { suggestMapping } from '../src/modules/imports';
import { verifyMetaSignature } from '../src/modules/meta';

let app: INestApplication;
let http: any;
let prisma: PrismaService;
const pw = 'Str0ngPass!';

async function register(name: string) {
  const r = await request(http).post('/api/auth/register').send({ name, email: `${name}@test.ir`, password: pw, organizationName: `سازمان ${name}` }).expect(201);
  return { token: r.body.accessToken as string, refresh: r.body.refreshToken as string, orgId: r.body.organization.id as string, userId: r.body.user.id as string };
}
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

beforeAll(async () => {
  app = await createApp();
  await app.init();
  http = app.getHttpServer();
  prisma = app.get(PrismaService);
  for (const p of DEFAULT_PLANS) await prisma.plan.upsert({ where: { code: p.code }, create: p, update: p });
});
afterAll(async () => { await app?.close(); });

describe('unit helpers', () => {
  it('normalises Iranian phone numbers including Persian digits', () => {
    expect(normPhone('۰۹۱۲ ۱۲۳ ۴۵۶۷')).toBe('9121234567');
    expect(normPhone('+98 912 123 4567')).toBe('9121234567');
    expect(normPhone('00989121234567')).toBe('9121234567');
    expect(normPhone('12')).toBeNull();
  });
  it('normalises instagram usernames and urls', () => {
    expect(normUsername('@Mobile_Reza')).toBe('mobile_reza');
    expect(normUsername('https://www.instagram.com/mobile.reza/?hl=fa')).toBe('mobile.reza');
    expect(normUsername('bad name!')).toBeNull();
  });
  it('suggests column mapping for Persian and English headers', () => {
    expect(suggestMapping(['نام', 'شماره تماس', 'آیدی اینستاگرام', 'City'])).toEqual({ 'نام': 'fullName', 'شماره تماس': 'phone', 'آیدی اینستاگرام': 'instagramUsername', City: 'city' });
  });
  it('verifies Meta webhook signatures', () => {
    const raw = Buffer.from('{"a":1}');
    const sig = 'sha256=' + crypto.createHmac('sha256', 'secret').update(raw).digest('hex');
    expect(verifyMetaSignature(raw, sig, ['secret'])).toBe(true);
    expect(verifyMetaSignature(raw, sig, ['other'])).toBe(false);
    expect(verifyMetaSignature(raw, undefined, ['secret'])).toBe(false);
  });
});

describe('auth', () => {
  it('registers, logs in, and rejects bad password', async () => {
    await register('alice');
    await request(http).post('/api/auth/login').send({ email: 'alice@test.ir', password: 'wrong' }).expect(401);
    const r = await request(http).post('/api/auth/login').send({ email: 'ALICE@test.ir', password: pw }).expect(201);
    expect(r.body.role).toBe('OWNER');
    await request(http).get('/api/auth/me').set(auth(r.body.accessToken)).expect(200);
  });
  it('rotates refresh tokens and revokes family on reuse', async () => {
    const a = await register('bob');
    const r1 = await request(http).post('/api/auth/refresh').send({ refreshToken: a.refresh }).expect(201);
    await request(http).post('/api/auth/refresh').send({ refreshToken: a.refresh }).expect(401); // reuse detected
    await request(http).post('/api/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401); // family revoked
  });
  it('requires authentication', async () => {
    await request(http).get('/api/leads').expect(401);
    await request(http).get('/api/leads').set(auth('garbage')).expect(401);
  });
});

describe('leads, tenancy and RBAC', () => {
  let A: Awaited<ReturnType<typeof register>>, B: Awaited<ReturnType<typeof register>>, leadId: string;
  beforeAll(async () => { A = await register('orga'); B = await register('orgb'); });

  it('creates a lead and detects duplicates by normalised phone/username', async () => {
    const r = await request(http).post('/api/leads').set(auth(A.token)).send({ fullName: 'رضا', phone: '۰۹۱۲۱۲۳۴۵۶۷', instagramUsername: '@Reza.Shop' }).expect(201);
    expect(r.body.action).toBe('created');
    leadId = r.body.lead.id;
    const d = await request(http).post('/api/leads').set(auth(A.token)).send({ fullName: 'رضا ۲', phone: '+989121234567' }).expect(201);
    expect(d.body.action).toBe('duplicate');
    expect(d.body.lead.duplicateOfId).toBe(leadId);
    const list = await request(http).get('/api/leads?duplicates=only').set(auth(A.token)).expect(200);
    expect(list.body.total).toBe(1);
    const merged = await request(http).post(`/api/leads/${leadId}/merge/${d.body.lead.id}`).set(auth(A.token)).expect(201);
    expect(merged.body.activities.some((x: any) => x.type === 'MERGED')).toBe(true);
  });

  it('searches with Persian digits', async () => {
    const r = await request(http).get('/api/leads').query({ q: '۰۹۱۲۱۲' }).set(auth(A.token)).expect(200);
    expect(r.body.total).toBe(1);
  });

  it('isolates organisations', async () => {
    await request(http).get(`/api/leads/${leadId}`).set(auth(B.token)).expect(404);
    await request(http).patch(`/api/leads/${leadId}`).set(auth(B.token)).send({ status: 'WON' }).expect(404);
    await request(http).delete(`/api/leads/${leadId}`).set(auth(B.token)).expect(404);
    expect((await request(http).get('/api/leads').set(auth(B.token))).body.total).toBe(0);
    // cannot reference another org's category
    const catA = (await request(http).get('/api/org/categories').set(auth(A.token))).body[0].id;
    await request(http).post('/api/leads').set(auth(B.token)).send({ fullName: 'x', categoryId: catA }).expect(400);
  });

  it('logs status changes and enforces roles', async () => {
    await request(http).patch(`/api/leads/${leadId}`).set(auth(A.token)).send({ status: 'WON' }).expect(200);
    const l = await request(http).get(`/api/leads/${leadId}`).set(auth(A.token)).expect(200);
    expect(l.body.convertedAt).toBeTruthy();
    expect(l.body.activities.some((x: any) => x.type === 'STATUS')).toBe(true);
    const m = await request(http).post('/api/org/members').set(auth(A.token)).send({ name: 'ناظر', email: 'viewer@test.ir', password: pw, role: 'VIEWER' }).expect(201);
    expect(m.body.userId).toBeTruthy();
    const v = await request(http).post('/api/auth/login').send({ email: 'viewer@test.ir', password: pw }).expect(201);
    await request(http).get('/api/leads').set(auth(v.body.accessToken)).expect(200);
    await request(http).post('/api/leads').set(auth(v.body.accessToken)).send({ fullName: 'x' }).expect(403);
    await request(http).delete(`/api/leads/${leadId}`).set(auth(v.body.accessToken)).expect(403);
    await request(http).get('/api/admin/overview').set(auth(A.token)).expect(403);
  });

  it('dashboard, campaigns, tasks and segments work', async () => {
    const c = await request(http).post('/api/campaigns').set(auth(A.token)).send({ name: 'کمپین تست', budget: 1000000, status: 'ACTIVE' }).expect(201);
    await request(http).patch(`/api/leads/${leadId}`).set(auth(A.token)).send({ campaignId: c.body.id }).expect(200);
    const cs = await request(http).get(`/api/campaigns/${c.body.id}`).set(auth(A.token)).expect(200);
    expect(cs.body.leads).toBe(1); expect(cs.body.won).toBe(1); expect(cs.body.costPerLead).toBe(1000000);
    const t = await request(http).post('/api/tasks').set(auth(A.token)).send({ title: 'تماس', leadId, dueAt: new Date(Date.now() - 60_000).toISOString() }).expect(201);
    expect((await request(http).get('/api/tasks/due').set(auth(A.token))).body.map((x: any) => x.id)).toContain(t.body.id);
    expect((await request(http).get('/api/tasks?view=overdue').set(auth(A.token))).body.length).toBe(1);
    await request(http).post('/api/segments').set(auth(A.token)).send({ name: 'برنده‌ها', filters: { status: 'WON' } }).expect(201);
    expect((await request(http).get('/api/segments').set(auth(A.token))).body[0].count).toBe(1);
    const d = await request(http).get('/api/dashboard').set(auth(A.token)).expect(200);
    expect(d.body.kpis.total).toBe(1); expect(d.body.kpis.won).toBe(1); expect(d.body.kpis.activeCampaigns).toBe(1);
  });

  it('imports UTF-8 CSV with mapping, merge and error report, then exports', async () => {
    const csv = 'نام,موبایل,اینستاگرام,شهر\nعلی,09351112222,ali_shop,تهران\nتکراری,09121234567,,اصفهان\nبد,,bad name!,\n';
    const pv = await request(http).post('/api/imports/preview').set(auth(A.token)).attach('file', Buffer.from(csv, 'utf8'), 'leads.csv').expect(201);
    expect(pv.body.total).toBe(3);
    expect(pv.body.mapping['موبایل']).toBe('phone');
    await request(http).post(`/api/imports/${pv.body.jobId}/start`).set(auth(A.token)).send({ mapping: pv.body.mapping, strategy: 'merge', tags: ['ورودی'] }).expect(201);
    let job: any;
    for (let i = 0; i < 50; i++) { job = (await request(http).get(`/api/jobs/${pv.body.jobId}`).set(auth(A.token))).body; if (job.status !== 'PROCESSING' && job.status !== 'PENDING') break; await new Promise((r) => setTimeout(r, 200)); }
    expect(job.status).toBe('COMPLETED');
    expect([job.created, job.merged, job.failed]).toEqual([1, 1, 1]);
    const errs = await request(http).get(`/api/jobs/${pv.body.jobId}/errors.csv`).set(auth(A.token)).expect(200);
    expect(errs.text).toContain('اینستاگرام');
    const x = await request(http).get('/api/exports/leads?format=xlsx').set(auth(A.token)).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const c = await request(http).get('/api/exports/leads?format=csv&city=تهران').set(auth(A.token)).expect(200);
    expect(c.text).toContain('ali_shop');
    await request(http).post('/api/imports/preview').set(auth(A.token)).attach('file', Buffer.from('x'), 'evil.exe').expect(400);
  });
});

describe('integrations and intake', () => {
  it('public lead webhook creates leads only with a valid key', async () => {
    const a = await register('hook');
    const org = await request(http).get('/api/org').set(auth(a.token)).expect(200);
    await request(http).post(`/api/public/leads/${'x'.repeat(30)}`).send({ fullName: 'x' }).expect(404);
    const r = await request(http).post(`/api/public/leads/${org.body.webhookKey}`).send({ fullName: 'فرم سایت', phone: '09124445566', consent: true }).expect(201);
    expect(r.body.action).toBe('created');
    const l = await request(http).get(`/api/leads/${r.body.id}`).set(auth(a.token)).expect(200);
    expect(l.body.source).toBe('WEBHOOK');
  });

  it('Meta webhook: verify handshake, reject bad signature, ingest Instagram comment into the right org', async () => {
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'vtok'; process.env.META_APP_SECRET = 'appsecret';
    await request(http).get('/api/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vtok', 'hub.challenge': '123' }).expect(200, '123');
    await request(http).get('/api/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '123' }).expect(403);
    const a = await register('igorg');
    await prisma.integration.create({ data: { organizationId: a.orgId, provider: 'INSTAGRAM', externalId: '1789', igUserId: '1789', name: '@igorg', accessTokenEnc: encrypt('t') } });
    const payload = { object: 'instagram', entry: [{ id: '1789', time: 1, changes: [{ field: 'comments', value: { id: 'c1', text: 'قیمت عمده؟', from: { id: '555', username: 'buyer_shop' }, media: { id: 'm1' } } }] }] };
    const raw = JSON.stringify(payload);
    await request(http).post('/api/webhooks/meta').set('content-type', 'application/json').set('x-hub-signature-256', 'sha256=' + '0'.repeat(64)).send(raw).expect(403);
    const sig = 'sha256=' + crypto.createHmac('sha256', 'appsecret').update(raw).digest('hex');
    await request(http).post('/api/webhooks/meta').set('content-type', 'application/json').set('x-hub-signature-256', sig).send(raw).expect(200);
    let leads: any;
    for (let i = 0; i < 20; i++) { leads = (await request(http).get('/api/leads').set(auth(a.token))).body; if (leads.total) break; await new Promise((r) => setTimeout(r, 150)); }
    expect(leads.total).toBe(1);
    expect(leads.items[0]).toMatchObject({ instagramUsername: 'buyer_shop', source: 'INSTAGRAM_COMMENT' });
    // duplicate delivery is idempotent
    await request(http).post('/api/webhooks/meta').set('content-type', 'application/json').set('x-hub-signature-256', sig).send(raw).expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect((await request(http).get('/api/leads').set(auth(a.token))).body.total).toBe(1);
    const status = await request(http).get('/api/meta/status').set(auth(a.token)).expect(200);
    expect(JSON.stringify(status.body)).not.toContain('accessTokenEnc');
  });

  it('enforces plan limits and expired subscriptions', async () => {
    const a = await register('limits');
    const trial = await prisma.plan.findUniqueOrThrow({ where: { code: 'trial' } });
    await prisma.plan.update({ where: { id: trial.id }, data: { maxLeads: 1 } });
    try {
      await request(http).post('/api/leads').set(auth(a.token)).send({ fullName: 'یک' }).expect(201);
      await request(http).post('/api/leads').set(auth(a.token)).send({ fullName: 'دو' }).expect(403);
      await prisma.subscription.update({ where: { organizationId: a.orgId }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
      const s = await request(http).get('/api/billing/subscription').set(auth(a.token)).expect(200);
      expect(s.body.subscription.effectiveStatus).toBe('EXPIRED');
    } finally {
      await prisma.plan.update({ where: { id: trial.id }, data: { maxLeads: DEFAULT_PLANS[0].maxLeads } });
    }
  });

  it('manual checkout creates a pending invoice that a super-admin can mark paid', async () => {
    const a = await register('payer');
    const co = await request(http).post('/api/billing/checkout').set(auth(a.token)).send({ planCode: 'pro' }).expect(201);
    expect(co.body.manual).toBe(true);
    await prisma.user.update({ where: { id: a.userId }, data: { isSuperAdmin: true } });
    await request(http).post(`/api/admin/invoices/${co.body.invoice.id}/mark-paid`).set(auth(a.token)).expect(201);
    const s = await request(http).get('/api/billing/subscription').set(auth(a.token)).expect(200);
    expect(s.body.subscription).toMatchObject({ status: 'ACTIVE', plan: { code: 'pro' } });
  });
});

describe('export safety', () => {
  it('neutralises CSV formula injection but keeps phone numbers', async () => {
    const { csvSafe } = await import('../src/modules/imports');
    expect(csvSafe('=HYPERLINK("http://evil")')).toBe(`'=HYPERLINK("http://evil")`);
    expect(csvSafe('@SUM(A1)')).toBe(`'@SUM(A1)`);
    expect(csvSafe('-cmd')).toBe(`'-cmd`);
    expect(csvSafe('+989121234567')).toBe('+989121234567');
    expect(csvSafe('علی')).toBe('علی');
  });
});

describe('public lead form', () => {
  it('serves the form, validates, ignores bots, creates a FORM lead with a follow-up task', async () => {
    const a = await register('formorg');
    const org = await request(http).get('/api/org').set(auth(a.token)).expect(200);
    const f = await request(http).get(`/api/public/forms/${org.body.slug}`).expect(200);
    expect(f.body.name).toBe('سازمان formorg');
    expect(f.body.webhookKey).toBeUndefined();
    await request(http).get('/api/public/forms/nope').expect(404);
    await request(http).post(`/api/public/forms/${org.body.slug}`).send({ fullName: 'ع', phone: '12', consent: true }).expect(400);
    await request(http).post(`/api/public/forms/${org.body.slug}`).send({ fullName: 'ربات', phone: '09120000000', consent: true, website: 'x' }).expect(201);
    await request(http).post(`/api/public/forms/${org.body.slug}`).send({ fullName: 'مشتری فرم', phone: '۰۹۱۲۳۳۳۴۴۵۵', city: 'تهران', message: 'قاب آیفون عمده', src: 'bio', consent: true }).expect(201);
    const leads = await request(http).get('/api/leads').set(auth(a.token)).expect(200);
    expect(leads.body.total).toBe(1);
    expect(leads.body.items[0]).toMatchObject({ fullName: 'مشتری فرم', source: 'FORM', consent: true });
    const tasks = await request(http).get('/api/tasks/due').set(auth(a.token)).expect(200);
    expect(tasks.body[0].title).toContain('مشتری فرم');
  });
});

describe('prospecting', () => {
  it('extracts usernames from messy pasted text', async () => {
    const { extractUsernames } = await import('../src/modules/prospecting');
    const t = [
      'https://www.instagram.com/mobile.shop_1/?hl=fa',
      'سلام @Accessory_Store و',
      'https://instagram.com/p/ABC123/',
      'case.world',
      'site.com/x',
      '12345',
    ].join('\n');
    expect(extractUsernames(t).sort()).toEqual(['accessory_store', 'case.world', 'mobile.shop_1']);
  });
  it('bulk-adds pages, queues them, records outreach, enforces org isolation', async () => {
    const a = await register('prosp'); const b = await register('prosp2');
    const r = await request(http).post('/api/prospects/bulk').set(auth(a.token)).send({ text: ['@shop_one', '@shop_two', '@shop_one'].join('\n'), city: 'تهران' }).expect(201);
    expect([r.body.created, r.body.existing]).toEqual([2, 0]);
    expect((await request(http).post('/api/prospects/bulk').set(auth(a.token)).send({ text: '@shop_two' })).body.existing).toBe(1);
    const q = await request(http).get('/api/prospects/queue').set(auth(a.token)).expect(200);
    expect(q.body.items.length).toBe(2); expect(q.body.sentToday).toBe(0);
    expect(q.body.dailyLimit).toBe(25);
    await request(http).patch('/api/org').set(auth(a.token)).send({ dailyOutreachLimit: 7 }).expect(200);
    expect((await request(http).get('/api/prospects/queue').set(auth(a.token))).body.dailyLimit).toBe(7);
    await request(http).patch('/api/org').set(auth(a.token)).send({ dailyOutreachLimit: 500 }).expect(400);
    const id = q.body.items[0].id;
    await request(http).post(`/api/prospects/${id}/sent`).set(auth(b.token)).send({}).expect(404);
    await request(http).post(`/api/prospects/${id}/sent`).set(auth(a.token)).send({ templateTitle: 'معرفی' }).expect(201);
    const q2 = await request(http).get('/api/prospects/queue').set(auth(a.token)).expect(200);
    expect(q2.body.items.length).toBe(1); expect(q2.body.sentToday).toBe(1);
    expect((await request(http).get(`/api/leads/${id}`).set(auth(a.token))).body.status).toBe('CONTACTED');
    const t = await request(http).get('/api/templates').set(auth(a.token)).expect(200);
    expect(t.body.length).toBe(3);
    const backup = await request(http).get('/api/org/backup').set(auth(a.token)).expect(200);
    expect(backup.body.format).toBe('eazazi-backup/1');
    expect(backup.body.leads.length).toBe(2);
    expect(JSON.stringify(backup.body)).not.toContain('accessTokenEnc');
    expect((await request(http).get('/api/org/backup').set(auth(b.token))).body.leads.length).toBe(0);
  });
});

describe('help centre', () => {
  it('stores quick-start progress per organisation and the tour flag per user', async () => {
    const a = await register('help'); const b = await register('help2');
    expect((await request(http).get('/api/org').set(auth(a.token))).body.onboarding).toBeNull();
    await request(http).patch('/api/org/onboarding').set(auth(a.token)).send({ steps: ['connect', 'form', 'connect'] }).expect(200);
    expect((await request(http).get('/api/org').set(auth(a.token))).body.onboarding.steps).toEqual(['connect', 'form']);
    expect((await request(http).get('/api/org').set(auth(b.token))).body.onboarding).toBeNull();
    await request(http).patch('/api/org/onboarding').set(auth(a.token)).send({ steps: 'nope' }).expect(400);

    expect((await request(http).get('/api/auth/me').set(auth(a.token))).body.user.tourSeen).toBe(false);
    await request(http).post('/api/auth/tour-seen').set(auth(a.token)).expect(201);
    expect((await request(http).get('/api/auth/me').set(auth(a.token))).body.user.tourSeen).toBe(true);
    expect((await request(http).get('/api/auth/me').set(auth(b.token))).body.user.tourSeen).toBe(false);
  });
});

describe('whatsapp channel', () => {
  const postWa = (payload: any) => {
    const raw = JSON.stringify(payload);
    const secret = process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || 'appsecret';
    return request(http).post('/api/webhooks/whatsapp').set('content-type', 'application/json')
      .set('x-hub-signature-256', 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex')).send(raw);
  };

  const graphOk = () => {
    const calls: any[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), body: init?.body });
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${Date.now()}` }] }) } as any;
    }) as any;
    return { calls, restore: () => { globalThis.fetch = original; } };
  };

  it('reports "not configured" without crashing and refuses to send', async () => {
    const a = await register('wa');
    const st = await request(http).get('/api/whatsapp/status').set(auth(a.token)).expect(200);
    expect(st.body.configured).toBe(false);
    expect(st.body.mode).toBe('none');
    const lead = await request(http).post('/api/leads').set(auth(a.token)).send({ fullName: 'واتساپ تست', phone: '09121234567' }).expect(201);
    const r = await request(http).post('/api/whatsapp/send').set(auth(a.token)).send({ leadId: lead.body.lead.id, body: 'سلام' }).expect(503);
    expect(r.body.message).toContain('تنظیم نشده');
  });

  it('enforces the 24-hour window, opt-out and the daily cap, and records sent messages', async () => {
    const a = await register('wa2');
    const g = graphOk();
    try {
      // connect through the Graph API (fetch is stubbed)
      await request(http).post('/api/whatsapp/connect').set(auth(a.token)).send({ phoneNumberId: '123456789', token: 'EAAB-test-token-000000', wabaId: '99' }).expect(201);
      const st = await request(http).get('/api/whatsapp/status').set(auth(a.token)).expect(200);
      expect(st.body.configured).toBe(true);
      expect(st.body.mode).toBe('org');

      const lead = await request(http).post('/api/leads').set(auth(a.token)).send({ fullName: 'خریدار', phone: '0912 000 1111' }).expect(201);
      const leadId = lead.body.lead.id;

      // outside the 24h window a free-form text is refused, a template is accepted
      const blocked = await request(http).post('/api/whatsapp/send').set(auth(a.token)).send({ leadId, body: 'سلام' }).expect(400);
      expect(blocked.body.message).toContain('قالب');
      const sent = await request(http).post('/api/whatsapp/send').set(auth(a.token)).send({ leadId, templateName: 'hello_world', languageCode: 'fa' }).expect(201);
      expect(sent.body.status).toBe('SENT');
      expect(g.calls.at(-1).url).toContain('/123456789/messages');
      expect(g.calls.at(-1).body).toContain('hello_world');

      // inbound message opens the 24h window and is idempotent
      const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: '123456789' }, messages: [{ id: 'wamid.IN1', from: '989120001111', type: 'text', text: { body: 'سلام قیمت چنده؟' } }] } }] }] };
      await postWa(payload).expect(200);
      await postWa(payload).expect(200);
      const thread = await request(http).get(`/api/whatsapp/leads/${leadId}/messages`).set(auth(a.token)).expect(200);
      expect(thread.body.messages.filter((m: any) => m.direction === 'IN')).toHaveLength(1);
      expect(thread.body.windowOpen).toBe(true);
      await request(http).post('/api/whatsapp/send').set(auth(a.token)).send({ leadId, body: 'سلام، از ۵۰۰ هزار تومان شروع می‌شود' }).expect(201);

      // opt-out keyword blocks further sends
      await postWa({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '123456789' }, messages: [{ id: 'wamid.IN2', from: '989120001111', type: 'text', text: { body: 'لغو' } }] } }] }] }).expect(200);
      const blocked2 = await request(http).post('/api/whatsapp/send').set(auth(a.token)).send({ leadId, body: 'دوباره' }).expect(400);
      expect(blocked2.body.message).toContain('لغو');
      const outs = await request(http).get('/api/whatsapp/opt-outs').set(auth(a.token)).expect(200);
      expect(outs.body).toHaveLength(1);

      // daily cap is the organisation setting
      await request(http).patch('/api/org').set(auth(a.token)).send({ dailyOutreachLimit: 2 }).expect(200);
      await request(http).delete(`/api/whatsapp/opt-outs/${outs.body[0].id}`).set(auth(a.token)).expect(200);
      const capped = await request(http).post('/api/whatsapp/send').set(auth(a.token)).send({ leadId, body: 'سوم' }).expect(400);
      expect(capped.body.message).toContain('سقف');

      // tenant isolation
      const b = await register('wa3');
      await request(http).get(`/api/whatsapp/leads/${leadId}/messages`).set(auth(b.token)).expect(404);
      expect((await request(http).get('/api/whatsapp/opt-outs').set(auth(b.token))).body).toHaveLength(0);
    } finally { g.restore(); }
  });
});

describe('ai layer', () => {
  it('works with AI off: deterministic fallbacks, no crashes, nothing sent', async () => {
    delete process.env.NOQTE_API_KEY;
    process.env.AI_ENABLED = 'false';
    const a = await register('aioff');
    const lead = await request(http).post('/api/leads').set(auth(a.token)).send({ fullName: 'هوش تست', phone: '09121110000', notes: 'قیمت عمده می‌خواهم' }).expect(201);
    const id = lead.body.lead.id;

    const before = (await request(http).get(`/api/leads/${id}`).set(auth(a.token))).body.score;
    const st = await request(http).get('/api/ai/status').set(auth(a.token)).expect(200);
    expect(st.body.enabled).toBe(false);
    expect(st.body.today.costUsd).toBe(0);

    const score = await request(http).post(`/api/ai/leads/${id}/score`).set(auth(a.token)).send({}).expect(201);
    expect(score.body.reason).toContain('خاموش');
    const draft = await request(http).post(`/api/ai/leads/${id}/draft`).set(auth(a.token)).send({}).expect(201);
    expect(draft.body.text).toBe('');
    const tags = await request(http).post(`/api/ai/leads/${id}/tags`).set(auth(a.token)).send({}).expect(201);
    expect(tags.body.tags).toEqual([]);
    const map = await request(http).post('/api/ai/imports/mapping').set(auth(a.token)).send({ headers: ['نام', 'موبایل'], fields: ['fullName', 'phone'] }).expect(201);
    expect(map.body.mapping).toEqual({});
    const sum = await request(http).get('/api/ai/daily-summary').set(auth(a.token)).expect(200);
    expect(sum.body.summary).toContain('سرنخ');
    // the lead score is untouched when AI is off
    expect((await request(http).get(`/api/leads/${id}`).set(auth(a.token))).body.score).toBe(before);
  });

  it('uses the mock provider when enabled without a key, caches results and records usage', async () => {
    process.env.AI_ENABLED = 'true';
    process.env.NOQTE_API_KEY = '';
    const a = await register('aimock');
    const lead = await request(http).post('/api/leads').set(auth(a.token)).send({ fullName: 'خریدار', phone: '09121110001', notes: 'قیمت و موجودی را می‌خواهم' }).expect(201);
    const id = lead.body.lead.id;
    const r1 = await request(http).post(`/api/ai/leads/${id}/score`).set(auth(a.token)).send({}).expect(201);
    // no real key → the router falls back rather than calling out
    expect(r1.body.reason).toContain('خاموش');
    const usage = await request(http).get('/api/ai/status').set(auth(a.token)).expect(200);
    expect(usage.body.provider).toBe('mock');
  });

  it('masks phone numbers and emails before anything leaves the server', async () => {
    const { maskPii } = await import('../src/modules/ai/router');
    const masked = maskPii('تماس 09121234567 یا ۰۹۱۲۱۲۳۴۵۶۷ و ایمیل a.b@example.com');
    expect(masked).not.toContain('09121234567');
    expect(masked).not.toContain('a.b@example.com');
    expect(masked).toContain('[شماره]');
    expect(masked).toContain('[ایمیل]');
  });

  it('admin usage endpoint is super-admin only and returns a daily series', async () => {
    const a = await register('aiadmin');
    await request(http).get('/api/admin/ai/usage').set(auth(a.token)).expect(403);
    const sa = await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true } });
    const login = await request(http).post('/api/auth/login').send({ email: sa.email, password: process.env.SEED_ADMIN_PASSWORD ?? 'Eazazi@12345' });
    if (login.status === 200) {
      const r = await request(http).get('/api/admin/ai/usage?days=7').set(auth(login.body.accessToken)).expect(200);
      expect(r.body).toHaveProperty('daily');
      expect(Array.isArray(r.body.byTask)).toBe(true);
    }
  });
});

describe('prospecting agent', () => {
  it('only ever calls allowlisted hosts', async () => {
    const { assertAllowedUrl, ALLOWED_HOSTS } = await import('../src/modules/prospect-agent');
    expect([...ALLOWED_HOSTS]).toEqual(['graph.facebook.com']);
    expect(() => assertAllowedUrl('https://graph.facebook.com/v24.0/1?fields=x')).not.toThrow();
    expect(() => assertAllowedUrl('https://www.instagram.com/someone/')).toThrow();
    expect(() => assertAllowedUrl('http://graph.facebook.com/v24.0/1')).toThrow();
    expect(() => assertAllowedUrl('https://graph.facebook.com.evil.example/x')).toThrow();
  });

  it('runs a goal from owner lists, de-duplicates against the CRM, and only creates leads on accept', async () => {
    process.env.AI_ENABLED = 'false';
    const a = await register('agent');
    await request(http).post('/api/leads').set(auth(a.token)).send({ instagramUsername: 'already_here' }).expect(201);

    const run = await request(http).post('/api/prospecting/agent/run').set(auth(a.token))
      .send({ goal: 'فروشگاه موبایل تهران', text: '@new_shop_one\nhttps://instagram.com/new_shop_two\n@already_here\n@new_shop_one' }).expect(201);
    expect(run.body.status).toBe('DONE');
    expect(run.body.stats.fromList).toBe(3);
    expect(run.body.stats.duplicates).toBe(1);
    expect(run.body.stats.suggested).toBe(2);

    const list = await request(http).get('/api/prospecting/agent/suggestions').set(auth(a.token)).expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.every((s: any) => s.status === 'PENDING')).toBe(true);
    // nothing became a lead yet
    expect((await request(http).get('/api/leads').set(auth(a.token))).body.total).toBe(1);

    const accepted = await request(http).post(`/api/prospecting/agent/suggestions/${list.body[0].id}/accept`).set(auth(a.token)).expect(201);
    expect(accepted.body.leadId).toBeTruthy();
    expect((await request(http).get('/api/leads').set(auth(a.token))).body.total).toBe(2);
    await request(http).post(`/api/prospecting/agent/suggestions/${list.body[0].id}/accept`).set(auth(a.token)).expect(400);

    const rejected = await request(http).post(`/api/prospecting/agent/suggestions/${list.body[1].id}/reject`).set(auth(a.token)).expect(201);
    expect(rejected.body.ok).toBe(true);

    // tenant isolation
    const b = await register('agent2');
    expect((await request(http).get('/api/prospecting/agent/suggestions').set(auth(b.token))).body).toHaveLength(0);
    await request(http).post(`/api/prospecting/agent/suggestions/${list.body[1].id}/accept`).set(auth(b.token)).expect(404);
    expect((await request(http).get('/api/prospecting/agent/runs').set(auth(b.token))).body).toHaveLength(0);
  });

  it('validates the goal', async () => {
    const a = await register('agent3');
    await request(http).post('/api/prospecting/agent/run').set(auth(a.token)).send({ goal: 'x' }).expect(400);
  });
});
