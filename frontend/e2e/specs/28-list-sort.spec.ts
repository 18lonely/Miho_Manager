import type { Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { USER_PASSWORD } from '../env';
import { btn, click, dialog, fill, open } from '../ui';

/** Sắp xếp theo cột ở các màn danh sách. */

type Params = Record<string, string | number | boolean>;

// [đường dẫn màn, khoá màn, API danh sách, tham số]
const PAGES: [string, string, string, Params][] = [
  ['/sales/orders', 'sales-orders', '/sales-orders', {}],
  ['/purchase/orders', 'purchase-orders', '/purchase-orders', {}],
  ['/sales/returns', 'returns-customer', '/returns', { return_type: 'CUSTOMER_RETURN' }],
  ['/sales/exchanges', 'returns-exchange', '/returns', { return_type: 'EXCHANGE' }],
  ['/purchase/returns', 'returns-supplier', '/returns', { return_type: 'SUPPLIER_RETURN' }],
  ['/partners/customers', 'partners-customer', '/partners', { kind: 'customer' }],
  ['/partners/suppliers', 'partners-supplier', '/partners', { kind: 'supplier' }],
  ['/products/list', 'products', '/products', {}],
  ['/inventory/receipts', 'stock-documents-receipt', '/stock-documents', { kind: 'receipt' }],
  ['/inventory/issues', 'stock-documents-issue', '/stock-documents', { kind: 'issue' }],
  ['/inventory/stock', 'stock-balances', '/inventory/balances', {}],
  ['/inventory/transfers', 'stock-transfers', '/stock-transfers', {}],
  ['/inventory/counts', 'stock-counts', '/stock-counts', {}],
  ['/inventory/damages', 'damage-reports', '/damage-reports', {}],
  ['/cash/vouchers', 'cash-vouchers', '/cash-vouchers', {}],
  ['/expenses/list', 'expenses', '/expenses', {}],
  ['/purchase/landed-costs', 'landed-costs', '/landed-costs', {}],
  ['/sales/cod', 'cod-settlements', '/cod-settlements', {}],
];

const pageOf = (r: any) => (r.page?.items ? r.page : r);
const sortsOf = async (api: Api, module: string) => (await api.get<{ sorts: string[] }>(`/list-filters/${module}`)).sorts;

/** Mọi dòng của danh sách, đi hết các trang nhỏ để bắt lỗi trùng / sót dòng giữa hai trang. */
async function all(api: Api, path: string, params: Params, size = 200) {
  const items: any[] = [];
  for (let p = 1; ; p += 1) {
    const r = pageOf(await api.get(path, { ...params, page: p, page_size: size }));
    items.push(...r.items);
    if (items.length >= r.total || r.items.length === 0) return items;
  }
}

test('TC-SORT-01: mọi cột của mọi màn — đủ dòng, không trùng; số và ngày đúng thứ tự hai chiều, ô trống cuối', async ({ api }) => {
  test.setTimeout(300_000);
  for (const [, module, path, params] of [...PAGES, ['', 'partners-collector', '/partners', { kind: 'collector' }] as (typeof PAGES)[number]]) {
    const base = (await all(api, path, params)).map((r) => r.id).sort((a, b) => a - b);
    expect(base.length, `${module} phải có dữ liệu thử`).toBeGreaterThan(0);
    const sorts = await sortsOf(api, module);
    expect(sorts.length, module).toBeGreaterThan(3);
    expect(new Set(sorts).size, `${module}: mã cột không trùng`).toBe(sorts.length);
    await Promise.all(sorts.flatMap((key) => ['', '-'].map(async (dir) => {
      const name = `${module} ${dir}${key}`;
      const rows = await all(api, path, { ...params, sort: `${dir}${key}` });
      expect(rows.map((r) => r.id).sort((a, b) => a - b), `${name}: đủ dòng`).toEqual(base);
      if (!(key in rows[0])) return;
      const values = rows.map((r) => r[key]).map((v) => (v === '' ? null : v));
      const filled = values.filter((v) => v != null);
      expect(values.slice(0, filled.length).every((v) => v != null), `${name}: ô trống nằm cuối`).toBe(true);
      // Chữ theo thứ tự của MySQL (không phân biệt dấu / hoa thường) nên chỉ so số và ngày ở đây.
      const isNumber = filled.every((v) => /^-?\d+(\.\d+)?$/.test(String(v))) && !['code', 'phone', 'tax_code', 'sku', 'lot_no', 'tracking_no', 'shipping_phone', 'note', 'name', 'partner_statement_no', 'location_code'].includes(key);
      const isDate = filled.every((v) => /^\d{4}-\d\d-\d\d/.test(String(v)));
      if (!isNumber && !isDate) return;
      const n = filled.map((v) => (isNumber ? Number(v) : Date.parse(v)));
      const want = [...n].sort((a, b) => (dir ? b - a : a - b));
      expect(n, `${name}: đúng thứ tự`).toEqual(want);
    })));
  }
});

test('TC-SORT-02: phân trang nhỏ khi giá trị bằng nhau; chữ hai chiều ngược nhau; Excel cùng thứ tự; cột sai và cột cần quyền', async ({ api, run }) => {
  const ids = (rows: any[]) => rows.map((r) => r.id);
  const whole = await all(api, '/sales-orders', { sort: 'warehouse_name' });
  expect(ids(await all(api, '/sales-orders', { sort: 'warehouse_name' }, 7)), 'trang 7 dòng = cả danh sách').toEqual(ids(whole));
  const back = await all(api, '/sales-orders', { sort: '-warehouse_name' });
  expect(ids(back)).toEqual(ids(whole).reverse());

  const top = await all(api, '/sales-orders', { sort: '-total_amount' });
  const res = await api.raw('GET', '/sales-orders/export?sort=-total_amount');
  expect(res.status()).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await res.body()) as unknown as ArrayBuffer);
  const column: string[] = [];
  wb.worksheets[0].eachRow((r) => column.push(String(r.getCell(1).value ?? '')));
  const codes = top.map((r) => r.code);
  expect(column.filter((c) => codes.includes(c)), 'Excel theo thứ tự trên màn').toEqual(codes);

  for (const sort of ['khong_co', 'status', 'code DESC', '--code', 'id) OR (1=1']) {
    const bad = await api.raw('GET', `/sales-orders?sort=${encodeURIComponent(sort)}`);
    expect(bad.status(), sort).toBe(400);
    expect((await bad.json()).errors.sort[0]).toContain('sắp xếp');
  }
  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  const allowed = (await sortsOf(kho, 'stock-documents-issue')).includes('total_value');
  const sees = (await kho.get('/stock-documents', { kind: 'issue' })).items.some((d: any) => d.total_value != null);
  expect(allowed, 'sắp theo giá trị phiếu xuất chỉ khi được xem giá trị').toBe(sees);
  expect((await kho.raw('GET', '/stock-documents?kind=issue&sort=total_value')).status()).toBe(sees ? 200 : 400);
  await kho.dispose();
});

const listResponse = (p: Page, api: string, want: (sort: string | null) => boolean) =>
  p.waitForResponse((r) => {
    const u = new URL(r.url());
    return u.pathname === `/api/v1${api}` && want(u.searchParams.get('sort'));
  });
/** Tiêu đề cột đang hiện (bảng cuộn dọc có thêm hàng đo ẩn). */
const header = (p: Page, title: string) => p.locator('thead.ant-table-thead th.ant-table-column-has-sorters').filter({ hasText: title }).first();

test('TC-SORT-03: giao diện — mọi màn bấm tiêu đề: tăng, giảm, bỏ; không gửi sort khi chưa bấm; Excel nhận sort', async ({ page }) => {
  test.setTimeout(300_000);
  for (const [path, , list] of PAGES) {
    const first = listResponse(page, list, () => true);
    await open(page, path);
    expect(new URL((await first).url()).searchParams.get('sort'), `${path}: mặc định`).toBeNull();
    const th = page.locator('thead.ant-table-thead th.ant-table-column-has-sorters').first();
    await expect(th, path).toBeVisible();
    const sortable = await page.locator('thead.ant-table-thead th.ant-table-column-has-sorters').count();
    expect(sortable, `${path}: số cột sắp được`).toBeGreaterThan(2);
    const asc = listResponse(page, list, (s) => !!s && !s.startsWith('-'));
    await th.click();
    const key = new URL((await asc).url()).searchParams.get('sort')!;
    await expect(th).toHaveAttribute('aria-sort', 'ascending');
    const desc = listResponse(page, list, (s) => s === `-${key}`);
    await th.click();
    expect((await desc).status(), path).toBe(200);
    await expect(th).toHaveAttribute('aria-sort', 'descending');
    const exported = page.waitForResponse((x) => x.url().includes('/export'));
    await btn(page, /Xuất Excel/).first().click();
    expect(new URL((await exported).url()).searchParams.get('sort'), `${path}: xuất Excel`).toBe(`-${key}`);
    await th.click();
    await expect(th).not.toHaveAttribute('aria-sort', /.+/);
  }
});

test('TC-SORT-04: giao diện — về trang 1, kéo cột và nút cài đặt cột không đổi sắp xếp, lưu cùng bộ lọc', async ({ page, api, run }) => {
  const name = `Tiền giảm ${run}`;
  await open(page, '/sales/orders');
  const th = header(page, 'Tổng tiền');
  await expect(th).toBeVisible();
  const next = page.locator('.ant-pagination-item-2').first();
  if (await next.isVisible()) {
    const second = page.waitForResponse((r) => r.url().includes('/api/v1/sales-orders?') && new URL(r.url()).searchParams.get('page') === '2');
    await next.click();
    await second;
  }
  await th.click();
  const desc = listResponse(page, '/sales-orders', (s) => s === '-total_amount');
  await th.click();
  const res = await desc;
  expect(new URL(res.url()).searchParams.get('page')).toBe('1');
  const want = (await res.json()).items.map((r: any) => r.code);
  const shown = page.locator('.ant-table-tbody tr.ant-table-row td:first-child');
  await expect.poll(async () => (await shown.allInnerTexts()).map((t) => t.trim())).toEqual(want);

  // Kéo độ rộng rồi mở cài đặt cột: vẫn giảm dần
  const grip = (await th.locator('.miho-col-resizer').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 40, grip.y + grip.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(th).toHaveAttribute('aria-sort', 'descending');
  await page.getByRole('button', { name: 'Cài đặt cột' }).first().click();
  await expect(page.getByText('Cài đặt bảng')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(th).toHaveAttribute('aria-sort', 'descending');

  await btn(page, /Bộ lọc đã lưu/).click();
  await click(page.locator('.miho-saved-views-panel:visible'), /Lưu bộ lọc hiện tại/);
  const d = dialog(page, 'Lưu bộ lọc');
  await fill(d, 'Tên bộ lọc', name);
  await d.getByText('Dùng làm mặc định khi mở màn này').click();
  await click(d, /^Lưu$/);
  await expect(d).toBeHidden();
  const view = (await api.get('/saved-views', { module: 'sales-orders' })).items.find((v: any) => v.name === name);
  expect(view.filters.sort).toBe('-total_amount');

  const again = listResponse(page, '/sales-orders', (s) => s === '-total_amount');
  await open(page, '/sales/orders');
  await again;
  await expect(header(page, 'Tổng tiền')).toHaveAttribute('aria-sort', 'descending');
  expect((await api.raw('DELETE', `/saved-views/${view.id}`)).status()).toBe(200);
  await api.raw('DELETE', '/me/table-settings/sales-orders');
});

test('TC-SORT-05: di động 390px — chọn cột và đổi chiều ở chế độ thẻ', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/sales/orders');
  const asc = listResponse(page, '/sales-orders', (s) => s === 'total_amount');
  await page.getByLabel('Sắp xếp', { exact: true }).first().click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Tổng tiền' }).click();
  await asc;
  const desc = listResponse(page, '/sales-orders', (s) => s === '-total_amount');
  await page.getByRole('button', { name: 'Đổi chiều sắp xếp' }).click();
  await desc;
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'không tràn ngang').toBe(true);
  // Chuyển sang xem Bảng rồi về Thẻ: vẫn giữ sắp xếp
  const view = page.locator('.miho-dt-mobile-switcher .ant-segmented-item');
  await view.last().click();
  await expect(header(page, 'Tổng tiền')).toHaveAttribute('aria-sort', 'descending');
  await view.first().click();
  await expect(page.getByRole('button', { name: 'Đổi chiều sắp xếp' })).toBeVisible();
  await page.screenshot({ path: 'e2e/.results/sort-mobile.png' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(header(page, 'Tổng tiền')).toHaveAttribute('aria-sort', 'descending');
  await page.screenshot({ path: 'e2e/.results/sort-desktop.png' });
});
