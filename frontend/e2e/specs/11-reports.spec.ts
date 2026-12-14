import { expect, test } from '../fixtures';
import { expectPrint } from '../flows';
import { recall } from '../env';
import { reconMap } from '../global-setup';
import { btn, closeAllDialogs, open, pickIn, vnNumber } from '../ui';

/** Mục 11 kịch bản: Tổng quan, Lãi lỗ, Sổ cái & CĐPS, Đối chiếu sổ. */

test.describe.configure({ mode: 'serial' });

const KPI_LINKS: [string, RegExp][] = [
  ['Doanh thu thuần', /\/reports\/profit/],
  ['Lãi gộp', /\/reports\/profit/],
  ['Số đơn bán', /\/sales\/orders/],
  ['Tỷ lệ huỷ / trả', /\/sales\/returns/],
  ['Tiền các quỹ', /\/cash\/book/],
  ['Công nợ phải thu', /\/debts\/receivable/],
  ['Công nợ phải trả', /\/debts\/payable/],
  ['Giá trị tồn kho', /\/inventory\/stock/],
];

test('TC-RPT-01..03: tổng quan — mốc thời gian, thẻ KPI, cảnh báo', async ({ page }) => {
  await open(page, '/');
  for (const preset of ['Hôm nay', 'Tuần này', 'Tháng trước', 'Quý này', 'Năm nay', 'Tháng này']) {
    await page.getByPlaceholder('Từ ngày').click();
    await page.locator('.ant-picker-presets li').filter({ hasText: preset }).click();
    await expect(page.getByText(/Kỳ xem:/)).toBeVisible();
  }
  for (const [title, url] of KPI_LINKS) {
    await page.goto('/');
    await page.locator('.miho-kpi-pressable--clickable').filter({ hasText: title }).first().click();
    await expect(page, title).toHaveURL(url);
  }
  await page.goto('/');
  const alerts = page.locator('.ant-card').filter({ hasText: 'Cảnh báo cần xử lý' }).getByRole('button');
  if (await alerts.count()) {
    await alerts.first().click();
    await expect(page).not.toHaveURL(/\/$/);
  }
});

test('TC-RPT-04..06: lãi lỗ — khớp tổng quan, ẩn tháng trống, mở sổ cái, in', async ({ page }) => {
  await open(page, '/');
  const kpi = page.locator('.miho-kpi-pressable').filter({ hasText: 'Doanh thu thuần' }).first();
  await page.getByPlaceholder('Từ ngày').click();
  await page.locator('.ant-picker-presets li').filter({ hasText: 'Năm nay' }).click();
  // Số KPI là bộ đếm trượt: giá trị nằm ở aria-label của .miho-odometer
  await page.waitForTimeout(800);
  const revenueDash = vnNumber(await kpi.locator('.miho-odometer').getAttribute('aria-label'));

  await open(page, '/reports/profit');
  const sw = page.locator('.ant-space').filter({ hasText: 'Ẩn tháng trống' }).last().getByRole('switch');
  await sw.click();
  await sw.click();
  const rev = page.locator('.ant-table-row').filter({ hasText: /Doanh thu thuần/ }).first();
  await expect(rev).toBeVisible();
  const total = vnNumber(await rev.locator('td b').last().innerText()); // cột "Cả năm" in đậm
  expect.soft(total, 'Doanh thu thuần năm ở Lãi lỗ khớp Tổng quan (năm nay)').toBe(revenueDash);

  const cell = page.locator('.ant-table-row td a').first();
  await cell.click();
  await expect(page).toHaveURL(/\/reports\/ledger/);
  await page.goBack();
  await expectPrint(page, btn(page, 'In'), /LÃI LỖ|Lãi lỗ|KẾT QUẢ/i);
});

test('TC-RPT-07..09: bảng cân đối phát sinh cân Nợ = Có, sổ cái, in', async ({ page }) => {
  await open(page, '/reports/ledger');
  await page.getByRole('tab', { name: 'Bảng cân đối phát sinh' }).click();
  const sum = page.locator('.ant-table-summary tr').first();
  await expect(sum).toBeVisible();
  const cells = (await sum.locator('td').allInnerTexts()).filter((t) => /\d/.test(t)).map(vnNumber);
  // Cặp (Nợ, Có) của đầu kỳ, phát sinh, cuối kỳ phải bằng nhau
  const nums = cells.slice(-6);
  expect.soft(nums[0], 'Đầu kỳ Nợ = Có').toBe(nums[1]);
  expect.soft(nums[2], 'Phát sinh Nợ = Có').toBe(nums[3]);
  expect.soft(nums[4], 'Cuối kỳ Nợ = Có').toBe(nums[5]);
  await expectPrint(page, btn(page, 'In'), /CÂN ĐỐI|Cân đối/i);

  const pane = page.locator('.ant-tabs-tabpane-active');
  await pane.locator('.ant-table-row a').filter({ hasText: /^131/ }).first().click();
  await expect(page.getByRole('tab', { name: 'Sổ cái', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(pane.locator('.ant-table-row').first()).toBeVisible();
  await expect(btn(pane, 'Trước')).toBeDisabled();
  const link = pane.locator('.ant-table-row a').first();
  if (await link.count()) {
    await link.click();
    await expect(page).not.toHaveURL(/\/reports\/ledger/);
    await closeAllDialogs(page);
    await page.goto('/reports/ledger');
  }
  await page.getByRole('tab', { name: 'Sổ cái', exact: true }).click();
  await pickIn(page, page.locator('.ant-select').filter({ hasText: /Chọn tài khoản|131/ }).first(), '331');
  await expectPrint(page, btn(page, 'In'), /SỔ CÁI|Sổ cái/i);
});

test('TC-RPT-10: đối chiếu sổ chi tiết với sổ cái — lượt chạy không tạo thêm chênh lệch', async ({ page, api }) => {
  await open(page, '/reports/reconciliation');
  await page.getByRole('button', { name: 'Tải lại' }).click();
  const rows = page.locator('.ant-card .ant-card .ant-table-row');
  await expect(rows.first()).toBeVisible();
  // Stack mới: mọi dòng "Khớp". Stack dùng lại: so với mức chênh lệch ghi lúc bắt đầu chạy (global setup)
  const base: Record<string, number> = JSON.parse(recall('reconBase'));
  const now = reconMap(await api.get('/reports/reconciliation'));
  const added = Object.entries(now).filter(([k, v]) => Math.abs(v - (base[k] ?? 0)) > 0.5).map(([k, v]) => `${k}: ${base[k] ?? 0} → ${v}`);
  expect(added, 'Chênh lệch đối chiếu phát sinh trong lượt chạy').toEqual([]);
  if (Object.values(base).every((v) => Math.abs(v) < 0.5)) {
    await expect(rows.filter({ has: page.locator('.ant-tag', { hasText: 'Lệch' }) })).toHaveCount(0);
  }
  const link = rows.locator('a').first();
  if (await link.count()) {
    await link.click();
    await expect(page).toHaveURL(/\/reports\/ledger/);
  }
});
