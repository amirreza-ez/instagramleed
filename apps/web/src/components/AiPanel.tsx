import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, Modal, Textarea } from '../components/ui';
import { api, patch, post } from '../lib/api';

/** AI suggestions for one lead. Every result is a suggestion the user accepts explicitly. */
export function AiPanel({ lead }: { lead: any }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<{ open: boolean; text: string }>({ open: false, text: '' });
  const [tagSuggestion, setTagSuggestion] = useState<string[]>([]);

  const score = useMutation({
    mutationFn: () => post<any>(`/ai/leads/${lead.id}/score`),
    onSuccess: (r) => { toast.success(`${r.intent === 'hot' ? 'داغ' : r.intent === 'warm' ? 'گرم' : 'سرد'} · امتیاز ${r.score}`, { description: r.reason }); qc.invalidateQueries({ queryKey: ['lead', lead.id] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const draftM = useMutation({
    mutationFn: () => post<any>(`/ai/leads/${lead.id}/draft`, { channel: 'whatsapp' }),
    onSuccess: (r) => { if (!r.text) return toast.info('هوش مصنوعی خاموش است؛ پیش‌نویسی ساخته نشد.'); setDraft({ open: true, text: r.text }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const tagsM = useMutation({
    mutationFn: () => post<any>(`/ai/leads/${lead.id}/tags`),
    onSuccess: (r) => { if (!r.tags?.length) return toast.info('پیشنهاد تگی پیدا نشد.'); setTagSuggestion(r.tags); },
    onError: (e: Error) => toast.error(e.message),
  });
  const applyTags = useMutation({
    mutationFn: () => patch(`/leads/${lead.id}`, { tags: [...new Set([...(lead.tags ?? []), ...tagSuggestion])] }),
    onSuccess: () => { toast.success('تگ‌ها اضافه شد'); setTagSuggestion([]); qc.invalidateQueries({ queryKey: ['lead', lead.id] }); qc.invalidateQueries({ queryKey: ['leads'] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Card>
      <CardHeader title="دستیار هوش مصنوعی" subtitle="پیشنهاد می‌دهد؛ ارسال یا تغییر فقط با تأیید شما انجام می‌شود" icon={<Sparkles className="size-4" />} />
      <div className="flex flex-wrap gap-2 p-5">
        <Button size="sm" variant="secondary" loading={score.isPending} icon={<Sparkles className="size-3.5" />} onClick={() => score.mutate()}>امتیاز و نیت</Button>
        <Button size="sm" variant="secondary" loading={draftM.isPending} icon={<Wand2 className="size-3.5" />} onClick={() => draftM.mutate()}>پیش‌نویس پاسخ</Button>
        <Button size="sm" variant="secondary" loading={tagsM.isPending} onClick={() => tagsM.mutate()}>پیشنهاد تگ</Button>
      </div>
      {tagSuggestion.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-navy-100 px-5 py-3">
          <span className="text-xs text-navy-500">پیشنهاد:</span>
          {tagSuggestion.map((t) => <Badge key={t} tone="bg-brand-50 text-brand-700 ring-brand-200">{t}</Badge>)}
          <Button size="sm" className="mr-auto" loading={applyTags.isPending} onClick={() => applyTags.mutate()}>افزودن</Button>
          <Button size="sm" variant="ghost" onClick={() => setTagSuggestion([])}>رد کردن</Button>
        </div>
      )}

      <Modal open={draft.open} onClose={() => setDraft({ open: false, text: '' })} title="پیش‌نویس پاسخ (قابل ویرایش)" wide
        footer={<>
          <Button onClick={() => { navigator.clipboard.writeText(draft.text).then(() => toast.success('کپی شد؛ در واتساپ یا دایرکت پیست کنید')).catch(() => toast.error('کپی نشد')); }}>کپی متن</Button>
          <Button variant="secondary" onClick={() => setDraft({ open: false, text: '' })}>بستن</Button>
        </>}>
        <Textarea rows={8} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} aria-label="پیش‌نویس پاسخ" />
        <p className="mt-2 text-xs text-navy-400">این متن خودکار ارسال نمی‌شود؛ خودتان بازبینی و ارسال کنید.</p>
      </Modal>
    </Card>
  );
}

/** Admin-only usage panel: budget, daily series and the most expensive tasks. */
export function AiUsagePanel() {
  const { data } = useQuery({ queryKey: ['ai-usage'], queryFn: () => api<any>('/admin/ai/usage?days=14') });
  if (!data) return null;
  const max = Math.max(1, ...data.daily.map((d: any) => d.costUsd));
  return (
    <Card>
      <CardHeader title="مصرف هوش مصنوعی" subtitle={`۱۴ روز اخیر · ${data.calls} فراخوانی · ${data.totalCostUsd} دلار${data.failed ? ` · ${data.failed} خطا` : ''}`} icon={<Sparkles className="size-4" />} />
      <div className="space-y-4 p-5">
        <div className="flex h-32 items-end gap-1">
          {data.daily.map((d: any) => (
            <div key={d.day} className="flex-1 rounded-t bg-brand-500/80 hover:bg-brand-600" style={{ height: `${Math.max(4, (d.costUsd / max) * 100)}%` }}
              title={`${d.day}: ${d.costUsd} دلار · ${d.calls} فراخوانی`} />
          ))}
          {!data.daily.length && <p className="text-sm text-navy-400">هنوز فراخوانی‌ای ثبت نشده است.</p>}
        </div>
        {data.byTask.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-right text-xs text-navy-400"><th className="py-1">کار</th><th>تعداد</th><th>هزینه (دلار)</th></tr></thead>
              <tbody>{data.byTask.map((t: any) => <tr key={t.task} className="border-t border-navy-50"><td className="py-1.5">{t.task}</td><td>{t.calls}</td><td className="ltr text-right">{t.costUsd}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
