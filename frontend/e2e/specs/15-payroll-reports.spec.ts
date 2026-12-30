import { devices, type Page } from '@playwright/test';
import { expect, installToastRecorder, loginUi, test, type Api } from '../fixtures';
import { ADMIN_PASSWORD, BASE_URL } from '../env';
import { btn, click, confirmPop, dialog, expectToast, field, open, pickIn } from '../ui';

/** Mục 14b kịch bản: 5 màn báo cáo dạng bảng (Bán hàng, Xuất nhập tồn, Công nợ, Dòng tiền, Chi phí) và Bảng lương. */

test.describe.configure({ mode: 'serial' });

const vn = (v: string | number) => Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const now = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const monthEnd = `${month}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`;
const range = { from: `${month}-01`, to: `${month}-${pad(now.getDate())}` };

/** Dòng tổng trên bảng khớp `totals` của API cho cùng kỳ. */
async function expectTotals(page: Page, values: (string | number)[]) {
  const sum = page.locator('.ant-table-summary').first();
  for (const v of values) await expect(sum).toContainText(vn(v));
}

async function expectExport(page: Page, name: RegExp) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(page, 'Xuất Excel')]);
  expect(file.suggestedFilename()).toMatch(name);
}

const GROUPED: { path: string; title: string; file: RegExp; cols: string[]; groups: [string, string, boolean][] }[] = [
  {
    path: '/reports/sales', title: 'Báo cáo bán hàng', file: /^bao-cao-ban-hang-.*\.xlsx$/,
    cols: ['orders', 'revenue', 'net_revenue', 'gross_profit'],
    groups: [
      ['Sản phẩm', 'product', true], ['Danh mục', 'category', true], ['Kênh bán', 'channel', true], ['Nhân viên', 'salesperson', true],
      ['Khách hàng', 'customer', true], ['Ngày', 'day', false], ['Tháng', 'month', false],
    ],
  },
  {
    path: '/reports/cash', title: 'Báo cáo dòng tiền', file: /^dong-tien-.*\.xlsx$/,
    cols: ['receipts', 'payments', 'transfer_in', 'net'],
    groups: [['Ngày', 'day', false], ['Tháng', 'month', false], ['Quỹ', 'account', true], ['Loại thu / chi', 'type', false]],
  },
  {
    path: '/reports/expense', title: 'Báo cáo chi phí', file: /^chi-phi-.*\.xlsx$/,
    cols: ['selling', 'admin', 'amount'],
    groups: [
      ['Danh mục chi phí', 'category', true], ['Bộ phận', 'department', true], ['Nhân viên', 'employee', true],
      ['Tài khoản', 'account', true], ['Tháng', 'month', false],
    ],
  },
];

for (const r of GROUPED) {
  test(`TC-RPT ${r.title}: nhóm theo từng tiêu chí, dòng tổng khớp API, xuất Excel`, async ({ page, api }) => {
    await open(page, r.path);
    for (const [label, key, hasCode] of r.groups) {
      const select = page.getByLabel('Nhóm theo');
      const box = select.locator('xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]');
      if ((await box.innerText()).trim() !== label) await pickIn(page, select, new RegExp(`^${label.replace('/', '\\/')}$`), { search: '' });
      const { totals, page: data } = await api.get(r.path, { ...range, group_by: key });
      expect(data.total, `${label}: có dữ liệu từ các spec trước`).toBeGreaterThan(0);
      await expect(page.locator('.ant-table-thead').first()).toContainText(label);
      await expectTotals(page, r.cols.map((c) => totals[c]));
      // Nhóm theo thời gian / loại không có mã: ẩn cột "Mã".
      await expect(page.locator('.ant-table-thead').first().getByText('Mã', { exact: true })).toHaveCount(hasCode ? 1 : 0);
      if (key === 'type') await expect(page.locator('.ant-table-thead').first()).not.toContainText('Số dư đầu');
    }
    await expectExport(page, r.file);
  });
}

test('TC-RPT Xuất nhập tồn: dòng tổng khớp API, tìm theo SKU, xuất Excel', async ({ page, api, run }) => {
  await open(page, '/reports/inventory');
  const { totals } = await api.get('/reports/inventory', range);
  await expectTotals(page, [totals.in_qty, totals.out_qty, totals.closing_qty, totals.closing_value]);
  const box = page.getByPlaceholder(/^Tìm theo SKU/);
  await box.fill(run);
  await box.press('Enter');
  const found = await api.get('/reports/inventory', { ...range, q: run });
  await expectTotals(page, [found.totals.in_qty, found.totals.closing_value]);
  await expectExport(page, /^xuat-nhap-ton-.*\.xlsx$/);
});

test('TC-RPT Công nợ: phải thu / phải trả khớp API, cột tuổi nợ theo cấu hình, xuất Excel', async ({ page, api }) => {
  await open(page, '/reports/debt');
  for (const [label, side] of [['Phải thu', 'AR'], ['Phải trả', 'AP']]) {
    await page.locator('.ant-segmented-item').filter({ hasText: label }).click();
    const d = await api.get('/reports/debt', { ...range, side });
    await expectTotals(page, [d.totals.increase, d.totals.decrease, d.totals.closing, d.totals.overdue]);
    for (const t of d.aging_titles) await expect(page.locator('.ant-table-thead').first()).toContainText(t);
  }
  await expectExport(page, /^cong-no-phai-tra-.*\.xlsx$/);
});

test('TC-RPT Dòng tiền: dự kiến thu / chi khớp API khi đổi số ngày', async ({ page, api }) => {
  await open(page, '/reports/cash');
  const box = page.locator('.ant-card').filter({ hasText: 'Dự kiến thu / chi' }).last();
  for (const days of [30, 90]) {
    await box.locator('.ant-segmented-item').filter({ hasText: `${days} ngày` }).click();
    const f = await api.get('/reports/cash/forecast', { days });
    await expect(box.getByText(`Dự kiến chi (${days} ngày tới)`)).toBeVisible();
    for (const v of [f.balance, f.totals.receivable, f.totals.payable, f.overdue.receivable, f.overdue.payable]) {
      await expect(box.locator('.miho-report-stat-value').getByText(vn(v), { exact: true }).first()).toBeVisible();
    }
  }
});

/** Lượt trước chạy dở có thể để lại bảng lương của tháng này: huỷ / xoá để lập lại được. */
async function clearPayroll(api: Api) {
  const { items } = await api.get('/payrolls', { year: now.getFullYear(), page_size: 200 });
  for (const p of items.filter((x: { month: string; status: string }) => x.month === month && x.status !== 'CANCELLED')) {
    if (p.status === 'DRAFT') {
      await api.raw('DELETE', `/payrolls/${p.id}`);
      continue;
    }
    const d = await api.get(`/payrolls/${p.id}`);
    const vouchers = new Set(d.lines.map((l: { cash_voucher_id: number | null }) => l.cash_voucher_id).filter(Boolean));
    for (const v of vouchers) await api.raw('POST', `/payrolls/${p.id}/cancel-payment`, { cash_voucher_id: v, reason: 'Dọn lượt E2E trước' });
    const res = await api.raw('POST', `/payrolls/${p.id}/cancel`, { reason: 'Dọn lượt E2E trước' });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
}

test('TC-PAY: lập → ghi sổ → chi một phần → chi hết → huỷ đợt chi → huỷ bảng lương', async ({ page, api }) => {
  test.setTimeout(180_000);
  await clearPayroll(api);
  const expense = async () => (await api.get('/reports/expense', { ...range, to: monthEnd, group_by: 'account' })).totals.amount;
  const before = Number(await expense());

  await open(page, '/expenses/payrolls');
  await btn(page, 'Lập bảng lương').first().click(); // lúc danh sách đang tải còn nút thứ hai ở khung trống
  const d = dialog(page, 'Lập bảng lương tháng');
  const lines = d.locator('.miho-payroll-lines-table .ant-table-row');
  await expect(lines.nth(1)).toBeVisible();
  const money = (i: number, col: number) => lines.nth(i).locator('.ant-input-number-input').nth(col);
  // Ô tiền đủ rộng để đọc số chục triệu
  await expect.poll(async () => (await money(0, 0).boundingBox())!.width).toBeGreaterThan(80); // chờ popup mở xong
  for (let i = 0; i < 2; i++) for (let c = 0; c < 4; c++) await money(i, c).fill('0');
  await money(0, 0).fill('300000');
  await money(1, 0).fill('200000');
  await money(1, 3).fill('50000');
  await money(1, 3).blur();
  const drop = d.getByRole('button', { name: /^Bỏ \d+ dòng/ });
  if (await drop.count()) await drop.click();
  await expect(d.locator('.miho-payroll-summary-bar')).toContainText('450.000');
  await expect(lines).toHaveCount(2);

  // Lưu được nhưng ghi sổ lỗi: form phải chuyển sang nháp đã lưu, bấm lại không lập bảng thứ hai
  await page.route('**/api/v1/payrolls/*/post', (r) => r.fulfill({
    status: 422, contentType: 'application/problem+json',
    body: JSON.stringify({ title: 'Kỳ kế toán đã đóng (giả lập)', status: 422, code: 'PERIOD_CLOSED' }),
  }), { times: 1 });
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Kỳ kế toán đã đóng \(giả lập\)/);
  const p = dialog(page, /^Bảng lương BL/);
  await expect(p).toBeVisible();
  await btn(p, 'Ghi sổ').click();
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, 'Đã ghi sổ bảng lương');
  expect(Number(await expense()) - before).toBe(450000);

  // Chi một phần rồi chi phần còn lại; quỹ mặc định được chọn sẵn
  const cash = (await api.get('/cash-accounts/options')).items.find((a: { is_default?: boolean }) => a.is_default);
  const pay = async (button: RegExp) => {
    await p.getByRole('button', { name: button }).click();
    const m = dialog(page, /^Chi lương/);
    const select = field(m, 'Quỹ chi');
    if (cash) await expect(m.locator('.ant-select-selection-item').first()).toContainText(cash.code);
    else await pickIn(page, select, /./, { search: '' });
    await click(m, 'Xác nhận chi lương');
    await expectToast(page, 'Đã lập và ghi sổ phiếu chi lương');
  };
  await p.locator('.ant-table-row').first().getByRole('checkbox').check();
  await pay(/Chi lương \(1 NV\)/);
  await expect(p.getByText('Chi một phần', { exact: true })).toBeVisible();
  await pay(/Chi lương \(1 NV còn lại\)/);
  await expect(p.getByText('Đã chi đủ', { exact: true })).toBeVisible();
  await expect(btn(p, 'Huỷ bảng lương')).toBeDisabled();

  for (let left = 2; left > 0; left--) {
    await expect(p.getByRole('button', { name: 'Huỷ đợt chi' })).toHaveCount(left);
    await p.getByRole('button', { name: 'Huỷ đợt chi' }).first().click();
    const m = dialog(page, /^Huỷ đợt chi/);
    await m.getByPlaceholder(/lý do huỷ đợt chi/).fill('Kiểm thử E2E');
    await click(m, 'Huỷ đợt chi');
    await expectToast(page, 'Đã huỷ đợt chi');
  }
  await click(p, 'Huỷ bảng lương');
  const c = dialog(page, /^Huỷ bảng lương/);
  await c.getByPlaceholder(/lý do huỷ bảng lương/).fill('Kiểm thử E2E');
  await click(c, 'Huỷ bảng lương');
  await expectToast(page, 'Đã huỷ bảng lương');
  expect(Number(await expense())).toBe(before);
  const code = (await p.locator('.ant-modal-title').innerText()).match(/BL\w+/)![0];

  // Bút toán (ghi ngày cuối tháng) có liên kết mở lại đúng bảng lương
  const { items } = await api.get('/accounting/journal', { from: range.from, to: monthEnd, q: code });
  const entry = items.find((e: { source_type: string }) => e.source_type === 'PAYROLL');
  expect(entry.link).toBe('/expenses/payrolls');
  await page.goto(`${entry.link}?open=${entry.source_id}`);
  await expect(dialog(page, new RegExp(`Bảng lương ${code}`))).toBeVisible();
});

test('TC-MOB báo cáo và bảng lương ở 390px: không tràn ngang, nút Lọc không đếm "Nhóm theo"', async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices['iPhone 14'], baseURL: BASE_URL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  await installToastRecorder(ctx);
  const page = await ctx.newPage();
  await loginUi(page, 'admin', ADMIN_PASSWORD);
  for (const path of ['/reports/sales', '/reports/inventory', '/reports/debt', '/reports/cash', '/reports/expense', '/expenses/payrolls']) {
    await open(page, path);
    await expect(page.locator('.miho-mobile-card').first(), path).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(1);
    await expect(page.locator('.ant-badge-count'), path).toHaveCount(0);
  }
  await ctx.close();
});
