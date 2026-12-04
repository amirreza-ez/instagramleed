/**
 * Cost-aware router: decides the tier, caches by prompt hash, enforces the daily budget and records metrics.
 * Every caller gets a usable answer: if the AI is off, over budget or failing, it falls back to a deterministic
 * non-AI path instead of throwing.
 */
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { PrismaService } from '../../common/core';
import { AiProvider, AiResult, CompleteInput, costUsd, estimateTokens, pickProvider, TaskKind, Tier } from './provider';

const TIER_FOR: Record<TaskKind, Tier> = {
  score: 'tiny', mapping: 'small', duplicate: 'small', tag: 'small', summary: 'small', draft: 'small', fit: 'large',
};

/** Persian text often contains phone numbers and emails; mask them before anything leaves the server. */
export function maskPii(text: string) {
  return text
    .replace(/(?:\+?98|0)?9\d{2}[\s-]?\d{3}[\s-]?\d{4}/g, '[شماره]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[ایمیل]')
    .replace(/\b\d{10,}\b/g, '[شناسه]');
}

const budget = () => Number(process.env.AI_DAILY_BUDGET_USD ?? 2);

@Injectable()
export class AiService {
  private readonly log = new Logger('AI');
  private provider: AiProvider = pickProvider();

  constructor(private prisma: PrismaService) {}

  enabled() { return process.env.AI_ENABLED !== 'false' && !!process.env.NOQTE_API_KEY; }
  providerName() { return this.provider.name; }

  async usageToday(orgId?: string) {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const rows = await this.prisma.aiUsage.findMany({ where: { createdAt: { gte: start }, ...(orgId && { organizationId: orgId }) }, select: { costUsd: true } });
    return rows.reduce((a, r) => a + r.costUsd, 0);
  }

  /** Runs a task through cache → budget → provider, with a deterministic fallback. */
  async run<T>(opts: {
    orgId: string; userId?: string; task: TaskKind; system: string; user: string;
    json: z.ZodType<T>; fallback: () => T; cacheTtlMinutes?: number; maxTokens?: number;
  }): Promise<{ value: T; meta: { cached: boolean; mocked: boolean; model: string; costUsd: number; tier: Tier } }> {
    const tier = TIER_FOR[opts.task];
    const safeUser = maskPii(opts.user);
    const hash = createHash('sha256').update(`${opts.task}|${opts.system}|${safeUser}`).digest('hex');

    if (!this.enabled()) return { value: opts.fallback(), meta: { cached: false, mocked: true, model: 'off', costUsd: 0, tier } };

    const ttl = opts.cacheTtlMinutes ?? 24 * 60;
    const hit = await this.prisma.aiCache.findUnique({ where: { hash } });
    if (hit && Date.now() - hit.createdAt.getTime() < ttl * 60_000) {
      const parsed = opts.json.safeParse(JSON.parse(hit.response));
      if (parsed.success) return { value: parsed.data, meta: { cached: true, mocked: false, model: 'cache', costUsd: 0, tier } };
    }

    const [orgSpend, totalSpend] = await Promise.all([this.usageToday(opts.orgId), this.usageToday()]);
    if (totalSpend >= budget() || orgSpend >= budget()) {
      this.log.warn(`AI daily budget reached (total ${totalSpend.toFixed(3)}, org ${orgSpend.toFixed(3)})`);
      return { value: opts.fallback(), meta: { cached: false, mocked: false, model: 'budget', costUsd: 0, tier } };
    }

    const input: CompleteInput = { system: opts.system, user: safeUser, tier, json: true, maxTokens: opts.maxTokens };
    let lastError = '';
    for (const attempt of [tier, tier === 'large' ? 'small' : 'tiny'] as Tier[]) {
      for (let i = 0; i < 2; i++) {
        try {
          const r: AiResult = await this.provider.complete({ ...input, tier: attempt });
          const parsed = opts.json.safeParse(JSON.parse(extractJson(r.text)));
          if (!parsed.success) throw new Error(`schema mismatch: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
          const cost = costUsd(r.tier, r.inputTokens, r.outputTokens);
          await this.prisma.$transaction([
            this.prisma.aiCache.upsert({ where: { hash }, create: { hash, task: opts.task, response: JSON.stringify(parsed.data) }, update: { response: JSON.stringify(parsed.data), createdAt: new Date() } }),
            this.prisma.aiUsage.create({ data: { organizationId: opts.orgId, userId: opts.userId, task: opts.task, model: r.model, tier: r.tier, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: cost, latencyMs: r.latencyMs, ok: true } }),
          ]);
          return { value: parsed.data, meta: { cached: false, mocked: !!r.mocked, model: r.model, costUsd: cost, tier: r.tier } };
        } catch (e: any) {
          lastError = e?.message ?? String(e);
          if (i === 0) await new Promise((r) => setTimeout(r, 400));
        }
      }
    }
    await this.prisma.aiUsage.create({ data: { organizationId: opts.orgId, userId: opts.userId, task: opts.task, model: 'error', tier, inputTokens: estimateTokens(input.system + input.user), outputTokens: 0, costUsd: 0, latencyMs: 0, ok: false, error: lastError.slice(0, 300) } }).catch(() => undefined);
    return { value: opts.fallback(), meta: { cached: false, mocked: false, model: 'fallback', costUsd: 0, tier } };
  }

  /** Free-text generation (reply drafts). Same budget/cache rules, no schema. */
  async draft(opts: { orgId: string; userId?: string; task: TaskKind; system: string; user: string; maxTokens?: number }): Promise<{ text: string; meta: { cached: boolean; mocked: boolean; model: string } }> {
    if (!this.enabled()) return { text: '', meta: { cached: false, mocked: true, model: 'off' } };
    const spend = await this.usageToday();
    if (spend >= budget()) return { text: '', meta: { cached: false, mocked: false, model: 'budget' } };
    try {
      const r = await this.provider.complete({ system: opts.system, user: maskPii(opts.user), tier: 'small', maxTokens: opts.maxTokens ?? 500 });
      await this.prisma.aiUsage.create({ data: { organizationId: opts.orgId, userId: opts.userId, task: opts.task, model: r.model, tier: r.tier, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: costUsd(r.tier, r.inputTokens, r.outputTokens), latencyMs: r.latencyMs, ok: true } }).catch(() => undefined);
      return { text: r.text.trim(), meta: { cached: false, mocked: !!r.mocked, model: r.model } };
    } catch (e: any) {
      this.log.warn(`draft failed: ${e?.message}`);
      return { text: '', meta: { cached: false, mocked: false, model: 'fallback' } };
    }
  }
}

/** Models sometimes wrap JSON in prose or fences; pull out the first object. */
export function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  return start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
}
