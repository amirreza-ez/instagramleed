/**
 * Prospecting agent.
 *
 * A run takes a goal ("mobile shops in Tehran"), collects candidates only from allowed sources, normalises and
 * de-duplicates them against the CRM, scores fit, and writes PENDING suggestions. Nothing is messaged and nothing
 * becomes a lead until a human accepts it. Any outbound HTTP request must pass the host allowlist below.
 */
import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AuditService, AuthCtx, Ctx, decrypt, MinRole, normPhone, normUsername, parse, PrismaService } from '../common/core';
import { AiService } from './ai/router';
import { extractUsernames } from './prospecting';
import { LeadsModule, LeadsService } from './leads';

/** The only hosts the agent may ever call. Anything else is a programming error, not a runtime option. */
export const ALLOWED_HOSTS = new Set(['graph.facebook.com']);

export function assertAllowedUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`invalid URL: ${raw}`); }
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) throw new Error(`host not allowed: ${u.hostname}`);
  return u;
}

const fitSchema = z.object({ score: z.number().min(0).max(100), reason: z.string().max(200) });

@ApiTags('prospecting')
@Controller('prospecting/agent')
export class ProspectAgentController {
  constructor(
    private prisma: PrismaService, private leads: LeadsService, private ai: AiService, private audit: AuditService,
  ) {}

  @Get('runs')
  runs(@Ctx() ctx: AuthCtx) {
    return this.prisma.prospectRun.findMany({ where: { organizationId: ctx.orgId }, orderBy: { createdAt: 'desc' }, take: 30, include: { _count: { select: { suggestions: true } } } });
  }

  @Get('suggestions')
  suggestions(@Ctx() ctx: AuthCtx, @Query('status') status = 'PENDING') {
    return this.prisma.prospectSuggestion.findMany({
      where: { organizationId: ctx.orgId, ...(status !== 'ALL' && { status }) },
      orderBy: [{ score: 'desc' }, { createdAt: 'desc' }], take: 200,
    });
  }

  /**
   * Runs one goal end to end. Bounded (max 60 candidates, 1.2s between Graph calls) so it finishes inside a
   * serverless invocation; the run row records what happened for the panel.
   */
  @MinRole('AGENT') @Post('run')
  async run(@Ctx() ctx: AuthCtx, @Body() b: unknown) {
    const d = parse(z.object({
      goal: z.string().trim().min(3, 'هدف را بنویسید').max(200),
      city: z.string().trim().max(60).optional(),
      usernames: z.array(z.string().max(120)).max(300).optional(),
      text: z.string().max(100_000).optional(),
      limit: z.number().int().min(1).max(60).optional(),
    }), b);

    const run = await this.prisma.prospectRun.create({ data: { organizationId: ctx.orgId, createdById: ctx.userId, goal: d.goal } });
    const stats = { candidates: 0, fromList: 0, fromDiscovery: 0, duplicates: 0, blocked: 0, suggested: 0, errors: 0, sources: [] as string[] };
    const limit = d.limit ?? 40;

    try {
      // --- source 1: lists the owner supplied (pasted text or explicit usernames) ---
      const pasted = [...(d.usernames ?? []), ...(d.text ? extractUsernames(d.text) : [])];
      type Candidate = { username: string; source: 'LIST' | 'BUSINESS_DISCOVERY'; phone?: string | null; businessName?: string | null; website?: string | null; followers?: number | null; bio?: string | null };
      const candidates = new Map<string, Candidate>();
      for (const raw of pasted) {
        const u = normUsername(raw);
        if (u) candidates.set(u, { username: u, source: 'LIST' });
      }
      stats.fromList = candidates.size;
      if (candidates.size) stats.sources.push('LIST');

      // --- source 2: official Meta Business Discovery, only when a Facebook integration exists ---
      const integration = await this.prisma.integration.findFirst({ where: { organizationId: ctx.orgId, provider: 'FACEBOOK', status: 'CONNECTED' }, orderBy: { createdAt: 'desc' } });
      if (integration?.igUserId) {
        stats.sources.push('BUSINESS_DISCOVERY');
        for (const c of [...candidates.values()].slice(0, limit)) {
          try {
            const info = await this.discover(integration, c.username);
            if (info) { Object.assign(c, info); stats.fromDiscovery++; }
          } catch { stats.errors++; }
          await new Promise((r) => setTimeout(r, 1200));
        }
      }

      // --- de-duplicate against the CRM and the opt-out list ---
      const usernames = [...candidates.keys()];
      const existing = usernames.length
        ? await this.prisma.lead.findMany({ where: { organizationId: ctx.orgId, normUsername: { in: usernames } }, select: { normUsername: true } })
        : [];
      const existingSet = new Set(existing.map((e) => e.normUsername));
      const already = await this.prisma.prospectSuggestion.findMany({ where: { organizationId: ctx.orgId, instagramUsername: { in: usernames } }, select: { instagramUsername: true } });
      const alreadySet = new Set(already.map((a) => a.instagramUsername));
      const optOuts = await this.prisma.optOut.findMany({ where: { organizationId: ctx.orgId }, select: { phone: true } });
      const optOutSet = new Set(optOuts.map((o) => o.phone));

      const kept: Candidate[] = [];
      for (const c of candidates.values()) {
        stats.candidates++;
        if (existingSet.has(c.username) || alreadySet.has(c.username)) { stats.duplicates++; continue; }
        if (c.phone && optOutSet.has(normPhone(c.phone) ?? '')) { stats.blocked++; continue; }
        kept.push(c);
      }

      // --- score fit with the AI layer (falls back to a transparent heuristic) ---
      for (const c of kept.slice(0, limit)) {
        const heuristic = () => {
          let s = 40;
          if (c.businessName) s += 10;
          if (c.website) s += 10;
          if ((c.followers ?? 0) > 1000) s += 15;
          if (d.city && c.bio?.includes(d.city)) s += 10;
          return { score: Math.min(95, s), reason: 'ارزیابی خودکار بر اساس کامل بودن پروفایل و اندازهٔ پیج' };
        };
        const r = await this.ai.run({
          orgId: ctx.orgId, userId: ctx.userId, task: 'fit',
          system: 'You score how well an Instagram business account fits a wholesale mobile-phone supplier in Iran. Output {"score":0-100,"reason":"one short Persian sentence"}.',
          user: JSON.stringify({ goal: d.goal, city: d.city, account: c }), json: fitSchema, fallback: heuristic,
        });
        try {
          await this.prisma.prospectSuggestion.create({
            data: {
              organizationId: ctx.orgId, runId: run.id, source: c.source, instagramUsername: c.username,
              businessName: c.businessName ?? null, website: c.website ?? null, city: d.city ?? null,
              score: Math.round(r.value.score), reason: r.value.reason,
            },
          });
          stats.suggested++;
        } catch { stats.duplicates++; }
      }
    } catch (e: any) {
      await this.prisma.prospectRun.update({ where: { id: run.id }, data: { status: 'FAILED', stats: { ...stats, error: e?.message ?? 'unknown' }, finishedAt: new Date() } });
      throw e instanceof BadRequestException ? e : new BadRequestException(`اجرای عامل ناموفق بود: ${e?.message ?? 'خطای نامشخص'}`);
    }

    const finished = await this.prisma.prospectRun.update({ where: { id: run.id }, data: { status: 'DONE', stats, finishedAt: new Date() } });
    await this.audit.log(ctx, 'prospect.agent_run', 'prospect_run', run.id, stats);
    return finished;
  }

  /** Accepting a suggestion is the only way it becomes a lead. */
  @MinRole('AGENT') @Post('suggestions/:id/accept')
  async accept(@Ctx() ctx: AuthCtx, @Param('id') id: string) {
    const s = await this.prisma.prospectSuggestion.findFirst({ where: { id, organizationId: ctx.orgId } });
    if (!s) throw new NotFoundException('پیشنهاد یافت نشد');
    if (s.status !== 'PENDING') throw new BadRequestException('این پیشنهاد قبلاً بررسی شده است');
    if (!s.instagramUsername) throw new BadRequestException('این پیشنهاد آیدی اینستاگرام ندارد');
    const r = await this.leads.upsertLead(ctx.orgId, ctx.userId, {
      instagramUsername: s.instagramUsername, businessName: s.businessName ?? null, website: s.website ?? null, city: s.city ?? null,
      notes: s.reason ? `پیشنهاد عامل پیج‌یابی: ${s.reason}` : null, tags: ['پیج‌یابی'],
    }, { source: 'PROSPECT', strategy: 'skip' });
    const leadId = r.lead?.id;
    if (!leadId) throw new BadRequestException('ساخت سرنخ از این پیشنهاد ممکن نشد');
    await this.prisma.prospectSuggestion.update({ where: { id }, data: { status: 'ACCEPTED', leadId } });
    await this.audit.log(ctx, 'prospect.suggestion_accepted', 'lead', leadId, { suggestionId: id });
    return { leadId, action: r.action };
  }

  @MinRole('AGENT') @Post('suggestions/:id/reject')
  async reject(@Ctx() ctx: AuthCtx, @Param('id') id: string) {
    const r = await this.prisma.prospectSuggestion.updateMany({ where: { id, organizationId: ctx.orgId, status: 'PENDING' }, data: { status: 'REJECTED' } });
    if (!r.count) throw new NotFoundException('پیشنهاد یافت نشد');
    return { ok: true };
  }

  /** Business Discovery lookup through the official Graph API (allowlisted host). */
  private async discover(integration: { accessTokenEnc: string; igUserId: string | null; pages: any }, username: string) {
    const token = decrypt(integration.accessTokenEnc);
    const version = process.env.META_GRAPH_VERSION || 'v24.0';
    const fields = `business_discovery.username(${username}){username,name,biography,website,followers_count}`;
    const url = `https://graph.facebook.com/${version}/${integration.igUserId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`;
    assertAllowedUrl(url);
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`graph ${res.status}`);
    const body = (await res.json()) as any;
    const b = body?.business_discovery;
    if (!b) return null;
    return { businessName: b.name ?? null, website: b.website ?? null, followers: b.followers_count ?? null, bio: b.biography ?? null };
  }
}

@Module({ imports: [LeadsModule], controllers: [ProspectAgentController], providers: [AiService] })
export class ProspectAgentModule {}
