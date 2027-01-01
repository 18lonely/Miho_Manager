import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { USER_PASSWORD } from '../env';
import { click, open, pickIn } from '../ui';

/** Chỉ số vận hành: tự tính lại từ lịch sử từng đơn rồi đối chiếu với báo cáo xử lý đơn & giao hàng, hiệu suất. */

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = new Date();
const range = { from: iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 20)), to: iso(now) };
const inRange = (at: string | null) => !!at && iso(new Date(at)) >= range.from && iso(new Date(at)) <= range.to;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 10_000) / 100 : null);
const near = (got: string | null, want: number | null, tol: number, msg: string) =>
  (want === null ? expect(got, msg).toBeNull() : expect(Math.abs(Number(got) - want), `${msg}: ${got} ~ ${want}`).toBeLessThanOrEqual(tol));

type Order = any;
let cache: Order[] | null = null;
/** Mọi đơn kèm lịch sử (chia lượt để không chạm giới hạn tần suất). */
async function orders(api: Api): Promise<Order[]> {
  if (cache) return cache;
  const rows: Order[] = [];
  for (let page = 1; ; page += 1) {
    const d = await api.get('/sales-orders', { page, page_size: 200 });
    rows.push(...d.items);
    if (rows.length >= d.total || !d.items.length) break;
  }
  const out: Order[] = [];
  for (let i = 0; i < rows.length; i += 10) out.push(...(await Promise.all(rows.slice(i, i + 10).map((r) => api.get(`/sales-orders/${r.id}`)))));
  cache = out;
  return out;
}

/** Tính tay một nhóm: đơn giao xong và lượt thất bại. */
function expected(done: Order[], failed: number) {
  const ms = (s: string) => new Date(s).getTime();
  const stages: number[][] = [[], [], []];
  const totals: number[] = [];
  let [promised, onTime] = [0, 0];
  for (const o of done) {
    const first = (type: string) => o.events.find((e: any) => e.event_type === type && ms(e.created_at) >= ms(o.confirmed_at))?.created_at;
    const marks = [o.confirmed_at, first('SHIP'), first('HANDOVER'), o.delivered_at].map(ms);
    for (let i = 0; i < 3; i += 1) stages[i].push((marks[i + 1] - marks[i]) / 3_600_000);
    totals.push((marks[3] - marks[0]) / 3_600_000);
    if (o.expected_delivery_date) {
      promised += 1;
      if (iso(new Date(o.delivered_at)) <= o.expected_delivery_date) onTime += 1;
    }
  }
  const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
  totals.sort((a, b) => a - b);
  return {
    delivered: done.length, ship_hours: avg(stages[0]), handover_hours: avg(stages[1]), delivery_hours: avg(stages[2]), total_hours: avg(totals),
    p90_hours: totals.length ? totals[Math.ceil(totals.length * 0.9) - 1] : null, on_time_rate: pct(onTime, promised), failed, fail_rate: pct(failed, failed + done.length),
  };
}

function check(row: any, want: ReturnType<typeof expected>, msg: string) {
  expect([row.delivered, row.failed], msg).toEqual([want.delivered, want.failed]);
  for (const k of ['ship_hours', 'handover_hours', 'delivery_hours', 'total_hours', 'p90_hours'] as const) near(row[k], want[k], 0.06, `${msg} ${k}`);
  for (const k of ['on_time_rate', 'fail_rate'] as const) near(row[k], want[k], 0.011, `${msg} ${k}`);
}

test('TC-OPS-01: xử lý đơn — từng nhóm và dòng tổng khớp lịch sử đơn, lượt thất bại đúng đơn vị vận chuyển, Excel', async ({ api }) => {
  test.setTimeout(180_000);
  const list = await orders(api);
  const done = list.filter((o) => inRange(o.delivered_at));
  const fails = list.flatMap((o) => o.events.filter((e: any) => e.event_type === 'FAIL' && inRange(e.created_at)).map((e: any) => {
    const handover = o.events.filter((h: any) => h.event_type === 'HANDOVER' && h.id < e.id).at(-1);
    return { order: o, carrier: handover.changes.carrier_id as number, at: e.created_at as string };
  }));
  expect(done.length && fails.length, 'cần đơn đã giao và lượt thất bại từ các spec trước').toBeTruthy();
  for (const [group_by, ofOrder, ofFail] of [
    ['carrier', (o: Order) => String(o.carrier_id), (f: any) => String(f.carrier)],
    ['warehouse', (o: Order) => String(o.warehouse_id), (f: any) => String(f.order.warehouse_id)],
    ['channel', (o: Order) => String(o.channel_id), (f: any) => String(f.order.channel_id)],
    ['day', (o: Order) => iso(new Date(o.delivered_at)).replaceAll('-', ''), (f: any) => iso(new Date(f.at)).replaceAll('-', '')],
    ['month', (o: Order) => iso(new Date(o.delivered_at)).slice(0, 7).replace('-', ''), (f: any) => iso(new Date(f.at)).slice(0, 7).replace('-', '')],
  ] as [string, (o: Order) => string, (f: any) => string][]) {
    const r = await api.get('/reports/sales/fulfillment', { ...range, group_by, page_size: 200 });
    const keys = new Set([...done.map(ofOrder), ...fails.map(ofFail)]);
    expect(r.page.items.map((x: any) => x.key).sort(), group_by).toEqual([...keys].sort());
    for (const x of r.page.items) check(x, expected(done.filter((o) => ofOrder(o) === x.key), fails.filter((f) => ofFail(f) === x.key).length), `${group_by} ${x.name}`);
    check(r.totals, expected(done, fails.length), `${group_by} tổng`);
  }
  // Lọc theo kho và ĐVVC
  const o = fails[0].order;
  const w = await api.get('/reports/sales/fulfillment', { ...range, group_by: 'carrier', warehouse_id: o.warehouse_id });
  check(w.totals, expected(done.filter((x) => x.warehouse_id === o.warehouse_id), fails.filter((f) => f.order.warehouse_id === o.warehouse_id).length), 'lọc kho');
  const c = await api.get('/reports/sales/fulfillment', { ...range, group_by: 'carrier', carrier_id: fails[0].carrier });
  check(c.totals, expected(done.filter((x) => x.carrier_id === fails[0].carrier), fails.filter((f) => f.carrier === fails[0].carrier).length), 'lọc ĐVVC');
  const file = await api.raw('GET', `/reports/sales/fulfillment/export?from=${range.from}&to=${range.to}&group_by=carrier`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await file.body()) as unknown as ArrayBuffer);
  expect([3, 10].map((i) => Number(wb.worksheets[0].lastRow!.getCell(i).value))).toEqual([done.length, fails.length]);
});

test('TC-OPS-02: hiệu suất — số đơn khớp từng đơn, doanh thu khớp báo cáo Bán hàng, chi phí bộ phận khớp báo cáo Chi phí', async ({ api }) => {
  const list = (await orders(api)).filter((o) => o.status !== 'DRAFT' && !o.source_return_id && inRange(o.order_date));
  const live = list.filter((o) => o.status !== 'CANCELLED');
  const r = await api.get('/reports/sales/staff', { ...range, group_by: 'employee', page_size: 200 });
  for (const x of r.page.items) {
    const mine = live.filter((o) => String(o.salesperson_id) === x.key);
    const value = mine.reduce((s, o) => s + Number(o.total_amount), 0);
    const cancelled = list.filter((o) => String(o.salesperson_id) === x.key && o.status === 'CANCELLED').length;
    expect([x.orders, Number(x.order_value), x.cancelled], x.name).toEqual([mine.length, value, cancelled]);
    near(x.average_order, mine.length ? value / mine.length : null, 0.51, x.name);
    near(x.cancel_rate, pct(cancelled, mine.length + cancelled), 0.011, x.name);
  }
  expect([r.totals.orders, r.totals.cancelled]).toEqual([live.length, list.length - live.length]);
  const overview = (await api.get('/reports/overview', range)).orders;
  expect([r.totals.orders, Number(r.totals.order_value), r.totals.cancelled]).toEqual([Number(overview.count), Number(overview.value), Number(overview.cancelled)]);
  const sales = await api.get('/reports/sales', { ...range, group_by: 'salesperson', page_size: 200 });
  expect([r.totals.net_revenue, r.totals.gross_profit].map(Number)).toEqual([sales.totals.net_revenue, sales.totals.gross_profit].map(Number));
  for (const s of sales.page.items) expect(Number(r.page.items.find((x: any) => x.key === String(s.key)).net_revenue), s.name).toBe(Number(s.net_revenue));

  const d = await api.get('/reports/sales/staff', { ...range, group_by: 'department', page_size: 200 });
  expect([d.totals.orders, Number(d.totals.net_revenue), Number(d.totals.overdue)]).toEqual([r.totals.orders, Number(r.totals.net_revenue), Number(r.totals.overdue)]);
  const cost = await api.get('/reports/expense', { ...range, group_by: 'department', page_size: 200 });
  expect(Number(d.totals.expense)).toBeCloseTo(Number(cost.totals.amount), 2);
  for (const e of cost.page.items) expect(Number(d.page.items.find((x: any) => x.key === e.key).expense), e.name).toBeCloseTo(Number(e.amount), 2);
  expect(r.totals.expense).toBeNull();
  for (const bad of ['group_by=x', 'group_by=employee&from=2027-02-01&to=2027-01-01']) {
    expect((await api.raw('GET', `/reports/sales/staff?from=${range.from}&to=${range.to}&${bad}`)).status(), bad).toBe(400);
  }
});

test('TC-OPS-03: thiếu quyền thì không xem, không xuất được', async ({ run }) => {
  const staff = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  for (const p of ['fulfillment?group_by=carrier', 'fulfillment/export?group_by=carrier', 'staff?group_by=employee', 'staff/export?group_by=employee']) {
    expect((await staff.raw('GET', `/reports/sales/${p}&from=${range.from}&to=${range.to}`)).status(), p).toBe(403);
  }
  await staff.dispose();
});

test('TC-OPS-04: giao diện — hai tab mới khớp API, đổi cách nhóm, xuất Excel; tab Doanh số giữ nguyên', async ({ page, api }) => {
  const vn = (v: string | number) => Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const month = { from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, to: iso(now) };
  const sum = page.locator('.ant-table-summary').first();
  const head = page.locator('.ant-table-thead').first();
  const exportFile = async (name: RegExp) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click(page, 'Xuất Excel')]);
    expect(file.suggestedFilename()).toMatch(name);
  };
  await open(page, '/reports/sales');
  await expect(head).toContainText('Doanh thu thuần');

  await page.getByRole('tab', { name: 'Xử lý đơn & giao hàng' }).click();
  for (const [name, group_by] of [[/^Đơn vị vận chuyển$/, 'carrier'], [/^Kho$/, 'warehouse'], [/^Ngày$/, 'day']] as const) {
    if (group_by !== 'carrier') await pickIn(page, page.getByLabel('Nhóm theo').first(), name, { search: '' });
    const { totals: t } = await api.get('/reports/sales/fulfillment', { ...month, group_by });
    await expect(head.getByText(name).first()).toBeVisible();
    await expect(sum).toContainText(vn(t.delivered));
    await expect(sum).toContainText(`${vn(t.fail_rate)}%`);
  }
  await expect(page.getByText('Tỷ lệ giao thất bại').first()).toBeVisible();
  await exportFile(/^xu-ly-don-giao-hang-.*\.xlsx$/);

  await page.getByRole('tab', { name: 'Hiệu suất nhân viên' }).click();
  for (const [label, group_by] of [['Nhân viên', 'employee'], ['Bộ phận', 'department']]) {
    await page.locator('.ant-segmented-item').filter({ hasText: label }).click();
    const { totals: t } = await api.get('/reports/sales/staff', { ...month, group_by });
    for (const v of [t.order_value, t.net_revenue, t.overdue]) await expect(sum).toContainText(vn(v));
  }
  await expect(head).toContainText('Chi phí / doanh thu');
  await exportFile(/^hieu-suat-ban-hang-.*\.xlsx$/);
});
