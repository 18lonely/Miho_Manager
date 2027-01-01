import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { codes } from '../data';
import { USER_PASSWORD } from '../env';
import { click, open, pickIn } from '../ui';

/** Chỉ số tồn kho (ABC, vòng quay, hàng lâu không bán) và công nợ (DSO / DPO): đối chiếu với cách tính tay từ báo cáo khác. */

const pad = (n: number) => String(n).padStart(2, '0');
const now = new Date();
const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const N = now.getDate();
const range = { from: `${month}-01`, to: `${month}-${pad(N)}` };
const day = (i: number) => `${month}-${pad(i)}`;
const near = (a: unknown, b: number, tol = 0.02, msg = '') => expect(Math.abs(Number(a) - b), `${msg}: ${a} ~ ${b}`).toBeLessThanOrEqual(tol);
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

async function lastRow(api: Api, path: string) {
  const file = await api.raw('GET', path);
  expect(file.status(), path).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await file.body()) as unknown as ArrayBuffer);
  return wb.worksheets[0].lastRow!;
}

test('TC-MET-01: tồn kho — bình quân khớp tồn cuối từng ngày, ABC và tổng khớp báo cáo Bán hàng / Xuất nhập tồn', async ({ api }) => {
  const a = await api.get('/reports/inventory/analysis', { ...range, page_size: 200 });
  expect([a.days, a.to]).toEqual([N, range.to]);
  const { totals: sales } = await api.get('/reports/sales', { ...range, group_by: 'product' });
  near(a.totals.net_revenue, Number(sales.net_revenue), 0.01, 'doanh thu');
  near(a.totals.cogs, Number(sales.cogs), 0.01, 'giá vốn');
  const daily = await Promise.all(Array.from({ length: N }, (_, i) =>
    api.get('/reports/inventory', { from: day(i + 1), to: day(i + 1), page_size: 1 }).then((r) => Number(r.totals.closing_value))));
  near(a.totals.closing_value, daily[N - 1], 0.01, 'tồn cuối');
  const average = daily.reduce((s, v) => s + v, 0) / N;
  near(a.totals.average_value, average, 1, 'tồn bình quân');
  near(a.totals.turnover, round(Number(sales.cogs) / average, 2), 0.011, 'vòng quay');
  near(a.totals.days_of_stock, round((average * N) / Number(sales.cogs), 1), 0.11, 'số ngày tồn');

  // ABC: đi hết danh sách theo doanh thu, tự xếp lại
  const items: any[] = [];
  for (let page = 1; items.length < a.page.total; page += 1) {
    items.push(...(await api.get('/reports/inventory/analysis', { ...range, page, page_size: 200 })).page.items);
  }
  const positive = items.filter((x) => Number(x.net_revenue) > 0);
  const total = positive.reduce((s, x) => s + Number(x.net_revenue), 0);
  let running = 0;
  for (const x of positive) {
    const before = (running * 100) / total;
    expect(x.abc, `${x.sku} luỹ kế trước ${before}`).toBe(before < 80 - 1e-9 ? 'A' : before < 95 - 1e-9 ? 'B' : 'C');
    running += Number(x.net_revenue);
  }
  for (const x of items.filter((i) => Number(i.sold_qty) === 0 && Number(i.net_revenue) === 0)) expect(x.abc, x.sku).toBe('N');
  for (const c of a.classes) {
    const rows = items.filter((x) => x.abc === c.abc);
    expect(c.count, c.abc).toBe(rows.length);
    near(c.closing_value, rows.reduce((s, x) => s + Number(x.closing_value), 0), 0.01, c.abc);
  }
});

test('TC-MET-02: tồn kho — lọc không đổi nhóm ABC, hàng lâu không bán, sắp xếp, xuất Excel, dữ liệu sai', async ({ api, run }) => {
  const get = (extra: Record<string, string | number>) => api.get('/reports/inventory/analysis', { ...range, page_size: 200, ...extra });
  const all = await get({});
  const sku = codes(run).sku1d;
  const one = await get({ q: sku.toLowerCase() });
  expect(one.page.items.map((x: any) => x.sku)).toEqual([sku]);
  const same = all.page.items.find((x: any) => x.sku === sku);
  if (same) expect(one.page.items[0]).toEqual(same);
  expect(one.classes).toEqual(all.classes);

  const n = await get({ abc: 'N' });
  expect(n.page.items.every((x: any) => x.abc === 'N')).toBe(true);
  expect(n.page.total).toBe(all.classes.find((c: any) => c.abc === 'N').count);
  const idle = await get({ idle_from: 1, sort: 'idle_days' });
  const days = idle.page.items.map((x: any) => x.idle_days);
  expect(days.every((d: number) => d >= 1)).toBe(true);
  expect(days).toEqual([...days].sort((a, b) => b - a));
  const byValue = (await get({ sort: 'closing_value' })).page.items.map((x: any) => Number(x.closing_value));
  expect(byValue).toEqual([...byValue].sort((a, b) => b - a));

  const last = await lastRow(api, `/reports/inventory/analysis/export?from=${range.from}&to=${range.to}`);
  near(last.getCell(14).value, Number(all.totals.closing_value), 0.01, 'Excel');
  // Ngày kết thúc ở tương lai: chỉ tính tới hôm nay
  const future = await api.get('/reports/inventory/analysis', { from: range.from, to: '2099-12-31', page_size: 200 });
  expect([future.to, future.totals]).toEqual([range.to, all.totals]);
  for (const bad of ['abc=X', 'sort=x', 'from=2099-01-01&to=2099-01-02']) {
    const q = bad.startsWith('from') ? bad : `from=${range.from}&to=${range.to}&${bad}`;
    expect((await api.raw('GET', `/reports/inventory/analysis?${q}`)).status(), bad).toBe(400);
  }
});

test('TC-MET-03: công nợ — DSO / DPO khớp tính tay từ sổ chi tiết, tổng khớp báo cáo Công nợ', async ({ api, run }) => {
  const c = codes(run);
  const flows = {
    AR: ['SALES_ORDER', 'CUSTOMER_RETURN', 'EXCHANGE'],
    AP: ['STOCK_RECEIPT', 'LANDED_COST', 'SUPPLIER_RETURN', 'ORDER_COST', 'EXPENSE'],
  };
  for (const [side, code, kind] of [['AR', c.kh2, 'customer'], ['AP', c.ncc1, 'supplier']] as const) {
    const id = (await api.get('/partners', { kind, q: code })).items.find((p: any) => p.code === code).id;
    const ledger = await api.get('/debts/ledger', { side, partner_id: id, ...range, page_size: 500 });
    const sign = side === 'AR' ? 1 : -1;
    const net = (x: any) => sign * (Number(x.debit) - Number(x.credit));
    let [sum, flow] = [0, 0];
    for (let i = 1; i <= N; i += 1) {
      const upto = ledger.items.filter((x: any) => x.doc_date <= day(i)).reduce((s: number, x: any) => s + net(x), 0);
      sum += Math.max(0, Number(ledger.opening) + upto);
    }
    for (const x of ledger.items) if ((flows[side] as string[]).includes(x.doc_type)) flow += net(x);
    const t = await api.get('/reports/debt/turnover', { side, ...range, q: code, page_size: 200 });
    const r = t.page.items.find((x: any) => x.partner_id === id);
    expect([Number(r.opening), Number(r.closing), Number(r.flow)], side).toEqual([Number(ledger.opening), Number(ledger.closing), round(flow, 2)]);
    near(r.average, sum / N, 0.01, `${side} bình quân`);
    if (flow > 0) near(r.days, round(sum / flow, 1), 0.11, `${side} số ngày`);
    else expect(r.days).toBeNull();

    const all = await api.get('/reports/debt/turnover', { side, ...range, page_size: 200 });
    const { totals } = await api.get('/reports/debt', { side, ...range });
    expect([all.totals.opening, all.totals.closing].map(Number), side).toEqual([totals.opening, totals.closing].map(Number));
    if (Number(all.totals.flow) > 0) near(all.totals.days, round((Number(all.totals.average) * N) / Number(all.totals.flow), 1), 0.11, side);
    const last = await lastRow(api, `/reports/debt/turnover/export?side=${side}&from=${range.from}&to=${range.to}`);
    near(last.getCell(8).value, Number(all.totals.closing), 0.01, 'Excel');
  }
  expect((await api.raw('GET', `/reports/debt/turnover?side=XX&from=${range.from}&to=${range.to}`)).status()).toBe(400);
});

test('TC-MET-04: thiếu quyền thì không xem được', async ({ run }) => {
  const staff = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  for (const path of ['inventory/analysis?', 'inventory/analysis/export?', 'debt/turnover?side=AR&']) {
    expect((await staff.raw('GET', `/reports/${path}from=${range.from}&to=${range.to}`)).status(), path).toBe(403);
  }
  await staff.dispose();
});

test('TC-MET-05: giao diện — hai tab chỉ số khớp API, lọc theo thẻ nhóm, sắp xếp, đổi phía công nợ, xuất Excel', async ({ page, api }) => {
  const vn = (v: string | number) => Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const sum = page.locator('.ant-table-summary').first();
  const exportFile = async (name: RegExp) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click(page, 'Xuất Excel')]);
    expect(file.suggestedFilename()).toMatch(name);
  };
  await open(page, '/reports/inventory');
  await page.getByRole('tab', { name: 'Vòng quay & ABC' }).click();
  const a = await api.get('/reports/inventory/analysis', range);
  for (const v of [a.totals.net_revenue, a.totals.average_value, a.totals.days_of_stock]) await expect(sum).toContainText(vn(v));
  const c = a.classes.find((x: any) => x.abc === 'N');
  const cardN = page.locator('.miho-abc-card').filter({ hasText: 'Không bán trong kỳ' });
  await expect(cardN).toContainText(`${c.count} SKU`);
  await cardN.click();
  await expect(cardN).toHaveAttribute('aria-pressed', 'true');
  await expect(sum).toContainText(vn((await api.get('/reports/inventory/analysis', { ...range, abc: 'N' })).totals.closing_value));
  await expect(page.locator('.ant-table-tbody .miho-abc-pill').filter({ hasNotText: 'Không bán' })).toHaveCount(0);
  await cardN.click();
  await pickIn(page, page.getByLabel('Sắp xếp theo'), /giá trị tồn/, { search: '' });
  const top = (await api.get('/reports/inventory/analysis', { ...range, sort: 'closing_value' })).page.items[0];
  await expect(page.locator('.ant-table-row').first()).toContainText(top.sku);
  await exportFile(/^chi-so-ton-kho-.*\.xlsx$/);

  await open(page, '/reports/debt');
  await page.getByRole('tab', { name: 'Số ngày thu / trả tiền' }).click();
  for (const [label, side, name] of [['Phải thu', 'AR', 'DSO'], ['Phải trả', 'AP', 'DPO']]) {
    await page.locator('.ant-segmented-item').filter({ hasText: label }).click();
    const { totals: t } = await api.get('/reports/debt/turnover', { ...range, side });
    const lead = page.locator('.miho-report-stat-card--lead');
    await expect(lead).toContainText(name);
    await expect(lead).toContainText(t.days == null ? '—' : `${vn(t.days)} ngày`);
    for (const v of [t.flow, t.average, t.closing]) await expect(sum).toContainText(vn(v));
  }
  await exportFile(/^so-ngay-tra-tien-.*\.xlsx$/);
});
