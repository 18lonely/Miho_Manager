import { Api, expect, test } from '../fixtures';
import { codes } from '../data';
import { USER_PASSWORD } from '../env';
import { dialog, open } from '../ui';

/** Tìm kiếm nhanh Ctrl+K: đối tác, sản phẩm, chứng từ; đúng quyền và phạm vi; mở thẳng chi tiết. */

type Hit = { id: number; code: string; name: string | null; sub: string | null; date: string | null; path: string };
type Group = { key: string; label: string; items: Hit[] };
const find = async (api: Api, q: string) => (await api.get<{ groups: Group[] }>('/search', { q })).groups;
const items = (groups: Group[], key: string) => groups.find((g) => g.key === key)?.items ?? [];

test('TC-SRC-01: đối tác và sản phẩm — không dấu, đảo từ, SĐT có khoảng trắng, SKU', async ({ api, run }) => {
  const c = codes(run);
  const kh = (await api.get('/partners', { kind: 'customer', q: c.kh1 })).items[0];
  expect(items(await find(api, c.kh1.toLowerCase()), 'customer').map((x) => x.id)).toContain(kh.id);
  const plain = kh.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  expect(items(await find(api, plain), 'customer').map((x) => x.id), plain).toContain(kh.id);
  expect(items(await find(api, plain.split(' ').reverse().join('  ')), 'customer').map((x) => x.id), 'đảo thứ tự từ').toContain(kh.id);
  if (kh.phone) {
    const spaced = kh.phone.replace(/(\d{4})(\d{3})(\d+)/, '$1 $2 $3');
    expect(items(await find(api, spaced), 'customer').map((x) => x.id), spaced).toContain(kh.id);
  }
  const ncc = items(await find(api, c.ncc1), 'supplier');
  expect(ncc[0]?.path).toMatch(/^\/partners\/suppliers\?open=\d+$/);
  const sp = items(await find(api, c.sku1d.toLowerCase()), 'product');
  expect(sp).toHaveLength(1);
  expect([sp[0].code, sp[0].sub]).toEqual([c.sp1, c.sku1d]);
});

test('TC-SRC-02: chứng từ — mỗi loại tìm theo số phiếu, ngày khớp, mở đúng đường dẫn; từ khoá ngắn / lạ', async ({ api }) => {
  const kinds: [string, string, string, string?][] = [
    ['sales_order', '/sales-orders', '/sales/orders', 'order_date'],
    ['purchase_order', '/purchase-orders', '/purchase/orders', 'order_date'],
    ['receipt', '/stock-documents?kind=receipt', '/inventory/receipts'],
    ['issue', '/stock-documents?kind=issue', '/inventory/issues'],
    ['transfer', '/stock-transfers', '/inventory/transfers'],
    ['damage', '/damage-reports', '/inventory/damages'],
    ['count', '/stock-counts', '/inventory/counts'],
    ['customer_return', '/returns?return_type=CUSTOMER_RETURN', '/sales/returns'],
    ['exchange', '/returns?return_type=EXCHANGE', '/sales/exchanges'],
    ['supplier_return', '/returns?return_type=SUPPLIER_RETURN', '/purchase/returns'],
    ['landed_cost', '/landed-costs', '/purchase/landed-costs', 'cost_date'],
    ['cod_settlement', '/cod-settlements', '/sales/cod', 'doc_date'],
    ['cash_voucher', '/cash-vouchers', '/cash/vouchers', 'posting_date'],
    ['expense', '/expenses', '/expenses/list', 'expense_date'],
  ];
  for (const [key, list, path, dateCol] of kinds) {
    const doc = (await api.get(list)).items[0];
    expect(doc, `${key}: có dữ liệu từ các spec trước`).toBeTruthy();
    const hit = items(await find(api, doc.code.toLowerCase()), key).find((x) => x.id === doc.id);
    expect(hit, `${key} ${doc.code}`).toBeTruthy();
    expect(hit!.path).toBe(`${path}?open=${doc.id}`);
    if (dateCol && /^\d{4}-\d{2}-\d{2}$/.test(doc[dateCol])) expect(hit!.date, key).toBe(doc[dateCol]);
    expect(items(await find(api, doc.code.slice(0, 4)), key).length, `${key}: theo đầu số`).toBeGreaterThan(0);
  }
  const so = (await api.get('/sales-orders', { page_size: 100 })).items.find((x: any) => x.tracking_no);
  if (so) expect(items(await find(api, so.tracking_no), 'sales_order').map((x) => x.id)).toContain(so.id);
  for (const q of ['', ' ', 'a', '%%', '__', 'khong-co-gi-nhu-vay-xyz']) expect(await find(api, q), `"${q}"`).toEqual([]);
});

test('TC-SRC-03: chỉ thấy loại có quyền, trong phạm vi kho', async ({ api, run }) => {
  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  const receipts = (await api.get('/stock-documents', { kind: 'receipt', page_size: 200 })).items;
  const inA = receipts.find((d: any) => d.warehouse_name.includes(`Kho A ${run}`));
  const inB = receipts.find((d: any) => d.warehouse_name.includes(`Kho B ${run}`));
  expect(inA && inB, 'cần phiếu ở cả hai kho').toBeTruthy();
  expect(items(await find(kho, inA.code), 'receipt').map((x) => x.id)).toEqual([inA.id]);
  expect(items(await find(kho, inB.code), 'receipt'), 'kho không được gán').toEqual([]);
  const voucher = (await api.get('/cash-vouchers')).items[0];
  expect(items(await find(kho, voucher.code), 'cash_voucher'), 'không có quyền xem phiếu quỹ').toEqual([]);
  // Kết quả của thủ kho luôn là tập con của danh sách họ xem được
  for (const g of await find(kho, 'PN')) for (const h of g.items) expect((await kho.raw('GET', `/stock-documents/${h.id}`)).status(), h.code).toBe(200);
  await kho.dispose();
});

test('TC-SRC-04: giao diện — gõ, di chuyển bằng phím, mở chi tiết đơn bán, khách hàng, sản phẩm', async ({ page, api, run }) => {
  const c = codes(run);
  const so = (await api.get('/sales-orders')).items[0];
  const box = page.getByRole('textbox', { name: 'Tìm nhanh' });
  const item = (kind: string, text: string) => page.locator(`.miho-palette-item[data-kind="${kind}"]`).filter({ hasText: text }).first();
  await open(page, '/');
  for (const [kind, text, title] of [['sales_order', so.code, so.code], ['customer', c.kh1, ''], ['product', c.sp1, '']]) {
    await page.keyboard.press('Control+k');
    await box.fill(text);
    await expect(item(kind, text)).toBeVisible();
    await item(kind, text).click();
    await expect(page.locator('.miho-palette-item')).toHaveCount(0);
    await expect(title ? dialog(page, new RegExp(title)) : dialog(page)).toBeVisible();
    await expect(page).not.toHaveURL(/open=/);
    await open(page, '/');
  }
  // Bàn phím: chọn dòng dữ liệu rồi Enter
  await page.keyboard.press('Control+k');
  await box.fill(so.code);
  await expect(item('sales_order', so.code)).toBeVisible();
  for (let i = 0; i < 20 && (await item('sales_order', so.code).getAttribute('data-active')) !== 'true'; i += 1) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/sales\/orders/);
  await expect(dialog(page, new RegExp(so.code))).toBeVisible();
});

test('TC-SRC-05: gõ từ khoá mới rồi Enter ngay thì không mở kết quả của từ khoá cũ; lỗi thì thử lại được', async ({ page, api }) => {
  const [a, b] = (await api.get('/sales-orders')).items;
  const box = page.getByRole('textbox', { name: 'Tìm nhanh' });
  await open(page, '/');
  await page.keyboard.press('Control+k');
  await box.fill(a.code);
  await expect(page.locator('.miho-palette-item[data-kind="sales_order"]').first()).toContainText(a.code);
  // Máy chủ trả chậm: Enter trong lúc chờ không làm gì
  await page.route(`**/api/v1/search?q=${b.code}*`, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
  await box.fill(b.code);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Đang tìm dữ liệu…')).toBeVisible();
  await expect(page).not.toHaveURL(/sales\/orders/);
  await expect(page.locator('.miho-palette-item[data-kind="sales_order"]').first()).toContainText(b.code);
  await page.keyboard.press('Enter');
  await expect(dialog(page, new RegExp(b.code))).toBeVisible();

  await open(page, '/');
  let fail = true;
  await page.route('**/api/v1/search?q=PN*', (r) => (fail ? r.fulfill({ status: 422, contentType: 'application/problem+json', body: '{"title":"Lỗi giả lập","status":422}' }) : r.continue()));
  await page.keyboard.press('Control+k');
  await box.fill('PN');
  const retry = page.getByText('Không tìm được dữ liệu, thử lại');
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await expect(page.locator('.miho-palette-item[data-kind="receipt"]').first()).toBeVisible();
  await page.unrouteAll();
});
