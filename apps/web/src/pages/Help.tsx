import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, Circle, HelpCircle, MessageCircleQuestion, Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Tabs } from '../components/ui';
import { api, patch } from '../lib/api';
import { useAuth } from '../lib/auth';
import { faNum } from '../lib/fa';
import { FAQ, GLOSSARY, HELP_SECTIONS, QUICK_START, searchHelp } from '../lib/help-content';

type Tab = 'quick-start' | 'glossary' | 'faq';

export default function Help() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'quick-start';
  const [q, setQ] = useState('');
  const { data: org } = useQuery({ queryKey: ['org'], queryFn: () => api<any>('/org') });
  const done: string[] = useMemo(() => org?.onboarding?.steps ?? [], [org]);

  const save = useMutation({
    mutationFn: (steps: string[]) => patch('/org/onboarding', { steps }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org'] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const toggle = (id: string) => save.mutate(done.includes(id) ? done.filter((s) => s !== id) : [...done, id]);
  const results = searchHelp(q);
  const searching = q.trim().length > 0;
  const doneCount = QUICK_START.filter((s) => done.includes(s.id)).length;

  return (
    <div>
      <PageHeader
        title="راهنما"
        subtitle="از اینجا شروع کن: پنج قدم تا اولین سرنخ، تعریف اصطلاح‌ها و پاسخ سؤال‌های رایج."
        actions={<Button variant="secondary" onClick={() => { window.location.href = '/?tour=1'; }} icon={<Sparkles className="size-4" />}>دیدن دوبارهٔ تور</Button>}
      />

      <div className="mb-5 grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-navy-900">شروع سریع</p>
              <p className="mt-1 text-sm text-navy-500">{faNum(doneCount)} از {faNum(QUICK_START.length)} قدم انجام شده است.</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2 w-40 overflow-hidden rounded-full bg-navy-100">
                <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(doneCount / QUICK_START.length) * 100}%` }} />
              </div>
              <Badge tone="bg-brand-50 text-brand-700 ring-brand-200">{faNum(Math.round((doneCount / QUICK_START.length) * 100))}٪</Badge>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {QUICK_START.map((s, i) => (
              <a key={s.id} href={`#step-${s.id}`} className="rounded-lg bg-navy-50 px-2.5 py-1 text-xs text-navy-600 hover:bg-navy-100">
                {faNum(i + 1)}. {s.title} {done.includes(s.id) && '✓'}
              </a>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <Field label="جست‌وجو در راهنما">
            <div className="relative">
              <Search className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-navy-300" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="مثلاً: تکراری، اکسل، اتصال…" className="pr-9" />
            </div>
          </Field>
          <p className="mt-2 text-xs text-navy-400">در قدم‌ها، اصطلاح‌ها و سؤال‌ها جست‌وجو می‌کند.</p>
        </Card>
      </div>

      {searching ? (
        <Card className="p-5">
          <p className="mb-3 text-sm text-navy-500">نتیجهٔ «{q}»: {faNum(results.steps.length + results.terms.length + results.faqs.length)} مورد</p>
          <div className="space-y-3">
            {results.steps.map((s) => <div key={s.id} className="rounded-xl bg-navy-50 p-3"><p className="font-medium text-navy-800">{s.title}</p><p className="mt-1 text-sm text-navy-500">{s.text}</p><Link to={s.to} className="mt-2 inline-block text-xs font-semibold text-brand-700">رفتن ←</Link></div>)}
            {results.terms.map((t) => <div key={t.term} className="rounded-xl bg-navy-50 p-3"><p className="font-medium text-navy-800">{t.term}</p><p className="mt-1 text-sm text-navy-500">{t.definition}</p></div>)}
            {results.faqs.map((f) => <div key={f.id} className="rounded-xl bg-navy-50 p-3"><p className="font-medium text-navy-800">{f.q}</p><p className="mt-1 text-sm leading-7 text-navy-500">{f.a}</p></div>)}
            {results.steps.length + results.terms.length + results.faqs.length === 0 && <p className="text-sm text-navy-400">چیزی پیدا نشد. کلمهٔ کوتاه‌تری امتحان کن.</p>}
          </div>
        </Card>
      ) : (
        <>
          <div className="mb-4">
            <Tabs value={tab} onChange={(t) => setSp({ tab: t }, { replace: true })} items={HELP_SECTIONS.map((s) => ({ value: s.id as Tab, label: s.title, count: s.id === 'quick-start' ? QUICK_START.length : s.id === 'glossary' ? GLOSSARY.length : FAQ.length }))} />
          </div>

          {tab === 'quick-start' && (
            <div className="grid gap-4 md:grid-cols-2">
              {QUICK_START.map((s, i) => {
                const isDone = done.includes(s.id);
                return (
                  <Card key={s.id} id={`step-${s.id}`} className="scroll-mt-24 p-5">
                    <div className="flex items-start gap-3">
                      <button onClick={() => toggle(s.id)} aria-label={isDone ? `برداشتن تیک ${s.title}` : `علامت‌زدن ${s.title}`} aria-pressed={isDone}
                        className={isDone ? 'text-emerald-600' : 'text-navy-300 hover:text-brand-600'}>
                        {isDone ? <CheckCircle2 className="size-6" /> : <Circle className="size-6" />}
                      </button>
                      <div className="min-w-0">
                        <p className="font-semibold text-navy-900">{faNum(i + 1)}. {s.title}</p>
                        <p className="mt-1 text-sm leading-7 text-navy-500">{s.text}</p>
                        <Link to={s.to} className="mt-3 inline-block"><Button size="sm" variant={isDone ? 'secondary' : 'primary'}>{s.cta}</Button></Link>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {tab === 'glossary' && (
            <Card>
              <CardHeader title="واژه‌نامه" subtitle="اصطلاح‌هایی که در برنامه می‌بینی، به زبان ساده" icon={<BookOpen className="size-4" />} />
              <dl className="divide-y divide-navy-100">
                {GLOSSARY.map((t) => (
                  <div key={t.term} className="grid gap-1 px-5 py-3 sm:grid-cols-[180px_1fr]">
                    <dt className="font-medium text-navy-800">{t.term}</dt>
                    <dd className="text-sm leading-7 text-navy-500">{t.definition}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}

          {tab === 'faq' && (
            <Card>
              <CardHeader title="سؤالات متداول" subtitle="پاسخ کوتاه به پرتکرارترین سؤال‌ها" icon={<MessageCircleQuestion className="size-4" />} />
              <div className="divide-y divide-navy-100">
                {FAQ.map((f) => (
                  <details key={f.id} id={`faq-${f.id}`} className="group scroll-mt-24 px-5 py-3">
                    <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-navy-800">
                      <HelpCircle className="size-4 shrink-0 text-brand-600" />{f.q}
                    </summary>
                    <p className="mt-2 pr-6 text-sm leading-7 text-navy-500">{f.a}</p>
                  </details>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {me && (
        <p className="mt-6 text-xs text-navy-400">
          سؤالت اینجا نبود؟ از صفحهٔ «تنظیمات» پیام بده یا سراغ راهنمای هر بخش برو.
        </p>
      )}
    </div>
  );
}
