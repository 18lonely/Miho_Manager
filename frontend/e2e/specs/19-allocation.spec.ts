import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { codes } from '../data';
import { USER_PASSWORD } from '../env';
import { btn, click, dialog, expectToast, field, fill, open } from '../ui';

/** Phân bổ chi phí quản trị cho kênh bán / sản phẩm — quy tắc, xem trước, xác nhận, đảo, báo cáo. */

test.describe.configure({ mode: 'serial' });

const pad = (n: number) => String(n).padStart(2, '0');
const now = new Date();
const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const today = `${month}-${pad(now.getDate())}`;
const monthEnd = `${month}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`;
const sum = (v: { amount: string }[]) => v.reduce((s, x) => s + Number(x.amount), 0);

async function call(api: Api, method: 'POST' | 'PUT' | 'DELETE', path: string, data: unknown = {}) {
  const res = await api.raw(method, path, data);
  return { status: res.status(), body: await res.json() };
}

async function idOf(api: Api, key: string, code: string) {
  return (await api.get(`/catalogs/${key}/options`)).items.find((x: { code: string }) => x.code === code).id as number;
}

const periodId = async (api: Api) =>
  (await api.get('/allocations/periods')).items.find((p: { code: string }) => p.code === month).id as number;

/** Chi phí ghi nợ, ghi sổ luôn: không cần quỹ. */
async function expense(api: Api, run: string, category_id: number, department_id: number | null, amount: number) {
  const partner = (await api.get('/partners', { kind: 'supplier', q: codes(run).ncc1 })).items[0].id;
  const made = await call(api, 'POST', '/expenses', {
    expense_date: today, category_id, department_id, partner_id: partner, description: `Phân bổ E2E ${run}`, amount, settle_mode: 'PAYABLE',
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const posted = await call(api, 'POST', `/expenses/${made.body.id}/post`, { version: made.body.version });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  return made.body.id as number;
}

/** Danh mục chi phí riêng của spec này để số tiền nguồn biết trước. */
async function category(api: Api, code: string, parent_id: number | null = null) {
  const r = await call(api, 'POST', '/catalogs/expense-categories', { code, name: `Danh mục ${code}`, parent_id, is_active: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as number;
}

const made: { expenses: number[]; runs: number[]; rules: number[] } = { expenses: [], runs: [], rules: [] };
/** Quy tắc đã chạy thì không xoá được nên mã phải khác nhau giữa các lượt chạy lại. */
const tag = Date.now().toString(36).slice(-6).toUpperCase();
let cat = 0;
let child = 0;

test('TC-ALC-01: quy tắc — kiểm dữ liệu, trùng mã, khoá phiên bản, nguồn gồm danh mục con', async ({ api, run }) => {
  const c = codes(run);
  cat = await category(api, `PBA${tag}`);
  child = await category(api, `PBB${tag}`, cat);
  const dept = await idOf(api, 'departments', c.dept);
  const base = { code: `QTA${tag}`, name: `Kênh E2E ${tag}`, target_type: 'CHANNEL', basis: 'REVENUE', target_ids: [], category_ids: [cat], department_ids: [], priority: 1, is_active: true };
  for (const bad of [{ target_type: 'ORDER' }, { basis: 'X' }, { code: ' ' }, { name: '' }, { category_ids: [] }, { category_ids: [99999999] }, { target_ids: [99999999] }]) {
    const r = await call(api, 'POST', '/allocations/rules', { ...base, ...bad });
    expect(r.status, JSON.stringify(bad)).toBe(400);
  }
  let r = await call(api, 'POST', '/allocations/rules', base);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  made.rules.push(r.body.id);
  expect((await call(api, 'POST', '/allocations/rules', base)).status, 'trùng mã').toBe(400);
  expect((await call(api, 'PUT', `/allocations/rules/${r.body.id}`, { ...base, version: 9 })).status).toBe(409);

  made.expenses.push(await expense(api, run, cat, null, 1_000_001), await expense(api, run, child, dept, 500_000));
  const period_id = await periodId(api);
  const p = await api.get('/allocations/preview', { period_id, rule_id: made.rules[0] });
  expect(Number(p.pool_amount)).toBe(1_500_001);
  expect(sum(p.pool)).toBe(1_500_001);
  // Chọn thêm bộ phận: chỉ còn khoản khớp cả hai
  r = await call(api, 'PUT', `/allocations/rules/${made.rules[0]}`, { ...base, department_ids: [dept], version: 1 });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(Number((await api.get('/allocations/preview', { period_id, rule_id: made.rules[0] })).pool_amount)).toBe(500_000);
  await call(api, 'PUT', `/allocations/rules/${made.rules[0]}`, { ...base, version: 2 });
});

test('TC-ALC-02: chia đúng theo doanh thu / số lượng của báo cáo Bán hàng, xác nhận, đảo, chạy lại', async ({ api, run }) => {
  const period_id = await periodId(api);
  const range = { from: `${month}-01`, to: monthEnd, page_size: 500 };
  const rule = made.rules[0];
  const p = await api.get('/allocations/preview', { period_id, rule_id: rule });
  // Tiêu thức khớp báo cáo Bán hàng theo kênh; tổng chia bằng đúng chi phí nguồn, phần dư ở kênh lớn nhất
  const sales = (await api.get('/reports/sales', { ...range, group_by: 'channel' })).page.items
    .filter((x: { net_revenue: string }) => Number(x.net_revenue) > 0);
  expect(p.results.length).toBeGreaterThan(0);
  expect(Object.fromEntries(p.results.map((x: any) => [x.target_id, Number(x.basis_value)])))
    .toEqual(Object.fromEntries(sales.map((x: any) => [x.key, Number(x.net_revenue)])));
  expect(sum(p.results)).toBe(1_500_001);
  for (const x of p.results.slice(1)) {
    expect(Number(x.amount)).toBe(Math.floor((1_500_001 * Number(x.basis_value)) / Number(p.basis_total)));
  }

  // Quy tắc sản phẩm theo số lượng, nguồn trùng danh mục con: khác loại đích nên không báo trùng
  const prod = await call(api, 'POST', '/allocations/rules', {
    code: `QTB${tag}`, name: `Sản phẩm E2E ${tag}`, target_type: 'PRODUCT', basis: 'QTY', category_ids: [child], priority: 2, is_active: true,
  });
  const dup = await call(api, 'POST', '/allocations/rules', {
    code: `QTC${tag}`, name: `Trùng nguồn ${tag}`, target_type: 'CHANNEL', basis: 'QTY', category_ids: [child], priority: 3, is_active: true,
  });
  made.rules.push(prod.body.id, dup.body.id);
  const items = async () => {
    const o = await api.get(`/allocations/periods/${period_id}`);
    return Object.fromEntries(o.items.map((x: any) => [x.rule.id, x]));
  };
  let o = await items();
  expect(o[prod.body.id].warnings).toEqual([]);
  expect(o[rule].warnings.join()).toContain(`500.000 đồng chi phí nguồn cũng nằm trong quy tắc QTC${tag}`);
  const products = (await api.get('/reports/sales', { ...range, group_by: 'product' })).page.items;
  const pp = await api.get('/allocations/preview', { period_id, rule_id: prod.body.id });
  for (const x of pp.results) {
    const s = products.find((y: any) => y.key === x.target_id);
    if (s) expect(Number(x.basis_value), x.code).toBe(Number(s.qty) - Number(s.returned_qty));
  }
  expect(sum(pp.results)).toBe(500_000);

  const item = (id: number) => ({ rule_id: id, pool_amount: o[id].pool_amount, basis_total: o[id].basis_total });
  // Số đã xem không còn đúng → không lưu gì, kể cả quy tắc hợp lệ đi cùng
  let r = await call(api, 'POST', '/allocations/runs', { period_id, items: [item(prod.body.id), { ...item(rule), pool_amount: '1' }] });
  expect([r.status, r.body.code]).toEqual([422, 'ALLOCATION_OUTDATED']);
  o = await items();
  expect(o[prod.body.id].run).toBeNull();
  // Hai người cùng xác nhận: chỉ một lượt được lưu
  const both = await Promise.all([1, 2].map(() => call(api, 'POST', '/allocations/runs', { period_id, items: [item(rule), item(prod.body.id)] })));
  expect(both.map((x) => x.status).sort()).toEqual([200, 422]);
  expect(both.find((x) => x.status === 422)!.body.code).toBe('ALLOCATION_ALREADY_RUN');
  made.runs.push(...both.find((x) => x.status === 200)!.body.run_ids);
  o = await items();
  expect([o[rule].run.status, o[rule].changed]).toEqual(['CONFIRMED', false]);
  const saved = await api.get(`/allocations/runs/${o[rule].run.id}`);
  const plain = (v: any[]) => v.map((x) => [x.target_id, x.code, Number(x.basis_value), Number(x.ratio), Number(x.amount)]);
  expect(plain(saved.results)).toEqual(plain(p.results));
  expect(sum(saved.run.snapshot.pool)).toBe(1_500_001);
  expect((await call(api, 'DELETE', `/allocations/rules/${rule}`)).body.code).toBe('ALLOCATION_RULE_USED');

  // Ghi thêm chi phí → báo phải chạy lại; lượt đã lưu giữ nguyên
  made.expenses.push(await expense(api, run, cat, null, 300_000));
  o = await items();
  expect([o[rule].changed, o[prod.body.id].changed]).toEqual([true, false]);
  expect(Number(o[rule].run.pool_amount)).toBe(1_500_001);
  const check = (await api.get(`/accounting/periods/${period_id}/checklist`)).checks.find((x: any) => x.key === 'allocation');
  expect([check.ok, check.blocking]).toEqual([false, false]);
  expect(check.detail).toContain(`Kênh E2E ${tag} (số liệu đã đổi)`);

  const old = o[rule].run.id;
  expect((await call(api, 'POST', `/allocations/runs/${old}/reverse`, {})).status).toBe(400);
  expect((await call(api, 'POST', `/allocations/runs/${old}/reverse`, { reason: 'Thêm chi phí' })).status).toBe(200);
  expect((await call(api, 'POST', `/allocations/runs/${old}/reverse`, { reason: 'Lần nữa' })).status).toBe(409);
  o = await items();
  r = await call(api, 'POST', '/allocations/runs', { period_id, items: [item(rule)] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  made.runs = [...made.runs.filter((x) => x !== old), ...r.body.run_ids];
  expect(Number((await items())[rule].run.pool_amount)).toBe(1_800_001);

  // Kỳ đã đóng (nếu stack có): không chạy được
  const closed = (await api.get('/allocations/periods')).items.find((x: { status: string }) => x.status !== 'OPEN');
  if (closed) {
    r = await call(api, 'POST', '/allocations/runs', { period_id: closed.id, items: [item(rule)] });
    expect([r.status, r.body.code]).toEqual([422, 'PERIOD_CLOSED']);
  }
});

test('TC-ALC-03: lãi lỗ sau phân bổ khớp báo cáo Bán hàng, Chi phí, Lãi lỗ; xuất Excel', async ({ api }) => {
  const range = { from: `${month}-01`, to: monthEnd };
  const { totals: expenses } = await api.get('/reports/expense', { ...range, group_by: 'account' });
  const pnl = (await api.get('/reports/pnl', { year: now.getFullYear() })).items;
  const line = (key: string) => Number(pnl.find((x: any) => x.key === key).amounts[now.getMonth()]);
  for (const [target_type, group_by] of [['CHANNEL', 'channel'], ['PRODUCT', 'product']]) {
    const d = await api.get('/allocations/report', { from: month, to: month, target_type, page_size: 500 });
    const { totals: s } = await api.get('/reports/sales', { ...range, group_by });
    expect([d.totals.net_revenue, d.totals.cogs, d.totals.gross_profit].map(Number), target_type)
      .toEqual([s.net_revenue, s.cogs, s.gross_profit].map(Number));
    const m = d.summary;
    expect(Number(m.total_expense), 'khớp báo cáo Chi phí').toBeCloseTo(Number(expenses.amount), 2);
    expect(Number(m.total_expense)).toBeCloseTo(line('selling') + line('admin'), 2);
    expect(Number(m.order_costs) + Number(m.allocated) + Number(m.unallocated)).toBeCloseTo(Number(m.total_expense), 2);
    expect(Number(d.totals.allocated)).toBe(Number(m.allocated));
    if (target_type === 'CHANNEL') {
      expect(Number(d.totals.profit)).toBeCloseTo(
        Number(s.gross_profit) + Number(m.shipping_revenue) - Number(m.order_costs) - Number(m.allocated), 2);
      expect(Number(s.net_revenue) + Number(m.shipping_revenue), 'doanh thu thuần của Lãi lỗ').toBeCloseTo(line('net_revenue'), 2);
    } else {
      expect(d.totals.order_costs).toBeNull();
    }
    const wb = new ExcelJS.Workbook();
    const file = await api.raw('GET', `/allocations/report/export?from=${month}&to=${month}&target_type=${target_type}`);
    expect(file.status()).toBe(200);
    await wb.xlsx.load((await file.body()) as unknown as ArrayBuffer);
    const last = wb.worksheets[0].lastRow!;
    expect(Number(last.getCell(target_type === 'CHANNEL' ? 10 : 8).value)).toBeCloseTo(Number(d.totals.profit), 2);
  }
  for (const bad of [{ from: '2026-13' }, { from: '2099-01' }, { target_type: 'ORDER' }]) {
    const q = new URLSearchParams({ from: month, to: month, target_type: 'CHANNEL', ...bad });
    expect((await api.raw('GET', `/allocations/report?${q}`)).status(), JSON.stringify(bad)).toBe(400);
  }
});

test('TC-ALC-04: không có quyền thì không xem, không chạy được', async ({ run }) => {
  const staff = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  for (const path of ['/allocations/rules', '/allocations/periods', `/allocations/report?from=${month}&to=${month}&target_type=CHANNEL`]) {
    expect((await staff.raw('GET', path)).status(), path).toBe(403);
  }
  expect((await staff.raw('POST', '/allocations/runs', { period_id: 1, items: [] })).status()).toBe(403);
  await staff.dispose();
});

test('TC-ALC-05: giao diện — thêm quy tắc, xem trước, xác nhận, đảo, chạy tất cả, báo cáo', async ({ page, api }) => {
  const vn = (v: string | number) => Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const code = `QTU${tag}`;
  await open(page, '/expenses/allocations');
  await page.getByRole('tab', { name: 'Quy tắc' }).click();
  await click(page, 'Thêm quy tắc');
  let d = dialog(page, 'Thêm quy tắc phân bổ');
  await fill(d, 'Mã quy tắc', code);
  await fill(d, 'Tên quy tắc', `Giao diện ${tag}`);
  await click(d, 'Tạo quy tắc');
  await expect(d.getByText('Chọn ít nhất một danh mục chi phí hoặc bộ phận')).toBeVisible();
  const tree = field(d, 'Danh mục chi phí');
  await tree.locator('xpath=ancestor::*[contains(@class, "ant-select-selector")][1]').click();
  await tree.fill(`PBB${tag}`);
  await page.locator('.ant-select-tree-title').filter({ hasText: `PBB${tag}` }).click();
  await d.locator('.ant-modal-title').click(); // đóng danh sách chọn
  await click(d, 'Tạo quy tắc');
  await expectToast(page, 'Đã tạo quy tắc phân bổ');
  made.rules.push((await api.get('/allocations/rules')).items.find((r: { code: string }) => r.code === code).id);

  await page.getByRole('tab', { name: 'Theo kỳ' }).click();
  // Mã quy tắc còn xuất hiện trong cảnh báo của dòng khác: khớp theo ô Mã
  const line = page.locator('.ant-table-row').filter({ has: page.locator('td:first-child', { hasText: code }) }).first();
  await expect(line).toContainText('Chưa chạy');
  await expect(line).toContainText('500.000');
  // Cảnh báo trùng nguồn phải nhìn thấy ngay, không nằm khuất sau thanh cuộn ngang
  await expect(line.locator('.miho-alloc-warning-item').first()).toBeInViewport({ ratio: 1 });
  await line.getByRole('button', { name: 'Xem trước' }).click();
  d = dialog(page, /Xem trước phân bổ/);
  await expect(d.locator('.ant-table-summary').last()).toContainText('500.000');
  await click(d, 'Xác nhận phân bổ');
  await expectToast(page, 'Đã xác nhận phân bổ chi phí');
  await expect(line).toContainText('Đã phân bổ');

  await line.getByRole('button', { name: 'Xem kết quả' }).click();
  d = dialog(page, /Kết quả phân bổ/);
  await expect(d).toContainText('500.000');
  await click(d, 'Đảo lượt này');
  d = dialog(page, 'Đảo lượt phân bổ');
  await expect(btn(d, 'Xác nhận đảo')).toBeDisabled();
  await d.locator('textarea').fill('Đảo từ giao diện');
  await click(d, 'Xác nhận đảo');
  await expectToast(page, 'Đã đảo lượt phân bổ');
  await expect(line).toContainText('Chưa chạy');
  await expect(page.locator('.miho-alloc-reversed-section')).toContainText('Đảo từ giao diện');

  await page.getByRole('button', { name: /^play|Chạy tất cả/ }).first().click();
  d = dialog(page, `Chạy phân bổ kỳ ${month}`);
  await expect(d.locator('.miho-alloc-batch-list')).toContainText(code);
  await expect(d).toContainText('Cảnh báo trùng nguồn chi phí');
  await d.getByRole('button', { name: /Chạy \d+ quy tắc/ }).click();
  await expectToast(page, /Đã phân bổ thành công/);
  await expect(line).toContainText('Đã phân bổ');
  const o = await api.get(`/allocations/periods/${await periodId(api)}`);
  made.runs.push(...o.items.filter((x: any) => x.run && !made.runs.includes(x.run.id)).map((x: any) => x.run.id));

  await page.getByRole('tab', { name: 'Lãi lỗ sau phân bổ' }).click();
  for (const [label, target_type] of [['Kênh bán', 'CHANNEL'], ['Sản phẩm', 'PRODUCT']]) {
    await page.locator('.ant-segmented-item').filter({ hasText: label }).click();
    const r = await api.get('/allocations/report', { from: month, to: month, target_type });
    for (const v of [r.totals.net_revenue, r.totals.allocated, r.totals.profit]) {
      await expect(page.locator('.ant-table-summary').first()).toContainText(vn(v));
    }
    await expect(page.locator('.miho-alloc-summary-grid')).toContainText(vn(r.summary.unallocated));
  }
  await expect(page.locator('.ant-table-thead').first()).not.toContainText('Chi phí đơn hàng');
  const [file] = await Promise.all([page.waitForEvent('download'), click(page, 'Xuất Excel')]);
  expect(file.suggestedFilename()).toMatch(/^lai-lo-theo-san-pham-.*\.xlsx$/);
});

/** Các spec khác và lượt sau không bị ảnh hưởng: đảo lượt đã chạy, ngừng quy tắc, huỷ chi phí (kể cả khi có ca lỗi). */
test.afterAll(async ({ api }) => {
  for (const id of made.runs) expect((await call(api, 'POST', `/allocations/runs/${id}/reverse`, { reason: 'Dọn E2E' })).status).toBe(200);
  const rules = (await api.get('/allocations/rules')).items.filter((r: { id: number }) => made.rules.includes(r.id));
  for (const r of rules) {
    const res = r.run_count ? await call(api, 'PUT', `/allocations/rules/${r.id}`, { ...r, is_active: false }) : await call(api, 'DELETE', `/allocations/rules/${r.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  for (const id of made.expenses) expect((await call(api, 'POST', `/expenses/${id}/cancel`, { reason: 'Dọn E2E' })).status).toBe(200);
});
