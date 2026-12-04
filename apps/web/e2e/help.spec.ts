// Help centre, grouped navigation and first-run tour.
import { expect, test } from '@playwright/test';

const EMAIL = process.env.E2E_EMAIL ?? 'admin@eazazi.ir';
const PASSWORD = process.env.E2E_PASSWORD ?? 'Eazazi@12345';

test('grouped nav, help centre and replayable tour', async ({ page }) => {
  await page.goto('/#/login');
  await page.getByLabel('ایمیل').fill(EMAIL);
  await page.getByLabel('رمز عبور').fill(PASSWORD);
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page.getByText('کل سرنخ‌ها')).toBeVisible();

  // the first-run tour opens by itself for users who have not seen it yet
  const tour = page.getByRole('dialog', { name: 'تور آشنایی' });
  if (await tour.isVisible()) await tour.getByRole('button', { name: 'رد کردن تور' }).click();
  await expect(tour).toBeHidden();

  // four labelled groups; the bottom one expands on demand
  const nav = page.locator('nav').first();
  await expect(nav.getByText('کار روزانه')).toBeVisible();
  await expect(nav.getByText('جذب سرنخ')).toBeVisible();
  await expect(nav.getByText('ارتباط')).toBeVisible();
  await nav.getByRole('button', { name: /گزارش و تنظیم/ }).click();
  await expect(nav.getByText('گزارش‌ها')).toBeVisible();

  // help centre
  await page.getByRole('link', { name: /راهنما و شروع سریع/ }).click();
  await expect(page.getByRole('heading', { name: 'راهنما' })).toBeVisible();
  await expect(page.getByText('شروع سریع').first()).toBeVisible();
  await page.getByRole('button', { name: /سؤالات متداول/ }).click();
  await expect(page.getByText('چرا اینستاگرامم وصل نمی‌شود؟')).toBeVisible();

  // search across help content
  await page.getByLabel('جست‌وجو در راهنما').fill('اکسل');
  await expect(page.getByText(/نتیجهٔ «اکسل»/)).toBeVisible();

  // tour can be replayed from the help page
  await page.goto('/#/?tour=1');
  await expect(tour).toBeVisible();
  await tour.getByRole('button', { name: 'رد کردن تور' }).click();
  await expect(tour).toBeHidden();
});
