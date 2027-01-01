import { expect, test } from '../fixtures';
import { codes } from '../data';
import { pngFile } from '../files';

/** Kiểm số liệu qua API cho các phần trước đây chưa chạy trên CSDL: phân trang keyset khi có chứng từ chèn giữa, chi tiết đối tác, ảnh SKU. */

test('TC-DAT-01: sổ công nợ — chèn chứng từ giữa hai lần tải trang không lặp / sót dòng, số dư vẫn khớp', async ({ api, run }) => {
  const suffix = `${run}${Date.now().toString(36)}`.toUpperCase();
  const phone = `08${String(Date.now() % 1e8).padStart(8, '0')}`;
  const made = await api.raw('POST', '/partners?kind=customer', { code: `KHDAT${suffix}`, name: `Khách kiểm sổ ${suffix}`, is_customer: true, phone });
  expect(made.ok(), await made.text()).toBe(true);
  const partner = (await made.json()).id;
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const ids: number[] = [];
  const add = async (amount: number) => {
    const r = await api.raw('POST', '/debts/opening', { side: 'AR', partner_id: partner, amount, doc_date: day });
    expect(r.ok(), await r.text()).toBe(true);
    ids.push((await r.json()).id);
  };
  const page = (after?: number) => api.get('/debts/ledger', { side: 'AR', partner_id: partner, page_size: 2, ...(after ? { after } : {}) });
  try {
    for (const v of [100, 200, 300, 400]) await add(v);
    const first = await page();
    expect(first.items.map((x: any) => Number(x.balance))).toEqual([100, 300]);
    await add(500);
    const rows = [...first.items];
    let last = first;
    while (last.next_cursor) {
      last = await page(last.next_cursor);
      rows.push(...last.items);
    }
    expect(rows.map((x: any) => x.id)).toEqual(ids);
    expect(Number(rows[rows.length - 1].balance)).toBe(1500);
    expect(Number(last.closing)).toBe(1500);
    expect((await api.raw('GET', `/debts/ledger?side=AP&partner_id=${partner}&after=${ids[0]}`)).status()).toBe(422);
  } finally {
    for (const id of ids) await api.raw('DELETE', `/debts/opening/${id}`);
    await api.raw('DELETE', `/partners/${partner}?kind=customer`);
  }
});

test('TC-DAT-02: chi tiết khách hàng — số đơn, tổng mua, công nợ và tuổi nợ khớp các màn gốc', async ({ api, run }) => {
  const partner = (await api.get('/partners', { kind: 'customer', q: codes(run).kh1 })).items[0];
  const { sales } = await api.get(`/partners/${partner.id}/stats`, { kind: 'customer' });
  const orders = (await api.get('/sales-orders', { customer_id: partner.id, page_size: 200 })).items.filter((o: any) => !['DRAFT', 'CANCELLED'].includes(o.status));
  const done = orders.filter((o: any) => ['DELIVERED', 'COMPLETED'].includes(o.status));
  expect(orders.length).toBeGreaterThan(0);
  expect([sales.order_count, sales.done_count]).toEqual([orders.length, done.length]);
  expect(Number(sales.total)).toBeCloseTo(done.reduce((s: number, o: any) => s + Number(o.total_amount), 0), 2);
  const { page } = await api.get('/debts/summary', { side: 'AR', partner_id: partner.id });
  const ledger = await api.get('/debts/ledger', { side: 'AR', partner_id: partner.id });
  expect(Number(page.items[0].balance)).toBeCloseTo(Number(ledger.closing), 2);
  const open = (await api.get('/debts/open-items', { side: 'AR', partner_id: partner.id, kind: 'debit' })).items;
  const due = open.reduce((s: number, x: any) => s + Number(x.open_amount), 0);
  expect(Number(page.items[0].open_due)).toBeCloseTo(due, 2);
  expect(page.items[0].aging.reduce((s: number, x: string) => s + Number(x), 0)).toBeCloseTo(due, 2);
});

test('TC-DAT-03: ảnh riêng của SKU — lưu được, không thành ảnh chung, ảnh ngoài bộ ảnh bị chặn', async ({ api, run }) => {
  const [a, b] = [await api.upload(pngFile('chung.png')), await api.upload(pngFile('sku.png'))];
  const unit = (await api.get('/catalogs/units', { page_size: 1 })).items[0].id;
  const suffix = `${run}${Date.now().toString(36)}`.toUpperCase();
  const body = {
    code: `SPANH${suffix}`, name: `SP ảnh SKU ${suffix}`, base_unit_id: unit, tracking_type: 'NONE',
    images: [{ file_id: a, is_primary: true }, { file_id: b }], variants: [{ sku: `ANH${suffix}`, list_price: 1000, image_file_id: b }],
  };
  const made = await api.raw('POST', '/products', body);
  expect(made.ok(), await made.text()).toBe(true);
  const product = await made.json();
  try {
    const d = await api.get(`/products/${product.id}`);
    expect(d.variants[0].image_file_id).toBe(b);
    expect(d.images.map((i: any) => [i.file_id, i.is_primary])).toEqual([[a, true], [b, false]]);
    const bad = await api.raw('PUT', `/products/${product.id}`, { ...body, images: [{ file_id: a, is_primary: true }], version: d.version });
    expect(bad.status(), await bad.text()).toBe(400);
    expect((await api.get(`/products/${product.id}`)).variants[0].image_file_id).toBe(b);
  } finally {
    await api.raw('DELETE', `/products/${product.id}`);
  }
});
