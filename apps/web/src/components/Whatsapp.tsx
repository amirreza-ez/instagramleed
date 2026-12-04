import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, MessageCircle, RefreshCw, Send, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, Confirm, Empty, Field, Input, Loading, PageHeader } from '../components/ui';
import { HelpHint } from '../components/HelpHint';
import { api, del, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { faDateTime, faNum } from '../lib/fa';

type Status = {
  configured: boolean; mode: 'org' | 'env' | 'none'; displayPhone: string | null; lastError: string | null;
  verifyToken?: string; webhookUrl: string; sentToday: number; dailyLimit: number;
};

function useWaStatus() {
  return useQuery({ queryKey: ['wa-status'], queryFn: () => api<Status>('/whatsapp/status') });
}

/** Connection card: shows the real state and the two ways to configure the channel. */
export function WhatsappCard() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useWaStatus();
  const [f, setF] = useState({ phoneNumberId: '', wabaId: '', token: '', verifyToken: '' });
  const [confirmDisc, setConfirmDisc] = useState(false);
  const inv = () => qc.invalidateQueries({ queryKey: ['wa-status'] });

  const connect = useMutation({
    mutationFn: () => post('/whatsapp/connect', { ...f, ...(f.wabaId ? {} : { wabaId: undefined }), ...(f.verifyToken ? {} : { verifyToken: undefined }) }),
    onSuccess: () => { toast.success('واتساپ متصل شد'); setF({ phoneNumberId: '', wabaId: '', token: '', verifyToken: '' }); inv(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const disconnect = useMutation({ mutationFn: () => del('/whatsapp/connect'), onSuccess: () => { toast.success('اتصال واتساپ قطع شد'); setConfirmDisc(false); inv(); }, onError: (e: Error) => toast.error(e.message) });

  if (isLoading) return <Card className="p-5"><Loading /></Card>;
  const s = data!;

  return (
    <Card id="whatsapp" className="scroll-mt-24 overflow-hidden">
      <div className="flex items-center gap-3 bg-gradient-to-l from-emerald-600 to-emerald-500 px-5 py-4 text-white">
        <MessageCircle className="size-6" />
        <div className="flex-1">
          <p className="font-bold">واتساپ Business (Cloud API)</p>
          <p className="text-xs text-emerald-50">کانال اصلی ارتباط با سرنخ؛ پیام قالب برای اولین تماس، متن آزاد داخل پنجرهٔ ۲۴ ساعته</p>
        </div>
        <Badge tone={s.configured ? 'bg-white/20 text-white ring-white/30' : 'bg-white/15 text-white ring-white/25'}>
          {s.configured ? (s.mode === 'env' ? 'فعال (سرور)' : 'فعال') : 'نیاز به تنظیم'}
        </Badge>
      </div>

      <div className="space-y-4 p-5">
        {s.configured ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-navy-600">
            <span className="flex items-center gap-1.5"><CheckCircle2 className="size-4 text-emerald-500" />{s.displayPhone ? <span className="ltr">{s.displayPhone}</span> : 'شمارهٔ متصل'}</span>
            <span className="text-navy-300">|</span>
            <span>امروز: {faNum(s.sentToday)} از {faNum(s.dailyLimit)} پیام</span>
            {s.lastError && <span className="flex items-center gap-1 text-rose-600"><AlertTriangle className="size-4" />{s.lastError}</span>}
            {can('ADMIN') && s.mode === 'org' && <Button size="sm" variant="ghost" className="mr-auto text-rose-600" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmDisc(true)}>قطع اتصال</Button>}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-6 text-amber-800">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              واتساپ تنظیم نشده است. تا وقتی <span className="ltr">Phone Number ID</span> و توکن دائمی را وارد نکنی، دکمهٔ ارسال در صفحهٔ سرنخ خاموش می‌ماند و بقیهٔ برنامه عادی کار می‌کند.
            </p>
            {can('ADMIN') ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Phone Number ID" hint="از Meta for Developers → WhatsApp → API Setup"><Input className="ltr" value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} /></Field>
                <Field label="WABA ID (اختیاری)"><Input className="ltr" value={f.wabaId} onChange={(e) => setF({ ...f, wabaId: e.target.value })} /></Field>
                <Field label="توکن دائمی (System User Token)" className="sm:col-span-2"><Input className="ltr" type="password" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></Field>
                <Field label="Verify Token (اختیاری)" hint="اگر خالی بماند خودکار ساخته می‌شود"><Input className="ltr" value={f.verifyToken} onChange={(e) => setF({ ...f, verifyToken: e.target.value })} /></Field>
                <div className="flex items-end"><Button loading={connect.isPending} disabled={!f.phoneNumberId || f.token.length < 10} onClick={() => connect.mutate()}>اتصال واتساپ</Button></div>
              </div>
            ) : <p className="text-sm text-navy-500">فقط مدیر سازمان می‌تواند واتساپ را متصل کند.</p>}
          </div>
        )}

        <div className="rounded-xl bg-navy-50 p-3 text-xs leading-6 text-navy-600">
          <p className="font-semibold text-navy-700">آدرس وبهوک برای Meta</p>
          <code className="ltr mt-1 block break-all rounded bg-white px-2 py-1">{s.webhookUrl || `${location.origin}/api/webhooks/whatsapp`}</code>
          {s.verifyToken && <p className="mt-1">Verify Token این سازمان: <code className="ltr rounded bg-white px-1">{s.verifyToken}</code></p>}
        </div>
      </div>

      <Confirm open={confirmDisc} onClose={() => setConfirmDisc(false)} onConfirm={() => disconnect.mutate()} loading={disconnect.isPending} title="قطع اتصال واتساپ؟" text="پیام‌ها و تاریخچه باقی می‌مانند ولی ارسال جدید ممکن نیست تا دوباره متصل کنی." danger />
    </Card>
  );
}

/** Opt-out list, shared by the integrations page. */
export function WhatsappOptOuts() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['wa-optouts'], queryFn: () => api<any[]>('/whatsapp/opt-outs') });
  const remove = useMutation({ mutationFn: (id: string) => del(`/whatsapp/opt-outs/${id}`), onSuccess: () => { toast.success('از لیست لغو حذف شد'); qc.invalidateQueries({ queryKey: ['wa-optouts'] }); }, onError: (e: Error) => toast.error(e.message) });
  return (
    <Card>
      <CardHeader title="لیست لغو پیام (opt-out)" subtitle="شماره‌هایی که «لغو» زده‌اند تا اطمینان ندهی پیامی نمی‌گیرند" icon={<XCircle className="size-4" />} />
      {!data?.length ? <Empty title="کسی درخواست لغو نداده" text="وقتی سرنخی «لغو» بفرستد، خودکار اینجا اضافه می‌شود." /> : (
        <ul className="divide-y divide-navy-50">
          {data.map((o) => (
            <li key={o.id} className="flex items-center gap-3 px-5 py-3 text-sm">
              <span className="ltr font-medium text-navy-800">+98 {o.phone}</span>
              <span className="text-xs text-navy-400">{faDateTime(o.createdAt)}</span>
              {can('ADMIN') && <Button size="sm" variant="ghost" className="mr-auto text-rose-600" onClick={() => remove.mutate(o.id)}>حذف</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Chat box on the lead page: history plus a send form that respects the 24h window. */
export function WhatsappThread({ leadId, phone }: { leadId: string; phone?: string | null }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data: status } = useWaStatus();
  const { data, isLoading, refetch } = useQuery({ queryKey: ['wa-thread', leadId], queryFn: () => api<any>(`/whatsapp/leads/${leadId}/messages`) });
  const [text, setText] = useState('');
  const [template, setTemplate] = useState('');
  const send = useMutation({
    mutationFn: () => post('/whatsapp/send', template ? { leadId, templateName: template, languageCode: 'fa' } : { leadId, body: text }),
    onSuccess: () => { setText(''); toast.success('پیام واتساپ ارسال شد'); refetch(); qc.invalidateQueries({ queryKey: ['lead', leadId] }); qc.invalidateQueries({ queryKey: ['wa-status'] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => { const t = setInterval(() => refetch(), 30_000); return () => clearInterval(t); }, [refetch]);

  const configured = !!status?.configured;
  const canFreeText = !!data?.windowOpen;

  return (
    <Card>
      <CardHeader title="واتساپ" subtitle={configured ? (data?.windowOpen ? 'پنجرهٔ ۲۴ ساعته باز است؛ متن آزاد مجاز' : 'بیرون پنجرهٔ ۲۴ ساعته؛ فقط قالب تأییدشده') : 'برای ارسال، ابتدا در «اتصال اینستاگرام» → واتساپ را متصل کن'}
        icon={<MessageCircle className="size-4" />}
        action={<Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={() => refetch()} aria-label="به‌روزرسانی">به‌روزرسانی</Button>} />

      {!configured && <p className="border-b border-navy-100 bg-amber-50 px-5 py-3 text-xs leading-6 text-amber-800">واتساپ تنظیم نشده است. پیام‌های دریافتی (اگر وبهوک وصل شود) و تاریخچه همچنان نمایش داده می‌شوند.</p>}
      {data?.optedOut && <p className="border-b border-navy-100 bg-rose-50 px-5 py-3 text-xs text-rose-700">این شماره درخواست لغو پیام داده است؛ ارسال مجاز نیست.</p>}

      <div className="max-h-80 space-y-2 overflow-y-auto p-5">
        {isLoading ? <Loading /> : !data?.messages?.length ? <p className="py-6 text-center text-sm text-navy-400">هنوز پیامی رد و بدل نشده است.</p> : data.messages.map((m: any) => (
          <div key={m.id} className={m.direction === 'OUT' ? 'mr-auto max-w-[80%] rounded-2xl rounded-tl-sm bg-emerald-50 px-3 py-2 ring-1 ring-emerald-100' : 'ml-auto max-w-[80%] rounded-2xl rounded-tr-sm bg-navy-50 px-3 py-2 ring-1 ring-navy-100'}>
            <p className="whitespace-pre-wrap text-sm leading-6 text-navy-800">{m.body}</p>
            <p className="mt-1 text-[10.5px] text-navy-400">
              {m.direction === 'OUT' ? 'ارسال' : 'دریافت'} · {faDateTime(m.createdAt)} · {m.status}
              {m.kind === 'template' && m.templateName ? ` · قالب ${m.templateName}` : ''}
              {m.error ? ` · ${m.error}` : ''}
            </p>
          </div>
        ))}
      </div>

      {can('AGENT') && configured && !data?.optedOut && (
        <div className="space-y-2 border-t border-navy-100 p-4">
          {canFreeText ? (
            <div className="flex items-end gap-2">
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={phone ? 'متن پیام…' : 'این سرنخ شماره ندارد'} aria-label="متن پیام واتساپ"
                className="flex-1 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-navy-200 outline-none focus:ring-2 focus:ring-brand-500" />
              <Button loading={send.isPending} disabled={!text.trim()} icon={<Send className="size-4" />} onClick={() => send.mutate()}>ارسال</Button>
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Field label="نام قالب تأییدشده"><Input className="ltr" value={template} onChange={(e) => setTemplate(e.target.value)} placeholder="hello_world" /></Field>
              </div>
              <Button loading={send.isPending} disabled={!template.trim()} icon={<Send className="size-4" />} onClick={() => send.mutate()}>ارسال قالب</Button>
            </div>
          )}
          <p className="text-[11px] text-navy-400">سقف روزانه: {faNum(status?.sentToday ?? 0)} از {faNum(status?.dailyLimit ?? 0)} · پیام اول باید قالب تأییدشده باشد؛ بعد از پاسخ مشتری، ۲۴ ساعت متن آزاد مجاز است.</p>
        </div>
      )}
    </Card>
  );
}
