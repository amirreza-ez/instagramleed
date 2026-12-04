/**
 * AI features exposed to the product: lead scoring, reply drafts, import column mapping, duplicate hints,
 * auto tags, daily summary and prospect fit scoring. Nothing here sends a message on its own — every result is a
 * suggestion the user reviews, and every endpoint degrades to a deterministic answer when AI is off.
 */
import { Body, Controller, Get, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AuditService, AuthCtx, Ctx, MinRole, parse, PrismaService, SuperAdminOnly } from '../../common/core';
import { AiService } from './router';

const SYSTEM_BASE = 'You are a concise CRM assistant for an Iranian mobile-phone wholesaler. Reply in Persian. Output only JSON matching the requested shape, no prose.';

const scoreSchema = z.object({ score: z.number().min(0).max(100), intent: z.enum(['hot', 'warm', 'cold']), reason: z.string().max(200) });
const tagSchema = z.object({ tags: z.array(z.string().max(30)).max(5) });
const dupSchema = z.object({ same: z.boolean(), reason: z.string().max(200) });
const mapSchema = z.object({ mapping: z.record(z.string(), z.string()) });
const summarySchema = z.object({ summary: z.string().max(1200) });
const fitSchema = z.object({ score: z.number().min(0).max(100), reason: z.string().max(200) });

@ApiTags('ai')
@Controller('ai')
export class AiController {
  constructor(private ai: AiService, private prisma: PrismaService, private audit: AuditService) {}

  @Get('status')
  async status(@Ctx() ctx: AuthCtx) {
    const [today, allTime, last] = await Promise.all([
      this.prisma.aiUsage.aggregate({ where: { organizationId: ctx.orgId, createdAt: { gte: startOfToday() } }, _sum: { costUsd: true, inputTokens: true, outputTokens: true }, _count: true }),
      this.prisma.aiUsage.aggregate({ where: { organizationId: ctx.orgId }, _sum: { costUsd: true }, _count: true }),
      this.prisma.aiUsage.findFirst({ where: { organizationId: ctx.orgId }, orderBy: { createdAt: 'desc' } }),
    ]);
    return {
      enabled: this.ai.enabled(), provider: this.ai.providerName(),
      dailyBudgetUsd: Number(process.env.AI_DAILY_BUDGET_USD ?? 2),
      today: { costUsd: round(today._sum.costUsd ?? 0), calls: today._count, inputTokens: today._sum.inputTokens ?? 0, outputTokens: today._sum.outputTokens ?? 0 },
      allTime: { costUsd: round(allTime._sum.costUsd ?? 0), calls: allTime._count },
      lastCallAt: last?.createdAt ?? null,
    };
  }

  /** Scores one lead from its notes and recent activity; stores the score so lists can sort by it. */
  @MinRole('AGENT') @Post('leads/:id/score')
  async score(@Ctx() ctx: AuthCtx, @Param('id') id: string) {
    const lead = await this.prisma.lead.findFirst({ where: { id, organizationId: ctx.orgId }, include: { activities: { orderBy: { createdAt: 'desc' }, take: 5 } } });
    if (!lead) throw new NotFoundException('سرنخ یافت نشد');
    const text = [lead.notes, lead.bio, ...lead.activities.map((a) => a.content)].filter(Boolean).join('\n').slice(0, 2000);
    const fallback = () => ({ score: lead.score, intent: 'cold' as const, reason: 'هوش مصنوعی خاموش است؛ امتیاز فعلی حفظ شد' });
    const r = await this.ai.run({ orgId: ctx.orgId, userId: ctx.userId, task: 'score', system: `${SYSTEM_BASE} Score purchase intent 0-100 with intent hot|warm|cold and a one-line reason.`, user: text || 'no data', json: scoreSchema, fallback });
    if (!r.meta.mocked && r.meta.model !== 'off') await this.prisma.lead.update({ where: { id }, data: { score: Math.round(r.value.score) } });
    await this.audit.log(ctx, 'ai.score', 'lead', id, r.meta);
    return { ...r.value, meta: r.meta };
  }

  /** Drafts a Persian reply from the lead history; never sent automatically. */
  @MinRole('AGENT') @Post('leads/:id/draft')
  async draft(@Ctx() ctx: AuthCtx, @Param('id') id: string, @Body() b: unknown) {
    const d = parse(z.object({ channel: z.enum(['instagram', 'whatsapp']).default('instagram'), instruction: z.string().max(300).optional() }), b ?? {});
    const lead = await this.prisma.lead.findFirst({
      where: { id, organizationId: ctx.orgId },
      include: { activities: { orderBy: { createdAt: 'desc' }, take: 10 }, category: true },
    });
    if (!lead) throw new NotFoundException('سرنخ یافت نشد');
    const history = lead.activities.slice().reverse().map((a) => `${a.type}: ${a.content}`).join('\n').slice(0, 2500);
    const system = `You write short, warm, professional Persian sales replies for a mobile-phone wholesaler (channel: ${d.channel}). 2-4 sentences, no emojis overload, no invented prices, end with a clear next step.`;
    const user = `Lead: ${lead.businessName ?? lead.fullName ?? ''}${lead.city ? ` (${lead.city})` : ''}\nNotes: ${lead.notes ?? ''}\nHistory:\n${history}\n${d.instruction ? `Instruction: ${d.instruction}` : ''}`;
    const r = await this.ai.draft({ orgId: ctx.orgId, userId: ctx.userId, task: 'draft', system, user });
    await this.audit.log(ctx, 'ai.draft', 'lead', id, { model: r.meta.model });
    return { text: r.text, meta: r.meta };
  }

  /** Suggests a column→field mapping for an unknown import header row. */
  @MinRole('MANAGER') @Post('imports/mapping')
  async mapping(@Ctx() ctx: AuthCtx, @Body() b: unknown) {
    const d = parse(z.object({ headers: z.array(z.string().max(120)).min(1).max(60), fields: z.array(z.string().max(40)).max(40) }), b);
    const fallback = () => ({ mapping: {} as Record<string, string> });
    const r = await this.ai.run({
      orgId: ctx.orgId, userId: ctx.userId, task: 'mapping',
      system: `${SYSTEM_BASE} Map each CSV header to one of the allowed field names. Use "" when unsure. Shape: {"mapping":{"header":"field"}}.`,
      user: `Headers: ${JSON.stringify(d.headers)}\nAllowed fields: ${JSON.stringify(d.fields)}`,
      json: mapSchema, fallback,
    });
    const allowed = new Set(d.fields);
    const mapping = Object.fromEntries(Object.entries(r.value.mapping).filter(([h, f]) => d.headers.includes(h) && allowed.has(f)));
    return { mapping, meta: r.meta };
  }

  /** Second opinion on a suspected duplicate pair. */
  @MinRole('AGENT') @Post('leads/:id/duplicate-hint')
  async duplicate(@Ctx() ctx: AuthCtx, @Param('id') id: string, @Body() b: unknown) {
    const d = parse(z.object({ otherId: z.string() }), b);
    const [a, c] = await Promise.all([
      this.prisma.lead.findFirst({ where: { id, organizationId: ctx.orgId } }),
      this.prisma.lead.findFirst({ where: { id: d.otherId, organizationId: ctx.orgId } }),
    ]);
    if (!a || !c) throw new NotFoundException('سرنخ یافت نشد');
    const brief = (l: typeof a) => JSON.stringify({ name: l.fullName, business: l.businessName, username: l.instagramUsername, phone: l.phone, city: l.city });
    const r = await this.ai.run({
      orgId: ctx.orgId, userId: ctx.userId, task: 'duplicate',
      system: `${SYSTEM_BASE} Decide if two CRM records are the same real business. Shape: {"same":boolean,"reason":"..."}.`,
      user: `A=${brief(a)}\nB=${brief(c)}`, json: dupSchema,
      fallback: () => ({ same: false, reason: 'هوش مصنوعی خاموش است؛ خودت تصمیم بگیر' }),
    });
    return { ...r.value, meta: r.meta };
  }

  /** Suggests tags for a lead (applied only after the user accepts). */
  @MinRole('AGENT') @Post('leads/:id/tags')
  async tags(@Ctx() ctx: AuthCtx, @Param('id') id: string) {
    const lead = await this.prisma.lead.findFirst({ where: { id, organizationId: ctx.orgId }, include: { category: true } });
    if (!lead) throw new NotFoundException('سرنخ یافت نشد');
    const r = await this.ai.run({
      orgId: ctx.orgId, userId: ctx.userId, task: 'tag',
      system: `${SYSTEM_BASE} Suggest up to 5 short Persian tags describing this lead (type of business, city, buying intent). Shape: {"tags":["..."]}.`,
      user: JSON.stringify({ name: lead.fullName, business: lead.businessName, city: lead.city, category: lead.category?.name, notes: lead.notes }), json: tagSchema,
      fallback: () => ({ tags: [] as string[] }),
    });
    return { tags: r.value.tags.filter((t) => !lead.tags.includes(t)), meta: r.meta };
  }

  /** One-paragraph Persian summary of yesterday. */
  @MinRole('MANAGER') @Get('daily-summary')
  async summary(@Ctx() ctx: AuthCtx) {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [newLeads, won, overdue, hot] = await Promise.all([
      this.prisma.lead.count({ where: { organizationId: ctx.orgId, createdAt: { gte: since } } }),
      this.prisma.lead.count({ where: { organizationId: ctx.orgId, status: 'WON', updatedAt: { gte: since } } }),
      this.prisma.task.count({ where: { organizationId: ctx.orgId, status: 'OPEN', dueAt: { lt: new Date() } } }),
      this.prisma.lead.count({ where: { organizationId: ctx.orgId, score: { gte: 70 }, status: { notIn: ['WON', 'LOST'] } } }),
    ]);
    const facts = `new leads: ${newLeads}, won: ${won}, overdue tasks: ${overdue}, hot open leads: ${hot}`;
    const r = await this.ai.run({
      orgId: ctx.orgId, userId: ctx.userId, task: 'summary',
      system: `${SYSTEM_BASE} Write one short Persian paragraph summarising the day for the sales owner and name the single most important action. Shape: {"summary":"..."}.`,
      user: facts, json: summarySchema,
      fallback: () => ({ summary: `دیروز ${newLeads} سرنخ جدید ثبت شد، ${won} مورد فروش نهایی شد، ${overdue} پیگیری عقب‌افتاده و ${hot} سرنخ داغ باز داری. مهم‌ترین کار: رسیدگی به پیگیری‌های عقب‌افتاده.` }),
    });
    return { ...r.value, facts: { newLeads, won, overdue, hot }, meta: r.meta };
  }
}

@ApiTags('ai')
@SuperAdminOnly()
@Controller('admin/ai')
export class AdminAiController {
  constructor(private prisma: PrismaService) {}

  /** Platform-wide usage for the admin panel: daily series, per-task and per-org breakdown. */
  @Get('usage')
  async usage(@Query('days') daysQ = '14') {
    const days = Math.min(Math.max(Number(daysQ) || 14, 1), 90);
    const since = new Date(Date.now() - days * 864e5);
    const rows = await this.prisma.aiUsage.findMany({ where: { createdAt: { gte: since } }, select: { task: true, costUsd: true, inputTokens: true, outputTokens: true, ok: true, createdAt: true, organizationId: true, model: true } });
    const byDay = new Map<string, { cost: number; calls: number }>();
    const byTask = new Map<string, { cost: number; calls: number }>();
    const byOrg = new Map<string, { cost: number; calls: number }>();
    const byModel = new Map<string, number>();
    for (const r of rows) {
      const day = r.createdAt.toISOString().slice(0, 10);
      const bump = (m: Map<string, { cost: number; calls: number }>, k: string) => { const v = m.get(k) ?? { cost: 0, calls: 0 }; v.cost += r.costUsd; v.calls += 1; m.set(k, v); };
      bump(byDay, day); bump(byTask, r.task); bump(byOrg, r.organizationId);
      byModel.set(r.model, (byModel.get(r.model) ?? 0) + 1);
    }
    const orgs = await this.prisma.organization.findMany({ where: { id: { in: [...byOrg.keys()] } }, select: { id: true, name: true } });
    const names = new Map(orgs.map((o) => [o.id, o.name]));
    return {
      days, totalCostUsd: round(rows.reduce((a, r) => a + r.costUsd, 0)), calls: rows.length,
      failed: rows.filter((r) => !r.ok).length,
      daily: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, costUsd: round(v.cost), calls: v.calls })),
      byTask: [...byTask.entries()].map(([task, v]) => ({ task, costUsd: round(v.cost), calls: v.calls })).sort((a, b) => b.costUsd - a.costUsd),
      byOrg: [...byOrg.entries()].map(([id, v]) => ({ organizationId: id, name: names.get(id) ?? id, costUsd: round(v.cost), calls: v.calls })).sort((a, b) => b.costUsd - a.costUsd).slice(0, 20),
      byModel: [...byModel.entries()].map(([model, calls]) => ({ model, calls })),
    };
  }
}

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const round = (n: number) => Math.round(n * 10000) / 10000;

@Module({ controllers: [AiController, AdminAiController], providers: [AiService], exports: [AiService] })
export class AiModule {}
