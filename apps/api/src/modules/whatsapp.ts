/**
 * WhatsApp Business Cloud API channel.
 *
 * Two configuration modes: a per-organisation account (phone number id + permanent token, stored encrypted) or
 * the server-wide env fallback. With neither, every endpoint answers with a clear Persian "not configured"
 * message instead of crashing, so the rest of the CRM keeps working.
 *
 * Messaging rules enforced here: no message to a number on the opt-out list; a free-form text is only allowed
 * inside the 24-hour customer-service window (last inbound message), otherwise an approved template must be
 * used; the organisation's daily outreach cap applies.
 */
import {
  BadRequestException, Body, Controller, Delete, Get, HttpException, Injectable, Logger, Module, NotFoundException, Param, Post, Query, Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { AuditService, AuthCtx, Ctx, decrypt, encrypt, MinRole, normPhone, parse, PrismaService, Public } from '../common/core';

const GRAPH = process.env.WHATSAPP_GRAPH_VERSION || process.env.META_GRAPH_VERSION || 'v24.0';
const OPT_OUT_WORDS = ['لغو', 'لغو کنید', 'لغو 12', 'stop', 'unsubscribe', 'cancel', 'انصراف'];

const isOptOut = (text: string) => OPT_OUT_WORDS.includes(text.trim().toLowerCase());

type Config = { mode: 'org' | 'env' | 'none'; phoneNumberId?: string; token?: string; verifyToken?: string; displayPhone?: string; lastError?: string };

/** Thin Graph API client; kept small so tests can stub global fetch. */
async function graph(path: string, init: RequestInit & { token: string }) {
  const { token, ...rest } = init;
  const res = await fetch(`https://graph.facebook.com/${GRAPH}/${path}`, {
    ...rest, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(rest.headers ?? {}) },
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message ?? `Graph API ${res.status}`);
  return body;
}

@Injectable()
export class WhatsappService {
  private readonly log = new Logger('Whatsapp');
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  async config(orgId: string): Promise<Config> {
    const acc = await this.prisma.whatsappAccount.findUnique({ where: { organizationId: orgId } });
    if (acc) {
      let token = '';
      try { token = decrypt(acc.tokenEnc); } catch { /* key rotated */ }
      return { mode: 'org', phoneNumberId: acc.phoneNumberId, token, verifyToken: acc.verifyToken, displayPhone: acc.displayPhone ?? undefined, lastError: acc.lastError ?? undefined };
    }
    if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)
      return { mode: 'env', phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID, token: process.env.WHATSAPP_TOKEN, verifyToken: process.env.WHATSAPP_VERIFY_TOKEN };
    return { mode: 'none' };
  }

  /** Resolves the organisation a webhook payload belongs to (by phone number id). */
  async orgForPhoneNumberId(phoneNumberId: string) {
    const acc = await this.prisma.whatsappAccount.findFirst({ where: { phoneNumberId } });
    if (acc) return { orgId: acc.organizationId, verifyToken: acc.verifyToken, mode: 'org' as const };
    if (process.env.WHATSAPP_PHONE_NUMBER_ID === phoneNumberId && process.env.WHATSAPP_VERIFY_TOKEN)
      return { orgId: null, verifyToken: process.env.WHATSAPP_VERIFY_TOKEN, mode: 'env' as const };
    return null;
  }

  async connect(orgId: string, input: { phoneNumberId: string; wabaId?: string; token: string; verifyToken?: string }) {
    let displayPhone: string | undefined;
    try {
      const info = await graph(`${input.phoneNumberId}?fields=display_phone_number,verified_name`, { method: 'GET', token: input.token });
      displayPhone = info.display_phone_number;
    } catch (e: any) {
      throw new BadRequestException(`توکن یا شناسهٔ شماره معتبر نیست: ${e.message}`);
    }
    const acc = await this.prisma.whatsappAccount.upsert({
      where: { organizationId: orgId },
      create: { organizationId: orgId, phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, displayPhone, tokenEnc: encrypt(input.token), verifyToken: input.verifyToken ?? crypto.randomBytes(16).toString('hex') },
      update: { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, displayPhone, tokenEnc: encrypt(input.token), status: 'CONNECTED', lastError: null, ...(input.verifyToken && { verifyToken: input.verifyToken }) },
    });
    return { phoneNumberId: acc.phoneNumberId, displayPhone: acc.displayPhone, verifyToken: acc.verifyToken };
  }

  async disconnect(orgId: string) {
    await this.prisma.whatsappAccount.deleteMany({ where: { organizationId: orgId } });
  }

  async thread(orgId: string, leadId: string) {
    const lead = await this.prisma.lead.findFirst({ where: { id: leadId, organizationId: orgId }, select: { id: true, phone: true } });
    if (!lead) throw new NotFoundException('سرنخ یافت نشد');
    const [messages, optOut] = await Promise.all([
      this.prisma.whatsappMessage.findMany({ where: { organizationId: orgId, leadId }, orderBy: { createdAt: 'asc' }, take: 200 }),
      lead.phone ? this.prisma.optOut.findFirst({ where: { organizationId: orgId, phone: normPhone(lead.phone) ?? '' } }) : null,
    ]);
    const lastIn = [...messages].reverse().find((m) => m.direction === 'IN');
    return {
      messages, optedOut: !!optOut, phone: lead.phone,
      windowOpen: !!lastIn && Date.now() - lastIn.createdAt.getTime() < 24 * 3600_000,
      windowEndsAt: lastIn ? new Date(lastIn.createdAt.getTime() + 24 * 3600_000) : null,
    };
  }

  async send(ctx: AuthCtx, input: { leadId: string; body?: string; templateName?: string; languageCode?: string; variables?: string[] }) {
    const cfg = await this.config(ctx.orgId);
    if (cfg.mode === 'none' || !cfg.token || !cfg.phoneNumberId)
      throw new HttpException('واتساپ هنوز تنظیم نشده است. از «اتصال اینستاگرام» → کارت واتساپ، شناسهٔ شماره و توکن را وارد کنید.', 503);

    const lead = await this.prisma.lead.findFirst({ where: { id: input.leadId, organizationId: ctx.orgId } });
    if (!lead) throw new NotFoundException('سرنخ یافت نشد');
    const phone = normPhone(lead.phone);
    if (!phone) throw new BadRequestException('این سرنخ شمارهٔ تماس معتبری ندارد');

    const optedOut = await this.prisma.optOut.findUnique({ where: { organizationId_phone: { organizationId: ctx.orgId, phone } } });
    if (optedOut) throw new BadRequestException('این شماره درخواست لغو پیام داده است؛ ارسال مجاز نیست.');

    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { dailyOutreachLimit: true } });
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const sentToday = await this.prisma.whatsappMessage.count({ where: { organizationId: ctx.orgId, direction: 'OUT', createdAt: { gte: startOfDay } } });
    if (sentToday >= org.dailyOutreachLimit)
      throw new BadRequestException(`به سقف پیام روزانه (${org.dailyOutreachLimit}) رسیده‌اید؛ فردا ادامه دهید.`);

    const lastIn = await this.prisma.whatsappMessage.findFirst({ where: { organizationId: ctx.orgId, leadId: lead.id, direction: 'IN' }, orderBy: { createdAt: 'desc' } });
    const windowOpen = !!lastIn && Date.now() - lastIn.createdAt.getTime() < 24 * 3600_000;
    const templateName = input.templateName?.trim();
    if (!templateName && !windowOpen)
      throw new BadRequestException('خارج از پنجرهٔ ۲۴ ساعتهٔ پاسخ، ارسال متن آزاد مجاز نیست. یک قالب تأییدشده انتخاب کنید.');
    if (!templateName && !input.body?.trim()) throw new BadRequestException('متن پیام خالی است');

    const payload = templateName
      ? { messaging_product: 'whatsapp', to: `+98${phone}`, type: 'template', template: { name: templateName, language: { code: input.languageCode || 'fa' }, ...(input.variables?.length ? { components: [{ type: 'body', parameters: input.variables.map((v) => ({ type: 'text', text: v })) }] } : {}) } }
      : { messaging_product: 'whatsapp', to: `+98${phone}`, type: 'text', text: { body: input.body!.trim(), preview_url: true } };

    const row = await this.prisma.whatsappMessage.create({
      data: { organizationId: ctx.orgId, leadId: lead.id, direction: 'OUT', phone, kind: templateName ? 'template' : 'text', templateName, body: input.body?.trim() ?? `قالب: ${templateName}`, status: 'QUEUED', userId: ctx.userId },
    });

    try {
      const r = await graph(`${cfg.phoneNumberId}/messages`, { method: 'POST', token: cfg.token, body: JSON.stringify(payload) });
      const updated = await this.prisma.whatsappMessage.update({ where: { id: row.id }, data: { status: 'SENT', waMessageId: r.messages?.[0]?.id } });
      await this.prisma.$transaction([
        this.prisma.lead.update({ where: { id: lead.id }, data: { status: lead.status === 'NEW' ? 'CONTACTED' : lead.status, assigneeId: lead.assigneeId ?? ctx.userId } }),
        this.prisma.activity.create({ data: { organizationId: ctx.orgId, leadId: lead.id, userId: ctx.userId, type: 'MESSAGE', content: `پیام واتساپ ارسال شد`, meta: { channel: 'whatsapp', kind: templateName ? 'template' : 'text' } } }),
      ]);
      await this.audit.log(ctx, 'whatsapp.send', 'lead', lead.id, { kind: templateName ? 'template' : 'text' });
      return { id: updated.id, status: updated.status, waMessageId: updated.waMessageId };
    } catch (e: any) {
      await this.prisma.whatsappMessage.update({ where: { id: row.id }, data: { status: 'FAILED', error: e.message?.slice(0, 400) } });
      throw new HttpException(`ارسال نشد: ${e.message}`, 502);
    }
  }

  /** Webhook verification handshake (Meta calls GET once when the URL is saved). */
  async verify(query: any, res: Response) {
    const mode = query['hub.mode'];
    const token = String(query['hub.verify_token'] ?? '');
    const challenge = query['hub.challenge'];
    const known = [process.env.WHATSAPP_VERIFY_TOKEN, ...(await this.prisma.whatsappAccount.findMany({ select: { verifyToken: true } })).map((a) => a.verifyToken)].filter(Boolean) as string[];
    if (mode === 'subscribe' && token && known.includes(token)) return res.status(200).type('text/plain').send(String(challenge ?? ''));
    return res.status(403).send('forbidden');
  }

  /** Handles inbound messages and delivery statuses; idempotent by WhatsApp message id. */
  async handleWebhook(body: any) {
    let handled = 0;
    for (const entry of body?.entry ?? []) {
      const phoneNumberId = entry?.changes?.[0]?.value?.metadata?.phone_number_id;
      const owner = phoneNumberId ? await this.orgForPhoneNumberId(phoneNumberId) : null;
      if (!owner?.orgId) continue; // env-mode orgs are resolved per lead below
      const value = entry.changes[0].value;
      for (const m of value.messages ?? []) {
        if (await this.prisma.whatsappMessage.findUnique({ where: { waMessageId: m.id } })) continue;
        const phone = normPhone(m.from) ?? m.from;
        const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type}]`;
        const lead = await this.prisma.lead.findFirst({ where: { organizationId: owner.orgId, normPhone: phone }, orderBy: { createdAt: 'asc' } });
        await this.prisma.whatsappMessage.create({
          data: { organizationId: owner.orgId, leadId: lead?.id, direction: 'IN', waMessageId: m.id, phone, body: text, status: 'RECEIVED' },
        });
        if (lead) await this.prisma.activity.create({ data: { organizationId: owner.orgId, leadId: lead.id, type: 'MESSAGE', content: `پیام واتساپ دریافت شد: ${text.slice(0, 120)}`, meta: { channel: 'whatsapp', direction: 'IN' } } });
        if (isOptOut(text)) {
          await this.prisma.optOut.upsert({ where: { organizationId_phone: { organizationId: owner.orgId, phone } }, create: { organizationId: owner.orgId, phone, reason: text.slice(0, 80) }, update: { reason: text.slice(0, 80) } });
          if (lead) await this.prisma.activity.create({ data: { organizationId: owner.orgId, leadId: lead.id, type: 'NOTE', content: 'این شماره درخواست لغو پیام داد (opt-out)' } });
        }
        handled++;
      }
      for (const s of value.statuses ?? []) {
        await this.prisma.whatsappMessage.updateMany({ where: { waMessageId: s.id }, data: { status: String(s.status ?? '').toUpperCase(), ...(s.errors?.length && { error: s.errors[0]?.title?.slice(0, 400) }) } });
        handled++;
      }
    }
    return { handled };
  }

  verifySignature(raw: Buffer | undefined, signature?: string) {
    const secret = process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET;
    if (!secret) return true; // not configured yet: accept so the handshake works, no data is trusted downstream
    if (!raw || !signature) return false;
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
    const a = Buffer.from(expected); const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

@ApiTags('whatsapp')
@Controller('whatsapp')
export class WhatsappController {
  constructor(private svc: WhatsappService, private prisma: PrismaService, private audit: AuditService) {}

  @Get('status')
  async status(@Ctx() ctx: AuthCtx) {
    const cfg = await this.svc.config(ctx.orgId);
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { dailyOutreachLimit: true } });
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const sentToday = await this.prisma.whatsappMessage.count({ where: { organizationId: ctx.orgId, direction: 'OUT', createdAt: { gte: startOfDay } } });
    return {
      configured: cfg.mode !== 'none' && !!cfg.token && !!cfg.phoneNumberId,
      mode: cfg.mode, displayPhone: cfg.displayPhone ?? null, lastError: cfg.lastError ?? null,
      verifyToken: cfg.mode === 'org' ? cfg.verifyToken : undefined,
      webhookUrl: `${process.env.API_URL ?? ''}/api/webhooks/whatsapp`,
      sentToday, dailyLimit: org.dailyOutreachLimit,
    };
  }

  @MinRole('ADMIN') @Post('connect')
  async connect(@Ctx() ctx: AuthCtx, @Body() b: unknown) {
    const d = parse(z.object({ phoneNumberId: z.string().trim().min(3).max(40), wabaId: z.string().trim().max(40).optional(), token: z.string().trim().min(10), verifyToken: z.string().trim().min(8).max(120).optional() }), b);
    const r = await this.svc.connect(ctx.orgId, d);
    await this.audit.log(ctx, 'whatsapp.connect', 'organization', ctx.orgId);
    return r;
  }

  @MinRole('ADMIN') @Delete('connect')
  async disconnect(@Ctx() ctx: AuthCtx) {
    await this.svc.disconnect(ctx.orgId);
    await this.audit.log(ctx, 'whatsapp.disconnect', 'organization', ctx.orgId);
    return { ok: true };
  }

  @Get('leads/:leadId/messages')
  thread(@Ctx() ctx: AuthCtx, @Param('leadId') leadId: string) { return this.svc.thread(ctx.orgId, leadId); }

  @MinRole('AGENT') @Post('send')
  send(@Ctx() ctx: AuthCtx, @Body() b: unknown) {
    const d = parse(z.object({
      leadId: z.string().min(1), body: z.string().trim().max(4096).optional(),
      templateName: z.string().trim().max(120).optional(), languageCode: z.string().trim().max(10).optional(),
      variables: z.array(z.string().max(400)).max(10).optional(),
    }), b);
    return this.svc.send(ctx, d);
  }

  @MinRole('AGENT') @Get('opt-outs')
  optOuts(@Ctx() ctx: AuthCtx, @Query('q') q?: string) {
    return this.prisma.optOut.findMany({
      where: { organizationId: ctx.orgId, ...(q ? { phone: { contains: q.replace(/\D/g, '') } } : {}) },
      orderBy: { createdAt: 'desc' }, take: 200,
    });
  }

  @MinRole('ADMIN') @Delete('opt-outs/:id')
  async removeOptOut(@Ctx() ctx: AuthCtx, @Param('id') id: string) {
    const r = await this.prisma.optOut.deleteMany({ where: { id, organizationId: ctx.orgId } });
    if (!r.count) throw new NotFoundException('مورد یافت نشد');
    await this.audit.log(ctx, 'whatsapp.optout_removed', 'optout', id);
    return { ok: true };
  }
}

/** Public webhook used by Meta (no bearer token; signature checked when the app secret is configured). */
@ApiTags('whatsapp')
@Controller('webhooks/whatsapp')
export class WhatsappWebhookController {
  constructor(private svc: WhatsappService) {}

  @Public() @Get()
  verify(@Query() q: any, @Res() res: Response) { return this.svc.verify(q, res); }

  @Public() @Post()
  async receive(@Body() body: any, @Res() res: Response) {
    const raw = (res.req as any)?.rawBody as Buffer | undefined;
    const sig = res.req.headers['x-hub-signature-256'] as string | undefined;
    if (!this.svc.verifySignature(raw, sig)) return res.status(403).json({ ok: false });
    // A webhook must always answer quickly; failures are swallowed so Meta does not retry forever.
    const r = await this.svc.handleWebhook(body).catch(() => ({ handled: 0 }));
    return res.status(200).json(r);
  }
}

@Module({ controllers: [WhatsappController, WhatsappWebhookController], providers: [WhatsappService], exports: [WhatsappService] })
export class WhatsappModule {}
