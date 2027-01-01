import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { click, open, pickIn } from '../ui';

/** So sánh kỳ trước / cùng kỳ năm trước: số kỳ trước phải đúng bằng chính báo cáo đó chạy cho khoảng ngày so sánh. */

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = new Date();
/** Kỳ 7 ngày tới hôm nay và kỳ liền trước nó tính bằng tay. */
const ago = (n: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
const range = { from: ago(6), to: ago(0) };
const before = range.from.endsWith('-01') ? null : { from: ago(13), to: ago(7) };
const pct = (a: number, b: number) => (b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 1000) / 10);
const same = (got: string | null, want: number | null, msg: string) =>
  (want === null ? expect(got, msg).toBeNull() : expect(Math.abs(Number(got) - want), `${msg}: ${got} ~ ${want}`).toBeLessThanOrEqual(0.051));

async function all(api: Api, path: string, params: Record<string, string>) {
  const first = await api.get(path, { ...params, page_size: 200 });
  const items = [...first.page.items];
  for (let page = 2; items.length < first.page.total; page += 1) items.push(...(await api.get(path, { ...params, page, page_size: 200 })).page.items);
  return { ...first, items };
}

const REPORTS: { path: string; groups: [string, boolean][]; cols: [string, string][] }[] = [
  { path: '/reports/sales', groups: [['product', true], ['channel', true], ['day', false]], cols: [['net_revenue', 'net_revenue_change'], ['gross_profit', 'gross_profit_change']] },
  { path: '/reports/cash', groups: [['account', true], ['type', true], ['month', false]], cols: [['receipts', 'receipts_change'], ['payments', 'payments_change']] },
  { path: '/reports/expense', groups: [['category', true], ['account', true], ['month', false]], cols: [['amount', 'change']] },
];

/** Khoảng ngày mà cả kỳ này và kỳ liền trước đều có phát sinh (theo dữ liệu đang có); không có thì trả null. */
async function busyRange(api: Api, path: string, col: string, change: string) {
  for (const len of [1, 2, 3, 5, 7, 10, 14, 15, 17, 18]) {
    for (let end = 0; end < 20; end += 1) {
      const range = { from: ago(end + len - 1), to: ago(end) };
      const { totals: t } = await api.get(path, { ...range, group_by: 'month', compare: 'previous', page_size: 1 });
      if (Number(t[col]) && Number(t.previous[col]) && Number(t.previous[change])) return range;
    }
  }
  return null;
}

test('TC-CMP-00: hai kỳ đều có số — từng nhóm và tổng ghép đúng, không so với số 0', async ({ api }) => {
  for (const r of REPORTS) {
    const [col, change] = r.cols[0];
    const busy = await busyRange(api, r.path, col, change);
    if (!busy) {
      test.info().annotations.push({ type: 'bỏ qua', description: `${r.path}: stack mới, chưa có hai kỳ cùng phát sinh` });
      continue;
    }
    for (const [group_by] of r.groups.filter((g) => g[1])) {
      const d = await all(api, r.path, { ...busy, group_by, compare: 'previous' });
      const old = await all(api, r.path, { ...d.compare, group_by });
      for (const [c, ch] of r.cols) {
        const was = new Map<unknown, number>(old.items.map((x: any) => [x.key, Number(x[c])]));
        expect(Number(d.totals.previous[c]), `${r.path} ${group_by}`).toBe(Number(old.totals[c]));
        for (const x of d.items) {
          expect(Number(x.previous[c]), `${group_by} ${x.name}`).toBe(was.get(x.key) ?? 0);
          same(x.previous[ch], pct(Number(x[c]), was.get(x.key) ?? 0), `${group_by} ${x.name}`);
        }
        expect(d.items.reduce((t: number, x: any) => t + Number(x.previous[c]), 0), `${r.path} ${group_by} ${c}`).toBeCloseTo(Number(old.totals[c]), 2);
      }
      test.info().annotations.push({ type: 'kỳ', description: `${r.path} ${group_by} ${busy.from}..${busy.to}: ${d.totals[col]} / ${d.totals.previous[col]}, ${d.items.filter((x: any) => Number(x.previous[col])).length} nhóm có số kỳ trước` });
    }
  }
});

for (const r of REPORTS) {
  test(`TC-CMP-01 ${r.path}: từng dòng, dòng tổng và Excel khớp báo cáo của kỳ so sánh`, async ({ api }) => {
    for (const [group_by, perRow] of r.groups) {
      const plain = await all(api, r.path, { ...range, group_by });
      expect([plain.compare, plain.totals.previous]).toEqual([null, null]);
      for (const compare of ['previous', 'last_year']) {
        const d = await all(api, r.path, { ...range, group_by, compare });
        if (compare === 'previous' && before) expect(d.compare).toEqual(before);
        const old = await all(api, r.path, { ...d.compare, group_by });
        // Số kỳ này không đổi khi bật so sánh
        for (const [col] of r.cols) expect(Number(d.totals[col])).toBe(Number(plain.totals[col]));
        for (const [col, change] of r.cols) {
          const msg = `${group_by} ${compare} ${col}`;
          expect(Number(d.totals.previous[col]), msg).toBe(Number(old.totals[col]));
          same(d.totals.previous[change], pct(Number(d.totals[col]), Number(old.totals[col])), msg);
          if (!perRow) {
            expect(d.items.every((x: any) => x.previous === null), msg).toBe(true);
            continue;
          }
          const was = new Map<unknown, number>(old.items.map((x: any) => [x.key, Number(x[col])]));
          for (const x of d.items) {
            expect(Number(x.previous[col]), `${msg} ${x.name}`).toBe(was.get(x.key) ?? 0);
            same(x.previous[change], pct(Number(x[col]), was.get(x.key) ?? 0), `${msg} ${x.name}`);
          }
          const sum = d.items.reduce((s: number, x: any) => s + Number(x.previous[col]), 0);
          expect(sum, `${msg}: nhóm chỉ có ở kỳ trước vẫn có dòng`).toBeCloseTo(Number(old.totals[col]), 2);
        }
      }
    }
    const [group_by] = r.groups[0];
    const book = async (extra: string) => {
      const file = await api.raw('GET', `${r.path}/export?from=${range.from}&to=${range.to}&group_by=${group_by}${extra}`);
      expect(file.status()).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await file.body()) as unknown as ArrayBuffer);
      return wb.worksheets[0];
    };
    const [a, b] = [await book(''), await book('&compare=previous')];
    expect(b.getCell('A1').text).toContain('so với từ');
    expect(b.getRow(3).cellCount - a.getRow(3).cellCount).toBe(r.cols.length * 2);
    const d = await api.get(r.path, { ...range, group_by, compare: 'previous' });
    expect(Number(b.lastRow!.getCell(a.getRow(3).cellCount + 1).value)).toBeCloseTo(Number(d.totals.previous[r.cols[0][0]]), 2);
    expect((await api.raw('GET', `${r.path}?from=${range.from}&to=${range.to}&group_by=${group_by}&compare=x`)).status()).toBe(400);
  });
}

test('TC-CMP-02: Tổng quan và Lãi lỗ — số so sánh khớp chính báo cáo của kỳ đó', async ({ api }) => {
  const plain = await api.get('/reports/overview', range);
  expect([plain.compare, plain.previous]).toEqual([null, undefined]);
  for (const compare of ['previous', 'last_year']) {
    const d = await api.get('/reports/overview', { ...range, compare });
    const old = await api.get('/reports/overview', d.compare);
    expect(d.previous, compare).toEqual({ profit: old.profit, orders: old.orders });
    expect([d.profit, d.orders]).toEqual([plain.profit, plain.orders]);
  }

  // Xem năm trước của stack: dữ liệu 2026 đem so cho năm 2027 (hoặc năm hiện tại so với năm liền trước)
  const year = now.getFullYear();
  const p = await api.get('/reports/pnl', { year, compare: true });
  expect(p.compare).toEqual({ from: `${year - 1}-01-01`, to: iso(new Date(year - 1, now.getMonth(), now.getDate())) });
  const base = await api.get('/reports/pnl', { year });
  expect(base.items.every((x: any) => x.previous === null)).toBe(true);
  for (const x of base.items) expect(p.items.find((y: any) => y.key === x.key).amounts, x.key).toEqual(x.amounts);
  const before = (await api.get('/reports/overview', p.compare)).profit;
  for (const key of ['net_revenue', 'gross_profit', 'profit_before_tax', 'cogs']) {
    const row = p.items.find((x: any) => x.key === key);
    expect(Number(row.previous), key).toBe(Number(before[key]));
    same(row.change, pct(Number(row.amounts[12]), Number(before[key])), key);
  }
  // Năm đã qua: so trọn năm
  expect((await api.get('/reports/pnl', { year: year - 1, compare: true })).compare).toEqual({ from: `${year - 2}-01-01`, to: `${year - 2}-12-31` });
});

test('TC-CMP-03: giao diện — mặc định không so sánh; bật thì hiện cột, khoảng ngày, dòng tổng; xuất Excel kèm so sánh', async ({ page, api }) => {
  const vn = (v: string | number) => Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const vnDate = (d: string) => d.split('-').reverse().join('/');
  const change = (v: string | null) => (v === null ? '' : Number(v) === 0 ? '0%' : `${Number(v) > 0 ? '+' : '−'}${Math.abs(Number(v)).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`);
  const thisMonth = { from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, to: iso(now) };
  const compareTo = (name: RegExp) => pickIn(page, page.getByLabel('So sánh', { exact: true }), name, { search: '' });
  const head = page.locator('.ant-table-thead').first();
  const sum = page.locator('.ant-table-summary').first();

  for (const [path, col, prevCol, title] of [
    ['/reports/sales', 'net_revenue', 'net_revenue_change', 'DT thuần'], ['/reports/cash', 'receipts', 'receipts_change', 'Thu'], ['/reports/expense', 'amount', 'change', ''],
  ]) {
    await open(page, path);
    await expect(head).not.toContainText('Tăng / giảm');
    for (const [name, compare, word] of [[/So với kỳ trước/, 'previous', 'kỳ trước'], [/Cùng kỳ năm trước/, 'last_year', 'năm trước']] as const) {
      await compareTo(name);
      const group_by = path === '/reports/sales' ? 'product' : path === '/reports/cash' ? 'day' : 'category';
      const d = await api.get(path, { ...thisMonth, group_by, compare });
      await expect(page.locator('.miho-report-compare-note')).toContainText(`So với ${vnDate(d.compare.from)} – ${vnDate(d.compare.to)}`);
      await expect(head).toContainText(new RegExp(`${title} ?${word}`, 'i'));
      if (path === '/reports/sales') await expect(head.getByText('Tăng / giảm').first()).toBeInViewport({ ratio: 1 });
      if (d.page.total) {
        await expect(sum).toContainText(vn(d.totals.previous[col]));
        await expect(sum).toContainText(change(d.totals.previous[prevCol]));
      }
    }
    const [req] = await Promise.all([page.waitForRequest(/\/export\?/), page.waitForEvent('download'), click(page, 'Xuất Excel')]);
    expect(req.url()).toContain('compare=last_year');
    await compareTo(/Không so sánh/);
    await expect(head).not.toContainText('Tăng / giảm');
  }

  await open(page, '/');
  await compareTo(/So với kỳ trước/);
  const o = await api.get('/reports/overview', { ...thisMonth, compare: 'previous' });
  const kpi = page.locator('.miho-kpi-card').filter({ hasText: 'Doanh thu thuần' });
  await expect(kpi.locator('.miho-kpi-compare')).toContainText(vn(o.previous.profit.net_revenue));

  await open(page, '/reports/profit');
  await expect(head).not.toContainText('Năm trước');
  await page.getByText('So với năm trước').click();
  const pnl = await api.get('/reports/pnl', { year: now.getFullYear(), compare: true });
  await expect(head).toContainText('Năm trước');
  const revenue = pnl.items.find((x: any) => x.key === 'net_revenue');
  const line = page.locator('.ant-table-row').filter({ hasText: revenue.label });
  if (Number(revenue.previous)) await expect(line).toContainText(vn(revenue.previous));
  await expect(line).toContainText(change(revenue.change));
});
