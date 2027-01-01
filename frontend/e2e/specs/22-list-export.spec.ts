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

const SCREENS: [string, RegExp][] = [
  ['/sales/orders', /^don-ban-hang/], ['/sales/returns', /^khach-tra-hang/], ['/sales/exchanges', /^khach-doi-hang/],
  ['/purchase/returns', /^tra-hang-ncc/], ['/purchase/orders', /^don-mua-hang/], ['/partners/customers', /^khach-hang/],
  ['/partners/suppliers', /^nha-cung-cap/], ['/partners/collectors', /^dvvc-san-thu-ho/], ['/products/list', /^san-pham/],
  ['/inventory/stock', /^ton-kho/], ['/inventory/receipts', /^phieu-nhap-kho/], ['/inventory/issues', /^phieu-xuat-kho/],
  ['/cash/vouchers', /^phieu-thu-chi/], ['/expenses/list', /^chi-phi-hoat-dong/],
  ['/debts/receivable', /^cong-no-phai-thu/], ['/debts/payable', /^cong-no-phai-tra/],
];

test('TC-EXL-04: nút Xuất Excel tải đúng file trên 16 màn, không tràn ngang ở 390px', async ({ page }) => {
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
