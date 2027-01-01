import type { Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { USER_PASSWORD } from '../env';
import { btn, click, confirmPop, dialog, expectToast, fill, open, pickFilter, pickIn } from '../ui';

/** Bộ lọc nâng cao và bộ lọc đã lưu của các màn danh sách. */

type Params = Record<string, string | number | boolean>;
type Cond = { field: string; op: string; value?: unknown };
type Field = { key: string; label: string; nullable: boolean; kind: string; options?: { value: string | number }[] };

// [khoá màn, đường dẫn danh sách, tham số]
const MODULES: [string, string, Params][] = [
  ['sales-orders', '/sales-orders', {}],
  ['purchase-orders', '/purchase-orders', {}],
  ['returns-customer', '/returns', { return_type: 'CUSTOMER_RETURN' }],
  ['returns-exchange', '/returns', { return_type: 'EXCHANGE' }],
  ['returns-supplier', '/returns', { return_type: 'SUPPLIER_RETURN' }],
  ['partners-customer', '/partners', { kind: 'customer' }],
  ['partners-supplier', '/partners', { kind: 'supplier' }],
  ['partners-collector', '/partners', { kind: 'collector' }],
  ['products', '/products', {}],
  ['stock-documents-receipt', '/stock-documents', { kind: 'receipt' }],
  ['stock-documents-issue', '/stock-documents', { kind: 'issue' }],
  ['stock-balances', '/inventory/balances', {}],
  ['stock-transfers', '/stock-transfers', {}],
  ['stock-counts', '/stock-counts', {}],
  ['damage-reports', '/damage-reports', {}],
  ['cash-vouchers', '/cash-vouchers', {}],
  ['expenses', '/expenses', {}],
  ['landed-costs', '/landed-costs', {}],
  ['cod-settlements', '/cod-settlements', {}],
];

const page = (r: any) => (r.page?.items ? r.page : r);
const count = async (api: Api, path: string, params: Params, conds: Cond[]) =>
  page(await api.get(path, { ...params, page_size: 1, conditions: JSON.stringify(conds) })).total as number;

/** Mọi dòng của danh sách (đi hết các trang). */
async function all(api: Api, path: string, params: Params) {
  const items: any[] = [];
  for (let p = 1; ; p += 1) {
    const r = page(await api.get(path, { ...params, page: p, page_size: 200 }));
    items.push(...r.items);
    if (items.length >= r.total || r.items.length === 0) return items;
  }
}

test('TC-FIL-01: mọi trường của mọi màn — các phép lọc bù nhau cộng lại đúng bằng tổng số dòng', async ({ api }) => {
  test.setTimeout(240_000);
  for (const [module, path, params] of MODULES) {
    const total = await count(api, path, params, []);
    expect(total, `${module} phải có dữ liệu thử`).toBeGreaterThan(0);
    const { fields } = await api.get<{ fields: Field[] }>(`/list-filters/${module}`);
    expect(fields.length, module).toBeGreaterThan(3);
    await Promise.all(fields.map(async (f) => {
      const n = (op: string, value?: unknown) => count(api, path, params, [{ field: f.key, op, value }]);
      const name = `${module}.${f.key}`;
      const blank = f.nullable ? await n('empty') : 0;
      if (f.nullable) expect(blank + (await n('not_empty')), `${name}: rỗng + không rỗng`).toBe(total);
      if (f.kind === 'number') {
        // Cắt tại nhiều mốc: phần ≤ mốc và phần > mốc không giao nhau, không sót
        for (const at of [0, 1, 100_000]) {
          expect((await n('between', [null, at])) + (await n('between', [at + 0.00001, null])) + blank, `${name} tại ${at}`).toBe(total);
        }
        expect(await n('eq', 0), `${name} = 0`).toBe(await n('between', [0, 0]));
      } else if (f.kind === 'date') {
        const now = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
        const before = await n('preset', 'before_today');
        expect(before + (await n('between', [now, null])) + blank, `${name}: trước hôm nay + từ hôm nay`).toBe(total);
        expect(await n('preset', 'today'), `${name}: hôm nay`).toBe(await n('between', [now, now]));
        for (const p of ['yesterday', 'this_week', 'this_month', 'last_month', 'this_quarter', 'this_year', 'last_7', 'last_30', 'last_90', 'next_7']) {
          expect(await n('preset', p), `${name} ${p}`).toBeLessThanOrEqual(total);
        }
      } else if (f.kind === 'bool') {
        expect((await n('eq', true)) + (await n('eq', false)), name).toBe(total);
      } else if (f.kind === 'text') {
        expect(await n('contains', 'khong-co-gi-nhu-vay-%'), name).toBe(0);
        expect(await n('eq', 'khong-co-gi-nhu-vay'), name).toBe(0);
      } else {
        const pick = f.options?.length ? f.options.slice(0, 2).map((o) => o.value) : [1, 2];
        expect((await n('in', pick)) + (await n('not_in', pick)), `${name}: thuộc + không thuộc`).toBe(total);
      }
    }));
  }
});

test('TC-FIL-02: kết quả lọc đơn bán khớp cách tự lọc trên toàn bộ dòng; file Excel theo đúng bộ lọc', async ({ api }) => {
  const rows = await all(api, '/sales-orders', {});
  const codesOf = (items: any[]) => items.map((r) => r.code).sort();
  const amounts = rows.map((r) => Number(r.total_amount)).sort((a, b) => a - b);
  const mid = amounts[Math.floor(amounts.length / 2)];
  const some = rows[Math.floor(rows.length / 2)];
  const day = new Date(new Date(some.order_date).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const dayOf = (r: any) => new Date(new Date(r.order_date).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const cases: [Cond[], (r: any) => boolean][] = [
    [[{ field: 'total_amount', op: 'between', value: [mid, null] }], (r) => Number(r.total_amount) >= mid],
    [[{ field: 'total_amount', op: 'eq', value: mid }], (r) => Number(r.total_amount) === mid],
    [[{ field: 'order_date', op: 'between', value: [day, day] }], (r) => dayOf(r) === day],
    [[{ field: 'status', op: 'not_in', value: ['CANCELLED', 'DRAFT'] }], (r) => !['CANCELLED', 'DRAFT'].includes(r.status)],
    [[{ field: 'code', op: 'contains', value: some.code.slice(-4) }], (r) => r.code.includes(some.code.slice(-4))],
    [[{ field: 'tracking_no', op: 'empty' }], (r) => !r.tracking_no],
    [
      [{ field: 'status', op: 'in', value: ['COMPLETED', 'DELIVERED'] }, { field: 'paid_amount', op: 'between', value: [1, null] }],
      (r) => ['COMPLETED', 'DELIVERED'].includes(r.status) && Number(r.paid_amount) >= 1,
    ],
  ];
  for (const [conds, want] of cases) {
    const conditions = JSON.stringify(conds);
    const expected = codesOf(rows.filter(want));
    expect(expected.length, `${conditions}: cần có dòng khớp`).toBeGreaterThan(0);
    expect(codesOf(await all(api, '/sales-orders', { conditions })), conditions).toEqual(expected);
    const res = await api.raw('GET', `/sales-orders/export?conditions=${encodeURIComponent(conditions)}`);
    expect(res.status()).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await res.body()) as unknown as ArrayBuffer);
    expect(wb.worksheets[0].rowCount - 4, `Excel ${conditions}`).toBe(expected.length);
  }
  // Cộng với ô lọc nhanh
  const done = rows.filter((r) => r.status === 'COMPLETED' && Number(r.total_amount) >= mid);
  expect(await count(api, '/sales-orders', { status: 'COMPLETED' }, cases[0][0])).toBe(done.length);
});

test('TC-FIL-03: điều kiện sai bị từ chối rõ ràng; trường nhạy cảm theo quyền; phạm vi dữ liệu giữ nguyên', async ({ api, run }) => {
  const bad = async (a: Api, path: string, conditions: string) => {
    const res = await a.raw('GET', `${path}${path.includes('?') ? '&' : '?'}conditions=${encodeURIComponent(conditions)}`);
    expect(res.status(), conditions.slice(0, 120)).toBe(400);
    return String((await res.json()).errors.conditions[0]);
  };
  await bad(api, '/sales-orders', 'khong phai json');
  await bad(api, '/sales-orders', JSON.stringify([{ field: 'id) OR (1=1', op: 'eq', value: 1 }]));
  await bad(api, '/sales-orders', JSON.stringify([{ field: 'total_amount', op: 'between', value: [5, 1] }]));
  await bad(api, '/sales-orders', JSON.stringify([{ field: 'code', op: 'contains', value: 'x'.repeat(3000) }]));
  expect((await api.raw('GET', '/list-filters/khong-co')).status()).toBe(404);

  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  expect((await kho.raw('GET', '/list-filters/cash-vouchers')).status(), 'không có quyền xem màn').toBe(403);
  const mine = await all(kho, '/stock-documents', { kind: 'receipt' });
  const wide = await all(kho, '/stock-documents', { kind: 'receipt', conditions: JSON.stringify([{ field: 'warehouse_id', op: 'not_in', value: [0] }]) });
  expect(wide.map((d) => d.id).sort(), 'lọc không mở rộng phạm vi kho').toEqual(mine.map((d) => d.id).sort());
  const issue = (await kho.get<{ fields: Field[] }>('/list-filters/stock-documents-issue')).fields.map((f) => f.key);
  const sees = (await kho.get('/stock-documents', { kind: 'issue' })).items.some((d: any) => d.total_value != null);
  expect(issue.includes('total_value'), 'lọc theo giá trị phiếu xuất chỉ khi được xem giá trị').toBe(sees);
  if (!sees) {
    expect(await bad(kho, '/stock-documents?kind=issue', JSON.stringify([{ field: 'total_value', op: 'eq', value: 1 }]))).toContain('quyền');
  }
  await kho.dispose();
});

test('TC-FIL-04: bộ lọc đã lưu — riêng từng người, mặc định, trùng tên, chia sẻ theo vai trò, xoá', async ({ api, run }) => {
  const module = 'stock-documents-receipt';
  const views = async (a: Api) => (await a.get('/saved-views', { module })).items as any[];
  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  const me = await kho.get('/auth/me');
  const roles = (await api.get('/saved-views/roles')).items as { id: number; name: string }[];
  const roleRows = await api.get<{ id: number; code: string }[]>('/admin/roles');
  const khoRole = roleRows.find((r) => me.roles.includes(r.code))!;
  expect(khoRole, 'vai trò của thủ kho').toBeTruthy();
  expect(roles.map((r) => r.id)).toContain(khoRole.id);

  const conditions = [{ field: 'status', op: 'in', value: ['POSTED'] }];
  const body = (name: string, more = {}) => ({ module, name, filters: { basic: {}, range: { last_days: 30 }, conditions }, columns: null, is_default: false, role_ids: [], ...more });
  const post = async (a: Api, data: unknown) => a.raw('POST', '/saved-views', data);
  const made: number[] = [];
  const ok = async (a: Api, data: unknown) => {
    const res = await post(a, data);
    expect(res.status(), await res.text()).toBe(200);
    const id = (await res.json()).id as number;
    made.push(id);
    return id;
  };
  const a = await ok(api, body(`Riêng ${run}`, { is_default: true }));
  const b = await ok(api, body(`Chung ${run}`, { is_default: true, role_ids: [khoRole.id], columns: { hidden: ['note'] } }));
  expect((await post(api, body(`Riêng ${run}`))).status(), 'trùng tên').toBe(409);
  expect((await post(api, body(''))).status()).toBe(400);
  expect((await post(api, body('Sai', { filters: { conditions: [{ field: 'x', op: 'eq', value: 1 }] } }))).status()).toBe(400);
  expect((await post(api, body('Sai cột', { columns: { size: 'huge' } }))).status()).toBe(400);

  let mine = await views(api);
  expect(mine.find((v) => v.id === a).is_default, 'chỉ một bộ lọc mặc định').toBe(false);
  expect(mine.find((v) => v.id === b)).toMatchObject({ is_default: true, mine: true, columns: { hidden: ['note'] } });

  // Thủ kho: thấy bộ lọc chia sẻ, không thấy bộ lọc riêng; không sửa / xoá / chia sẻ được
  const seen = await views(kho);
  expect(seen.map((v) => v.id)).toContain(b);
  expect(seen.map((v) => v.id)).not.toContain(a);
  expect(seen.find((v) => v.id === b)).toMatchObject({ mine: false, is_default: false, can_delete: false });
  expect((await kho.raw('PUT', `/saved-views/${b}`, body('Đổi'))).status()).toBe(404);
  expect((await kho.raw('DELETE', `/saved-views/${b}`)).status()).toBe(404);
  expect((await post(kho, body('Chia sẻ', { role_ids: [khoRole.id] }))).status()).toBe(403);
  expect((await kho.raw('GET', '/saved-views/roles')).status()).toBe(403);
  expect((await kho.raw('GET', '/saved-views?module=cash-vouchers')).status()).toBe(403);
  const own = await ok(kho, body(`Riêng ${run}`));
  expect((await views(api)).map((v) => v.id), 'bộ lọc riêng của người khác').not.toContain(own);

  // Bỏ chia sẻ thì thủ kho không còn thấy
  expect((await api.raw('PUT', `/saved-views/${b}`, body(`Chung ${run}`))).status()).toBe(200);
  expect((await views(kho)).map((v) => v.id)).toEqual([own]);
  for (const id of made) expect((await (id === own ? kho : api).raw('DELETE', `/saved-views/${id}`)).status()).toBe(200);
  mine = await views(api);
  expect(mine.filter((v) => made.includes(v.id))).toEqual([]);
  await kho.dispose();
});

// [đường dẫn màn, khoá màn, API danh sách]
const PAGES: [string, string, string][] = [
  ['/sales/orders', 'sales-orders', '/sales-orders'],
  ['/purchase/orders', 'purchase-orders', '/purchase-orders'],
  ['/sales/returns', 'returns-customer', '/returns'],
  ['/sales/exchanges', 'returns-exchange', '/returns'],
  ['/purchase/returns', 'returns-supplier', '/returns'],
  ['/partners/customers', 'partners-customer', '/partners'],
  ['/partners/suppliers', 'partners-supplier', '/partners'],
  ['/products/list', 'products', '/products'],
  ['/inventory/receipts', 'stock-documents-receipt', '/stock-documents'],
  ['/inventory/issues', 'stock-documents-issue', '/stock-documents'],
  ['/inventory/stock', 'stock-balances', '/inventory/balances'],
  ['/inventory/transfers', 'stock-transfers', '/stock-transfers'],
  ['/inventory/counts', 'stock-counts', '/stock-counts'],
  ['/inventory/damages', 'damage-reports', '/damage-reports'],
  ['/cash/vouchers', 'cash-vouchers', '/cash-vouchers'],
  ['/expenses/list', 'expenses', '/expenses'],
  ['/purchase/landed-costs', 'landed-costs', '/landed-costs'],
  ['/sales/cod', 'cod-settlements', '/cod-settlements'],
];

/** Phản hồi kế tiếp của API danh sách, theo điều kiện trên tham số `conditions`. */
const listResponse = (p: Page, api: string, want: (conditions: string | null) => boolean) =>
  p.waitForResponse((r) => {
    const u = new URL(r.url());
    return u.pathname === `/api/v1${api}` && want(u.searchParams.get('conditions'));
  });

async function addCondition(p: Page, label: string, op?: string) {
  const d = dialog(p, 'Bộ lọc nâng cao');
  await click(d, 'Thêm điều kiện');
  const r = d.locator('.miho-adv-filter-row').last();
  await pickIn(p, r.locator('.ant-select').nth(0), new RegExp(`^${label}$`), { search: label });
  if (op) await pickIn(p, r.locator('.ant-select').nth(1), new RegExp(`^${op}$`), { search: '' });
  return r;
}

const chips = (p: Page) => p.getByRole('region', { name: 'Điều kiện lọc nâng cao' });

test('TC-FIL-05: giao diện — mọi màn mở được bộ lọc, áp dụng thì danh sách và file Excel nhận điều kiện, xoá chip thì hết', async ({ page, api }) => {
  test.setTimeout(240_000);
  for (const [path, module, list] of PAGES) {
    const field = (await api.get<{ fields: Field[] }>(`/list-filters/${module}`)).fields.find((f) => f.kind === 'text')!;
    await open(page, path);
    await click(page, /Bộ lọc nâng cao$/);
    const r = await addCondition(page, field.label);
    const d = dialog(page, 'Bộ lọc nâng cao');
    await click(d, 'Áp dụng');
    await expect(r, `${path}: thiếu giá trị thì báo tại dòng`).toContainText('Vui lòng nhập giá trị');
    await r.getByLabel('Giá trị').fill('khong-co-dau');
    const filtered = listResponse(page, list, (c) => !!c);
    await click(d, 'Áp dụng');
    const res = await filtered;
    expect(res.status(), path).toBe(200);
    expect(JSON.parse(new URL(res.url()).searchParams.get('conditions')!)).toEqual([{ field: field.key, op: 'contains', value: 'khong-co-dau' }]);
    await expect(chips(page), path).toContainText(field.label);
    const exported = page.waitForResponse((x) => x.url().includes('/export'));
    await btn(page, /Xuất Excel/).first().click();
    const file = await exported;
    expect(new URL(file.url()).searchParams.get('conditions'), `${path}: xuất Excel`).toContain('khong-co-dau');
    await chips(page).getByRole('button', { name: /^Bỏ lọc/ }).click();
    await expect(chips(page)).toHaveCount(0);
  }
});

test('TC-FIL-06: giao diện — lọc đơn bán theo khoảng tiền, lưu làm mặc định, mở lại tự áp dụng, sửa, xoá', async ({ page, api, run }) => {
  const rows = await all(api, '/sales-orders', { status: 'COMPLETED' });
  const mid = rows.map((r) => Number(r.total_amount)).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  const want = rows.filter((r) => Number(r.total_amount) >= mid).length;
  const name = `Đơn lớn ${run}`;
  const shown = page.locator('.ant-pagination-total-text');
  const views = () => btn(page, /Bộ lọc đã lưu/);
  const panel = page.locator('.miho-saved-views-panel:visible');

  await open(page, '/sales/orders');
  await pickFilter(page, 'Trạng thái', 'Hoàn tất', { multiple: true });
  await click(page, /Bộ lọc nâng cao$/);
  const r = await addCondition(page, 'Tổng tiền');
  await r.getByLabel('Từ').fill(String(mid));
  await click(dialog(page, 'Bộ lọc nâng cao'), 'Áp dụng');
  await expect(chips(page)).toContainText('Tổng tiền');
  await expect(shown).toContainText(new RegExp(`(^|\\D)${want}(\\D|$)`));

  await views().click();
  await btn(panel, /Lưu bộ lọc hiện tại/).click();
  const s = dialog(page, 'Lưu bộ lọc');
  await fill(s, 'Tên bộ lọc', name);
  await s.getByText('Dùng làm mặc định khi mở màn này').click();
  await click(s, 'Lưu');
  await expectToast(page, 'Đã lưu bộ lọc');

  // Mở lại màn: bộ lọc mặc định tự áp dụng, ô lọc nhanh hiện đúng giá trị
  await open(page, '/sales/orders');
  await expect(chips(page)).toContainText('Tổng tiền');
  await expect(page.locator('.miho-filterbar .ant-select').filter({ hasText: 'Hoàn tất' })).toBeVisible();
  await expect(shown).toContainText(new RegExp(`(^|\\D)${want}(\\D|$)`));
  const saved = (await api.get('/saved-views', { module: 'sales-orders' })).items.find((v: any) => v.name === name);
  expect(saved.filters).toMatchObject({ basic: { status: 'COMPLETED' }, range: { last_days: 90 } });

  // Mở bằng liên kết chi tiết thì không tự lọc
  await page.goto(`/sales/orders?open=${rows[0].id}`);
  await expect(dialog(page, rows[0].code)).toBeVisible();
  await expect(chips(page)).toHaveCount(0);
  await dialog(page, rows[0].code).locator('.ant-modal-close, .ant-drawer-close').first().click();

  // Sửa: đổi tên, bỏ mặc định; giữ điều kiện cũ
  await views().click();
  await btn(panel, `Sửa bộ lọc ${name}`).click();
  const e = dialog(page, 'Sửa bộ lọc');
  await fill(e, 'Tên bộ lọc', `${name} v2`);
  await e.getByText('Dùng làm mặc định khi mở màn này').click();
  await click(e, 'Lưu');
  await expectToast(page, 'Đã cập nhật bộ lọc');
  const after = (await api.get('/saved-views', { module: 'sales-orders' })).items.find((v: any) => v.id === saved.id);
  expect(after).toMatchObject({ name: `${name} v2`, is_default: false, filters: saved.filters });

  await open(page, '/sales/orders');
  await expect(shown).toBeVisible();
  await expect(chips(page)).toHaveCount(0);
  await views().click();
  await panel.getByText(`${name} v2`).click();
  await expect(chips(page)).toContainText('Tổng tiền');
  await views().click();
  await btn(panel, `Xoá bộ lọc ${name} v2`).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá bộ lọc');
});

test('TC-FIL-07: giao diện — chuyển giữa hai màn dùng chung thì bỏ điều kiện, áp mặc định của màn mới; chọn nhiều đối tác', async ({ page, api }) => {
  const made = await api.raw('POST', '/saved-views', {
    module: 'stock-documents-issue', name: `Mặc định xuất ${Date.now()}`, is_default: true, columns: null, role_ids: [],
    filters: { basic: { status: 'POSTED' }, range: { last_days: 90 }, conditions: [{ field: 'note', op: 'not_empty' }] },
  });
  expect(made.status()).toBe(200);
  const id = (await made.json()).id;
  try {
    const partner = (await api.get('/stock-documents', { kind: 'receipt', page_size: 200 })).items.find((d: any) => d.partner_name);
    await open(page, '/inventory/receipts');
    await click(page, /Bộ lọc nâng cao$/);
    const r = await addCondition(page, 'Đối tác');
    await pickIn(page, r.locator('.ant-select').nth(2), partner.partner_name, { multiple: true });
    await click(dialog(page, 'Bộ lọc nâng cao'), 'Áp dụng');
    await expect(chips(page)).toContainText(partner.partner_name);
    await expect(page.locator('.ant-table-row').first()).toContainText(partner.partner_name);

    // Bấm menu (không tải lại trang)
    const issues = listResponse(page, '/stock-documents', (c) => !!c && c.includes('not_empty'));
    await page.evaluate(() => { window.history.pushState({}, '', '/inventory/issues'); window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(new URL((await issues).url()).searchParams.get('status')).toBe('POSTED');
    await expect(chips(page)).toContainText('Ghi chú');
    await expect(chips(page)).not.toContainText('Đối tác');
  } finally {
    await api.raw('DELETE', `/saved-views/${id}`);
  }
});
