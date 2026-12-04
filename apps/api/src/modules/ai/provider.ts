/**
 * AI provider abstraction.
 *
 * The gateway is OpenAI-compatible (chat completions), so one client covers Noqte and any compatible endpoint.
 * With AI_ENABLED=false, or without a key, the mock provider answers deterministically so the whole app keeps
 * working and tests never touch the network.
 */
import { Logger } from '@nestjs/common';

export type Tier = 'tiny' | 'small' | 'large';
export type TaskKind = 'score' | 'draft' | 'mapping' | 'duplicate' | 'tag' | 'summary' | 'fit';

export interface AiResult {
  text: string;
  model: string;
  tier: Tier;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  cached?: boolean;
  mocked?: boolean;
}

export interface CompleteInput {
  system: string;
  user: string;
  tier: Tier;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

export interface AiProvider {
  readonly name: string;
  available(): boolean;
  complete(input: CompleteInput): Promise<AiResult>;
}

const log = new Logger('AI');

/** Rough token estimate: Persian text is ~2.2 chars/token, English ~4. Conservative on purpose. */
export const estimateTokens = (s: string) => Math.ceil(s.length / 3);

export const MODEL_FOR: Record<Tier, string> = {
  tiny: process.env.NOQTE_MODEL_TINY || 'code/claude-haiku-5-5',
  small: process.env.NOQTE_MODEL_SMALL || 'code/claude-haiku-5-5',
  large: process.env.NOQTE_MODEL_LARGE || 'code/claude-opus-5-5',
};

/** USD per 1M tokens; conservative placeholders, overridable by env, used only for the usage panel. */
export const PRICE: Record<Tier, { input: number; output: number }> = {
  tiny: { input: Number(process.env.AI_PRICE_TINY_IN ?? 0.25), output: Number(process.env.AI_PRICE_TINY_OUT ?? 1.25) },
  small: { input: Number(process.env.AI_PRICE_SMALL_IN ?? 0.8), output: Number(process.env.AI_PRICE_SMALL_OUT ?? 4) },
  large: { input: Number(process.env.AI_PRICE_LARGE_IN ?? 3), output: Number(process.env.AI_PRICE_LARGE_OUT ?? 15) },
};

export const costUsd = (tier: Tier, inputTokens: number, outputTokens: number) =>
  (inputTokens / 1e6) * PRICE[tier].input + (outputTokens / 1e6) * PRICE[tier].output;

export class NoqteProvider implements AiProvider {
  readonly name = 'noqte';
  private base = (process.env.NOQTE_BASE_URL || 'https://api.noqte.ai').replace(/\/+$/, '');
  private key = process.env.NOQTE_API_KEY || '';

  available() { return !!this.key && process.env.AI_ENABLED !== 'false'; }

  async complete(input: CompleteInput): Promise<AiResult> {
    const started = Date.now();
    const model = MODEL_FOR[input.tier];
    const body = {
      model,
      messages: [{ role: 'system', content: input.system }, { role: 'user', content: input.user }],
      max_tokens: input.maxTokens ?? (input.tier === 'large' ? 1200 : 400),
      temperature: input.temperature ?? 0.2,
      ...(input.json && { response_format: { type: 'json_object' } }),
    };
    const res = await fetch(`${this.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? `AI gateway ${res.status}`);
    const text = data?.choices?.[0]?.message?.content ?? '';
    return {
      text: typeof text === 'string' ? text : JSON.stringify(text),
      model, tier: input.tier,
      inputTokens: data?.usage?.prompt_tokens ?? estimateTokens(input.system + input.user),
      outputTokens: data?.usage?.completion_tokens ?? estimateTokens(String(text)),
      latencyMs: Date.now() - started,
    };
  }
}

/**
 * Deterministic stand-in. Output shape matches the real prompts so the UI and tests exercise the same code path;
 * content is intentionally conservative (never invents facts).
 */
export class MockProvider implements AiProvider {
  readonly name = 'mock';
  available() { return true; }

  async complete(input: CompleteInput): Promise<AiResult> {
    const started = Date.now();
    const user = input.user;
    let text = '{}';
    if (input.json) {
      if (/score|intent/i.test(input.system)) {
        const hot = /(قیمت|موجود|سفارش|خرید|عمده|price|order|buy)/i.test(user);
        text = JSON.stringify({ score: hot ? 80 : 40, intent: hot ? 'hot' : 'cold', reason: hot ? 'به قیمت و موجودی اشاره کرده است' : 'اشاره‌ای به خرید ندارد' });
      } else if (/mapping|column/i.test(input.system)) text = JSON.stringify({ mapping: {} });
      else if (/duplicate/i.test(input.system)) text = JSON.stringify({ same: false, reason: 'بدون شاهد کافی' });
      else if (/tag|category/i.test(input.system)) text = JSON.stringify({ tags: [] });
      else if (/fit/i.test(input.system)) text = JSON.stringify({ score: 50, reason: 'اطلاعات کافی برای ارزیابی نیست' });
      else text = JSON.stringify({ summary: 'خلاصهٔ نمونه (حالت آزمایشی)' });
    } else if (/draft|reply|پاسخ/i.test(input.system)) {
      text = 'سلام، وقت بخیر 🌹\nممنون از پیام شما. لیست قیمت و شرایط همکاری را برایتان می‌فرستم؛ اگر سؤالی بود در خدمتم.\n(پیش‌نویس آزمایشی — بازبینی و ویرایش کنید)';
    } else {
      text = 'خروجی آزمایشی';
    }
    return { text, model: 'mock', tier: input.tier, inputTokens: estimateTokens(input.system + user), outputTokens: estimateTokens(text), latencyMs: Date.now() - started, mocked: true };
  }
}

export function pickProvider(): AiProvider {
  const p = new NoqteProvider();
  if (p.available()) return p;
  if (process.env.NOQTE_API_KEY && process.env.AI_ENABLED === 'false') log.log('AI_ENABLED=false → mock provider');
  return new MockProvider();
}
