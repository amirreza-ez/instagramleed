import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Loading, Textarea } from '../components/ui';
import { api, post } from '../lib/api';
import { faAgo, faNum } from '../lib/fa';

/** Agent tab: goal → suggestions → human approval. Nothing is messaged or turned into a lead automatically. */
export function AgentTab({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [goal, setGoal] = useState('');
  const [city, setCity] = useState('');
  const [text, setText] = useState('');
  const { data: suggestions, isLoading } = useQuery({ queryKey: ['agent-suggestions'], queryFn: () => api<any[]>('/prospecting/agent/suggestions') });
  const { data: runs } = useQuery({ queryKey: ['agent-runs'], queryFn: () => api<any[]>('/prospecting/agent/runs') });

  const run = useMutation({
    mutationFn: () => post<any>('/prospecting/agent/run', { goal, city: city || undefined, text: text || undefined, limit: 30 }),
    onSuccess: (r) => {
      const s = r.stats ?? {};
      toast.success(`اجرا تمام شد: ${faNum(s.suggested ?? 0)} پیشنهاد، ${faNum(s.duplicates ?? 0)} تکراری`);
      qc.invalidateQueries({ queryKey: ['agent-suggestions'] });
      qc.invalidateQueries({ queryKey: ['agent-runs'] });
      setText('');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const accept = useMutation({
    mutationFn: (id: string) => post(`/prospecting/agent/suggestions/${id}/accept`),
    onSuccess: () => { toast.success('به سرنخ‌ها اضافه شد'); qc.invalidateQueries({ queryKey: ['agent-suggestions'] }); qc.invalidateQueries({ queryKey: ['leads'] }); qc.invalidateQueries({ queryKey: ['prospect-queue'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const reject = useMutation({
    mutationFn: (id: string) => post(`/prospecting/agent/suggestions/${id}/reject`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agent-suggestions'] }),
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="عامل پیج‌یابی" subtitle="هدف را بگو؛ عامل فقط از منابع مجاز پیشنهاد جمع می‌کند و تو تأیید می‌کنی" icon={<Bot className="size-4" />} />
        <div className="grid gap-3 p-5 sm:grid-cols-2">
          <Field label="هدف" hint="مثلاً: فروشگاه‌های موبایل تهران"><Input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="فروشگاه موبایل و لوازم جانبی در تهران" /></Field>
          <Field label="شهر (اختیاری)"><Input value={city} onChange={(e) => setCity(e.target.value)} /></Field>
          <Field label="لیست آیدی یا لینک (اختیاری)" hint="هر خط یک پیج؛ فقط همین‌ها بررسی می‌شوند" className="sm:col-span-2">
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={'@shop_one\nhttps://instagram.com/shop_two'} />
          </Field>
          <div className="sm:col-span-2">
            <Button loading={run.isPending} disabled={goal.trim().length < 3} icon={<Bot className="size-4" />} onClick={() => run.mutate()}>اجرای عامل</Button>
            <p className="mt-2 text-xs text-navy-400">
              منابع مجاز: لیست خودت، CRM و Business Discovery رسمی متا (اگر اتصال فعال باشد). عامل هیچ پیامی نمی‌فرستد و هیچ داده‌ای را از صفحات اینستاگرام استخراج نمی‌کند.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="پیشنهادها" subtitle="هر مورد با تأیید تو به سرنخ تبدیل می‌شود" action={<Button size="sm" variant="ghost" onClick={() => qc.invalidateQueries({ queryKey: ['agent-suggestions'] })}>به‌روزرسانی</Button>} />
        {isLoading ? <Loading /> : !suggestions?.length ? (
          <Empty icon={<Bot className="size-7" />} title="پیشنهادی در صف نیست" text="یک هدف بنویس و عامل را اجرا کن تا اینجا پر شود." />
        ) : (
          <ul className="divide-y divide-navy-50">
            {suggestions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <div className="grid size-10 place-items-center rounded-xl bg-brand-50 text-sm font-bold text-brand-700">{faNum(s.score)}</div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-navy-900">@{s.instagramUsername} {s.businessName && <span className="text-navy-500">· {s.businessName}</span>}</p>
                  <p className="text-xs text-navy-500">{s.reason}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-navy-400">
                    <Badge>{s.source === 'LIST' ? 'لیست خودت' : s.source === 'BUSINESS_DISCOVERY' ? 'Business Discovery' : s.source}</Badge>
                    {s.city && <span>{s.city}</span>}
                    <span>{faAgo(s.createdAt)}</span>
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" loading={accept.isPending && accept.variables === s.id} icon={<Check className="size-3.5" />} onClick={() => accept.mutate(s.id)}>افزودن به سرنخ</Button>
                  <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => reject.mutate(s.id)} aria-label="رد کردن">رد</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {!!runs?.length && (
        <Card>
          <CardHeader title="اجراهای اخیر" />
          <ul className="divide-y divide-navy-50 text-sm">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <span className="min-w-0 flex-1 truncate text-navy-800">{r.goal}</span>
                <Badge tone={r.status === 'DONE' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : r.status === 'FAILED' ? 'bg-rose-50 text-rose-700 ring-rose-200' : undefined}>{r.status}</Badge>
                <span className="text-xs text-navy-400">{faNum(r.stats?.suggested ?? 0)} پیشنهاد · {faNum(r.stats?.duplicates ?? 0)} تکراری · {faAgo(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-xs text-navy-400">بعد از افزودن به سرنخ، پیام دادن از تب «صف ارتباط امروز» یا صفحهٔ سرنخ (واتساپ/دایرکت) انجام می‌شود — همیشه با تأیید انسان. <button className="font-semibold text-brand-700" onClick={onDone}>رفتن به صف</button></p>
    </div>
  );
}
