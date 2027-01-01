import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { codes } from '../data';
import { USER_INITIAL_PASSWORD, USER_PASSWORD } from '../env';
import { btn, open } from '../ui';

/** Xuất Excel các màn danh sách: số dòng, dòng tổng khớp API danh sách cùng bộ lọc; quyền; nút tải trên từng màn. */

type Params = Record<string, string | number | boolean>;
const query = (p: Params) => new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)])).toString();

async function sheet(api: Api, path: string, params: Params) {
  const res = await api.raw('GET', `${path}?${query(params)}`);
  expect(res.status(), `${path} ${query(params)}: ${res.ok() ? '' : await res.text()}`).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await res.body()) as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  const columns = (ws.getRow(3).values as unknown[]).slice(1).map(String);
  const at = (row: number, column: string) => ws.getRow(row).getCell(columns.indexOf(column) + 1).value;
  const rows = ws.rowCount - 4; // tên, dòng trống, tiêu đề cột, dòng tổng
  return { title: String(ws.getCell(1, 1).value), columns, rows, at, total: (c: string) => Number(at(ws.rowCount, c)) };
}

/** Mọi dòng của danh sách (đi hết các trang). */
async function all(api: Api, path: string, params: Params) {
  const items: any[] = [];
  for (let page = 1; ; page += 1) {
    const r = await api.get(path, { ...params, page, page_size: 200 });
    const p = r.page?.items ? r.page : r;
    items.push(...p.items);
    if (items.length >= p.total || p.items.length === 0) return items;
  }
}

// [đường dẫn danh sách, đường dẫn xuất, tham số, cột mã, trường mã, cột tiền, trường tiền]
const LISTS: [string, string, Params, string, string, string?, string?][] = [
  ['/sales-orders', '/sales-orders/export', {}, 'Mã đơn', 'code', 'Tổng tiền', 'total_amount'],
  ['/purchase-orders', '/purchase-orders/export', {}, 'Số PO', 'code', 'Tổng tiền', 'total_amount'],
  ['/returns', '/returns/export', { return_type: 'CUSTOMER_RETURN' }, 'Số phiếu', 'code', 'Giá trị hàng trả', 'return_amount'],
  ['/returns', '/returns/export', { return_type: 'EXCHANGE' }, 'Số phiếu', 'code', 'Giá trị hàng mới', 'new_goods_amount'],
  ['/returns', '/returns/export', { return_type: 'SUPPLIER_RETURN' }, 'Số phiếu', 'code', 'Giá trị hàng trả', 'return_amount'],
  ['/partners', '/partners/export', { kind: 'customer' }, 'Mã', 'code'],
  ['/partners', '/partners/export', { kind: 'supplier' }, 'Mã', 'code'],
  ['/partners', '/partners/export', { kind: 'collector' }, 'Mã', 'code'],
  ['/products', '/products/export', {}, 'Mã SP', 'code', 'Số SKU', 'variant_count'],
  ['/inventory/balances', '/inventory/balances/export', {}, 'SKU', 'sku', 'Giá trị tồn', 'value'],
  ['/stock-documents', '/stock-documents/export', { kind: 'receipt' }, 'Số phiếu', 'code', 'Giá trị', 'total_value'],
  ['/stock-documents', '/stock-documents/export', { kind: 'issue' }, 'Số phiếu', 'code', 'Giá trị', 'total_value'],
  ['/expenses', '/expenses/export', {}, 'Số phiếu', 'code', 'Tổng tiền', 'total_amount'],
  ['/debts/summary', '/debts/summary/export', { side: 'AR' }, 'Mã', 'code', 'Số dư', 'balance'],
  ['/debts/summary', '/debts/summary/export', { side: 'AP' }, 'Mã', 'code', 'Quá hạn', 'overdue'],
  ['/stock-transfers', '/stock-transfers/export', {}, 'Số phiếu', 'code'],
  ['/damage-reports', '/damage-reports/export', {}, 'Số phiếu', 'code', 'Tổng SL', 'total_qty'],
  ['/stock-counts', '/stock-counts/export', {}, 'Số phiếu', 'code'],
  ['/cod-settlements', '/cod-settlements/export', {}, 'Số phiếu', 'code', 'Thực nhận', 'total_net'],
  ['/landed-costs', '/landed-costs/export', {}, 'Số phiếu', 'code', 'Chưa VAT', 'total_amount'],
];

test('TC-EXL-01: file xuất khớp danh sách — số dòng, dòng đầu / cuối, dòng tổng bỏ phiếu huỷ', async ({ api }) => {
  test.setTimeout(180_000);
  for (const [list, url, params, codeCol, codeField, sumCol, sumField] of LISTS) {
    const name = `${url} ${query(params)}`;
    const [items, x] = [await all(api, list, params), await sheet(api, url, params)];
    expect(items.length, `${name} phải có dữ liệu thử`).toBeGreaterThan(0);
    expect(x.rows, name).toBe(items.length);
    expect(x.at(4, codeCol), name).toBe(items[0][codeField]);
    expect(x.at(3 + items.length, codeCol), name).toBe(items[items.length - 1][codeField]);
    if (sumCol && sumField) {
      const want = items.filter((i) => i.status !== 'CANCELLED').reduce((s, i) => s + Number(i[sumField] ?? 0), 0);
      expect(Math.abs(x.total(sumCol) - want), `${name}: tổng ${sumCol} ${x.total(sumCol)} ~ ${want}`).toBeLessThan(0.01);
    }
  }
  // Phiếu thu chi: thu, chi, chuyển quỹ nằm ở ba cột riêng
  const vouchers = await all(api, '/cash-vouchers', {});
  const x = await sheet(api, '/cash-vouchers/export', {});
  expect(x.rows).toBe(vouchers.length);
  for (const [type, col] of [['RECEIPT', 'Số tiền thu'], ['PAYMENT', 'Số tiền chi'], ['TRANSFER', 'Số tiền chuyển quỹ']]) {
    const want = vouchers.filter((v) => v.voucher_type === type && v.status !== 'CANCELLED').reduce((s, v) => s + Number(v.amount), 0);
    expect(x.total(col), col).toBeCloseTo(want, 2);
  }
});

test('TC-EXL-02: xuất theo đúng bộ lọc, trạng thái ghi tiếng Việt', async ({ api, run }) => {
  const done = await sheet(api, '/sales-orders/export', { status: 'COMPLETED' });
  expect(done.rows).toBe((await api.get('/sales-orders', { status: 'COMPLETED' })).total);
  expect(done.rows).toBeGreaterThan(0);
  expect(done.at(4, 'Trạng thái')).toBe('Hoàn tất');
  const sku = codes(run).sku1d;
  const stock = await sheet(api, '/inventory/balances/export', { q: sku });
  for (let r = 4; r < 4 + stock.rows; r += 1) expect(stock.at(r, 'SKU')).toBe(sku);
  const day = '2001-01-01';
  const empty = await sheet(api, '/cash-vouchers/export', { from: day, to: day });
  expect([empty.rows, empty.title]).toEqual([0, 'Phiếu thu / chi từ 01/01/2001 đến 01/01/2001']);
  expect((await api.raw('GET', '/returns/export?return_type=X')).status()).toBeGreaterThanOrEqual(400);
});

test('TC-EXL-03: không có quyền xuất thì bị chặn; không có quyền xem giá trị thì file không lộ giá', async ({ api, run }) => {
  const perms = ['inventory.stock.view', 'inventory.stock.export', 'inventory.issue.view', 'inventory.issue.export', 'sales.order.view'];
  const suffix = `${run}${Date.now().toString(36)}`.toLowerCase();
  const role = await api.raw('POST', '/admin/roles', { code: `XL${suffix}`.toUpperCase(), name: `Xuất file ${suffix}`, data_scope: 'ALL', permissions: perms });
  expect(role.ok(), await role.text()).toBe(true);
  const user = await api.raw('POST', '/admin/users', {
    username: `e2e.xuat.${suffix}`, full_name: 'Người xuất file', password: USER_INITIAL_PASSWORD, role_ids: [(await role.json()).id],
  });
  expect(user.ok(), await user.text()).toBe(true);
  const first = await Api.login(`e2e.xuat.${suffix}`, USER_INITIAL_PASSWORD);
  const changed = await first.raw('POST', '/auth/change-password', { current_password: USER_INITIAL_PASSWORD, new_password: USER_PASSWORD });
  expect(changed.ok(), await changed.text()).toBe(true);
  await first.dispose();
  const ctx = await Api.login(`e2e.xuat.${suffix}`, USER_PASSWORD);
  try {
    expect((await ctx.raw('GET', '/sales-orders/export')).status()).toBe(403);
    expect((await ctx.raw('GET', '/stock-documents/export?kind=receipt')).status()).toBe(403);
    const stock = await sheet(ctx, '/inventory/balances/export', {});
    expect(stock.rows).toBeGreaterThan(0);
    expect([stock.at(4, 'Đơn giá tồn'), stock.at(4, 'Giá trị tồn')]).toEqual([null, null]);
    expect((await sheet(ctx, '/stock-documents/export', { kind: 'issue' })).at(4, 'Giá trị')).toBeNull();
  } finally {
    await ctx.dispose();
  }
});

const now = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
const month = { from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, to: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` };

/** Mọi dòng của sổ phân trang bằng con trỏ. */
async function book(api: Api, path: string, params: Params, id: string) {
  const items: any[] = [];
  let page = await api.get(path, { ...params, page_size: 500 });
  for (;;) {
    items.push(...page.items);
    if (!page.next_cursor) return { ...page, items };
    page = await api.get(path, { ...params, page_size: 500, after: items[items.length - 1][id] });
  }
}

test('TC-EXL-05: sổ kế toán, sổ quỹ — đủ dòng, số dư đầu / cuối kỳ và cộng phát sinh khớp màn hình', async ({ api }) => {
  test.setTimeout(120_000);
  const accounts = (await api.get('/accounting/accounts')).items as any[];
  for (const code of ['131', '1561', '511']) {
    const account_id = accounts.find((a) => a.code === code).id;
    const b = await book(api, '/accounting/ledger', { account_id, ...month }, 'line_id');
    const x = await sheet(api, '/accounting/ledger/export', { account_id, ...month });
    expect(b.items.length, code).toBeGreaterThan(0);
    expect(x.rows, code).toBe(b.items.length + 1); // thêm dòng số dư đầu kỳ
    expect(x.at(4, 'Diễn giải')).toBe('Số dư đầu kỳ');
    expect(Number(x.at(4, 'Số dư (Nợ - Có)'))).toBeCloseTo(Number(b.opening), 2);
    expect(Number(x.at(4 + b.items.length, 'Số dư (Nợ - Có)'))).toBeCloseTo(Number(b.closing), 2);
    expect([x.total('Nợ'), x.total('Có'), x.total('Số dư (Nợ - Có)')]).toEqual([Number(b.debit), Number(b.credit), Number(b.closing)]);
  }
  const tb = await api.get('/accounting/trial-balance', month);
  const t = await sheet(api, '/accounting/trial-balance/export', month);
  expect(t.rows).toBe(tb.items.length);
  expect([t.total('Phát sinh Nợ'), t.total('Phát sinh Có'), t.total('Cuối kỳ Nợ')]).toEqual([Number(tb.total.debit), Number(tb.total.credit), Number(tb.total.closing_debit)]);
  expect(t.total('Phát sinh Nợ')).toBe(t.total('Phát sinh Có'));

  const j = await api.get('/accounting/journal', { ...month, page_size: 1 });
  const nkc = await sheet(api, '/accounting/journal/export', month);
  expect([nkc.total('Nợ'), nkc.total('Có')]).toEqual([Number(j.total_debit), Number(j.total_credit)]);
  const codes131 = await sheet(api, '/accounting/journal/export', { ...month, account_id: accounts.find((a) => a.code === '131').id });
  expect(codes131.rows).toBeLessThan(nkc.rows);

  const cash = (await api.get('/cash-accounts')).items as any[];
  for (const account of cash.slice(0, 3)) {
    const b = await book(api, `/cash-accounts/${account.id}/book`, month, 'id');
    const x = await sheet(api, `/cash-accounts/${account.id}/book/export`, month);
    expect(x.rows, account.code).toBe(b.items.length + 1);
    expect([x.total('Thu'), x.total('Chi'), x.total('Tồn quỹ')]).toEqual([Number(b.total_in), Number(b.total_out), Number(b.closing)]);
    expect(Number(x.at(3 + x.rows, 'Tồn quỹ'))).toBeCloseTo(Number(b.closing), 2);
  }
  expect((await api.raw('GET', '/accounting/ledger/export?account_id=999999&from=2026-01-01&to=2026-01-31')).status()).toBe(404);
});

test('TC-EXL-06: bảng giá theo dòng giá, bảng lương theo nhân viên, nhật ký hoạt động', async ({ api }) => {
  const lists = await all(api, '/price-lists', {});
  const prices = await sheet(api, '/price-lists/export', {});
  expect(prices.rows).toBe(lists.reduce((s, l) => s + Math.max(1, Number(l.item_count)), 0));
  const payrolls = await all(api, '/payrolls', {});
  const pay = await sheet(api, '/payrolls/export', {});
  expect(pay.rows).toBe(payrolls.reduce((s, p) => s + Number(p.employees), 0));
  expect(pay.total('Thực lĩnh')).toBeCloseTo(payrolls.filter((p) => p.status !== 'CANCELLED').reduce((s, p) => s + Number(p.total_net), 0), 2);
  const day = month.to;
  const log = await sheet(api, '/monitor/activity/export', { from: day, to: day, action: 'LOCK' });
  const first = await api.get('/monitor/activity', { from: day, to: day, action: 'LOCK', page_size: 200 });
  if (!first.next_cursor) expect(log.rows).toBe(first.items.length);
  if (log.rows) expect(log.at(4, 'Thao tác')).toBe('Khoá');
});

const SCREENS: [string, RegExp][] = [
  ['/sales/orders', /^don-ban-hang/], ['/sales/returns', /^khach-tra-hang/], ['/sales/exchanges', /^khach-doi-hang/],
  ['/purchase/returns', /^tra-hang-ncc/], ['/purchase/orders', /^don-mua-hang/], ['/partners/customers', /^khach-hang/],
  ['/partners/suppliers', /^nha-cung-cap/], ['/partners/collectors', /^dvvc-san-thu-ho/], ['/products/list', /^san-pham/],
  ['/inventory/stock', /^ton-kho/], ['/inventory/receipts', /^phieu-nhap-kho/], ['/inventory/issues', /^phieu-xuat-kho/],
  ['/cash/vouchers', /^phieu-thu-chi/], ['/expenses/list', /^chi-phi-hoat-dong/],
  ['/debts/receivable', /^cong-no-phai-thu/], ['/debts/payable', /^cong-no-phai-tra/],
  ['/inventory/transfers', /^chuyen-kho/], ['/inventory/damages', /^hang-loi/], ['/inventory/counts', /^kiem-ke/],
  ['/sales/cod', /^doi-soat-cod/], ['/sales/price-lists', /^bang-gia/], ['/purchase/landed-costs', /^chi-phi-mua-hang/],
  ['/expenses/payrolls', /^bang-luong/], ['/accounting/journal', /^so-nhat-ky-chung/], ['/reports/ledger', /^can-doi-phat-sinh/],
  ['/cash/book', /^so-quy/],
];

test('TC-EXL-04: nút Xuất Excel tải đúng file trên 26 màn, không tràn ngang ở 390px', async ({ page }) => {
  test.setTimeout(240_000);
  for (const [path, file] of SCREENS) {
    await open(page, path);
    const button = btn(page, 'Xuất Excel').first();
    await expect(button, path).toBeVisible();
    const [download, request] = await Promise.all([
      page.waitForEvent('download'),
      page.waitForRequest((r) => r.url().includes('/export')),
      button.click(),
    ]);
    expect(download.suggestedFilename(), path).toMatch(file);
    expect(new URL(request.url()).searchParams.has('page'), `${path} không gửi số trang`).toBe(false);
  }
  await open(page, '/monitor/activity');
  await expect(btn(page, 'Xuất Excel')).toBeVisible();
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    for (const [path] of SCREENS) {
      await open(page, path);
      await expect(btn(page, 'Xuất Excel').first(), path).toBeVisible();
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, `${path} tràn ngang`).toBeLessThanOrEqual(0);
    }
  } finally {
    await page.setViewportSize(size);
  }
});
