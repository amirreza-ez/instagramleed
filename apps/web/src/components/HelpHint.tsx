import { HelpCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cx } from './ui';

export type HelpTopic = 'meta' | 'import' | 'prospecting' | 'billing' | 'forms';

const CONTENT: Record<HelpTopic, { title: string; points: string[]; section: string }> = {
  meta: {
    title: 'اتصال اینستاگرام',
    points: [
      'اتصال رسمی به اپ متا نیاز دارد؛ رمز اینستاگرام هرگز از تو خواسته نمی‌شود.',
      'تا تأیید متا، از پیج‌یابی، فرم لید و ایمپورت استفاده کن.',
      'بعد از اتصال، کامنت و دایرکت حساب خودت به سرنخ تبدیل می‌شود.',
    ],
    section: '/help?tab=faq#faq-ig-not-connecting',
  },
  import: {
    title: 'ورود فایل',
    points: [
      'فایل CSV یا XLSX با سرستون؛ فایل نمونه در همان صفحه هست.',
      'ستون‌ها خودکار تشخیص داده می‌شوند و در صورت نیاز دستی تنظیم می‌کنی.',
      'اگر شماره یا آیدی تکراری باشد، می‌توانی رد کنی، ادغام کنی یا رکورد جدید بسازی.',
    ],
    section: '/help?tab=faq#faq-excel-error',
  },
  prospecting: {
    title: 'پیج‌یابی و ارتباط',
    points: [
      'آیدی پیج‌ها را پیست کن؛ یوزرنیم‌ها خودکار جدا می‌شوند.',
      'هر روز یک صف محدود می‌گیری تا حساب اینستاگرامت امن بماند.',
      'پیام را خودت می‌فرستی؛ برنامه متن را آماده و در واتساپ یا دایرکت باز می‌کند.',
    ],
    section: '/help?tab=faq#faq-why-no-message',
  },
  billing: {
    title: 'اشتراک و صورت‌حساب',
    points: [
      '۱۴ روز اول رایگان است و کارت بانکی لازم نیست.',
      'سقف سرنخ هر طرح در همین صفحه دیده می‌شود.',
      'با رسیدن به سقف، ثبت سرنخ جدید متوقف می‌شود تا ارتقا بدهی.',
    ],
    section: '/help?tab=faq#faq-plan-limits',
  },
  forms: {
    title: 'فرم لید عمومی',
    points: [
      'هر سازمان یک لینک فرم آماده دارد؛ آن را در بایو یا استوری بگذار.',
      'ارسال فرم یک سرنخ با منبع «فرم» و یک پیگیری خودکار می‌سازد.',
      'فیلد هانی‌پات جلوی ارسال ربات‌ها را می‌گیرد.',
    ],
    section: '/help?tab=quick-start',
  },
};

/** Small "?" button that opens a side drawer with a short Persian explainer for a sensitive area. */
export function HelpHint({ topic, label = 'راهنمای این بخش' }: { topic: HelpTopic; label?: string }) {
  const [open, setOpen] = useState(false);
  const c = CONTENT[topic];
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label={label} title={label}
        className="grid size-6 place-items-center rounded-full text-navy-400 transition hover:bg-navy-100 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
        <HelpCircle className="size-4" />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-start" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="absolute inset-0 bg-navy-950/30 backdrop-blur-[2px]" />
          <aside role="dialog" aria-modal="true" aria-label={c.title}
            className={cx('animate-in relative z-10 h-full w-full max-w-sm overflow-y-auto bg-white p-5 shadow-2xl')}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold text-navy-900">{c.title}</h2>
              <button onClick={() => setOpen(false)} aria-label="بستن" className="rounded-lg p-1.5 text-navy-400 hover:bg-navy-50"><X className="size-5" /></button>
            </div>
            <ul className="space-y-3">
              {c.points.map((p) => <li key={p} className="flex gap-2 text-sm leading-7 text-navy-600"><span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-brand-500" />{p}</li>)}
            </ul>
            <Link to={c.section} onClick={() => setOpen(false)} className="mt-6 inline-block text-sm font-semibold text-brand-700 hover:underline">بیشتر در راهنما ←</Link>
          </aside>
        </div>
      )}
    </>
  );
}
