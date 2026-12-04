import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Button, cx } from './ui';
import { faNum } from '../lib/fa';

type Step = { selector: string; title: string; text: string };

const STEPS: Step[] = [
  { selector: '[data-tour="nav-leads"]', title: 'سرنخ‌ها اینجاست', text: 'همهٔ مشتری‌های بالقوه، با جست‌وجو و فیلترهای آماده. اولین جایی که هر روز سر می‌زنی.' },
  { selector: '[data-tour="nav-prospecting"]', title: 'پیج‌یابی', text: 'آیدی پیج‌های هدف را پیست کن تا در صف ارتباط روزانه قرار بگیرند — با سقف امن.' },
  { selector: '[data-tour="search"]', title: 'جست‌وجوی سریع', text: 'نام، شماره یا آیدی اینستاگرام را همین‌جا بنویس تا مستقیم بروی سر اصل مطلب.' },
  { selector: '[data-tour="nav-help"]', title: 'هر وقت گیر کردی', text: 'راهنمای کامل، واژه‌نامه و پنج قدم شروع در صفحهٔ راهنما هست. این تور را هم از همان‌جا دوباره ببین.' },
];

/** First-run guided tour anchored on real elements. Shown once per user; replayable from /help. */
export function Tour({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useLayoutEffect(() => {
    const el = document.querySelector(STEPS[i].selector);
    setRect(el ? el.getBoundingClientRect() : null);
    el?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDone();
      if (e.key === 'ArrowLeft') setI((v) => Math.min(v + 1, STEPS.length - 1));
      if (e.key === 'ArrowRight') setI((v) => Math.max(v - 1, 0));
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onDone]);

  const step = STEPS[i];
  const last = i === STEPS.length - 1;
  const pad = 6;
  const box = rect && {
    top: Math.max(0, rect.top - pad), left: Math.max(0, rect.left - pad),
    width: rect.width + pad * 2, height: rect.height + pad * 2,
  };
  const tooltipTop = rect ? Math.min(window.innerHeight - 220, rect.bottom + 12) : undefined;
  const tooltipRight = rect ? Math.max(12, Math.min(window.innerWidth - 340, window.innerWidth - rect.right)) : undefined;

  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="تور آشنایی" aria-live="polite">
      <div className="absolute inset-0 bg-navy-950/55" onClick={onDone} />
      {box && <div className="pointer-events-none absolute rounded-xl ring-2 ring-gold-400 shadow-[0_0_0_9999px_rgba(8,15,40,0.55)]" style={box} />}
      <div className={cx('absolute w-[320px] rounded-2xl bg-white p-4 shadow-2xl', !rect && 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2')}
        style={rect ? { top: tooltipTop, right: tooltipRight } : undefined}>
        <div className="mb-2 flex items-start justify-between gap-2">
          <p className="font-bold text-navy-900">{step.title}</p>
          <button onClick={onDone} aria-label="بستن تور" className="rounded-lg p-1 text-navy-400 hover:bg-navy-50"><X className="size-4" /></button>
        </div>
        <p className="text-sm leading-7 text-navy-600">{step.text}</p>
        <div className="mt-4 flex items-center justify-between">
          <span className="text-xs text-navy-400">{faNum(i + 1)} از {faNum(STEPS.length)}</span>
          <div className="flex items-center gap-2">
            {i > 0 && <Button size="sm" variant="ghost" onClick={() => setI(i - 1)} icon={<ChevronRight className="size-4" />}>قبلی</Button>}
            <Button size="sm" onClick={() => (last ? onDone() : setI(i + 1))}>
              {last ? 'شروع کنیم' : 'بعدی'}{!last && <ChevronLeft className="size-4" />}
            </Button>
          </div>
        </div>
        {!last && <button onClick={onDone} className="mt-3 w-full text-center text-xs text-navy-400 hover:text-navy-600">رد کردن تور</button>}
      </div>
    </div>
  );
}
