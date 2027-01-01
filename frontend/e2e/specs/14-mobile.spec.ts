import { devices } from '@playwright/test';
import { expect, installToastRecorder, loginUi, test } from '../fixtures';
import { ADMIN_PASSWORD, BASE_URL } from '../env';

/** Mục 13 kịch bản: giao diện mobile (390px) — điều hướng, bảng dạng thẻ, bộ lọc, popup dạng sheet. */

test.describe.configure({ mode: 'serial' });

test('TC-MOB-01..07: điều hướng dưới, tab cấp 2, tiện ích, thẻ / bảng, bộ lọc, popup sheet', async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], baseURL: BASE_URL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  await installToastRecorder(ctx);
  const page = await ctx.newPage();
  await loginUi(page, 'admin', ADMIN_PASSWORD);

  // Thanh điều hướng dưới
  const nav = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await expect(nav).toBeVisible();
  await nav.getByRole('button').nth(1).click();
  await expect(page).not.toHaveURL(/\/$/);
  await page.getByRole('button', { name: 'Mở thanh điều hướng chính' }).first().click().catch(() => undefined);

  // Tab cấp 2 cuộn ngang
  await page.goto('/inventory/stock');
  const tabs = page.locator('.miho-mobile-subtabs-island button');
  await expect(tabs.first()).toBeVisible();
  // Nền của tab đang chọn không được che nhãn: phần tử trên cùng ở giữa nhãn phải thuộc nhãn
  const label = page.locator('.miho-mobile-subtab-btn[data-active="true"] .miho-subtab-label');
  await expect(label).toContainText('Tồn kho');
  await expect.poll(() => label.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })).toBe(true);
  await tabs.nth(1).click();
  await expect(page).toHaveURL(/\/inventory\/receipts/);

  // Thanh trên: tìm nhanh, tài khoản
  await page.getByRole('button', { name: 'Tìm nhanh' }).first().click();
  await page.getByRole('textbox', { name: 'Tìm nhanh' }).fill('ton kho');
  await page.locator('.miho-palette-item').first().click();
  await expect(page).toHaveURL(/\/inventory\/stock/);
  await page.getByRole('button', { name: 'Tài khoản' }).first().click();
  await expect(page.getByRole('menuitem', { name: 'Đăng xuất' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Thẻ / bảng và bộ lọc dạng drawer
  await page.goto('/products/list');
  await page.locator('.ant-segmented-item').filter({ hasText: 'Bảng' }).click();
  await expect(page.locator('.ant-table')).toBeVisible();
  await page.locator('.ant-segmented-item').filter({ hasText: 'Thẻ' }).click();
  await expect(page.locator('.miho-mobile-card').first()).toBeVisible();
  await page.getByRole('button', { name: 'Mở bộ lọc' }).click();
  const sheet = page.locator('.ant-drawer-content-wrapper:visible');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Áp dụng' }).click();

  // Popup tạo chứng từ là bottom sheet, nút cuối form bấm được
  await page.goto('/inventory/receipts');
  await page.getByRole('button', { name: 'Nhập khác' }).click();
  const drawer = page.locator('.miho-crud-drawer .ant-drawer-content-wrapper:visible, .ant-drawer-content-wrapper:visible').last();
  await expect(drawer).toBeVisible();
  const save = drawer.getByRole('button', { name: /Lưu nháp/ });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
  await ctx.close();
});
