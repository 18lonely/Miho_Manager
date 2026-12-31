import { expect, test, type Api } from '../fixtures';
import { codes } from '../data';
import { btn, click, closeAllDialogs, confirmPop, dialog, expectToast, open, pickIn } from '../ui';

/** Mục 14d kịch bản: bán thanh lý hàng lỗi trên đơn bán — luôn phải duyệt, giữ / xuất / nhập hoàn đúng tình trạng Lỗi. */

test.describe.configure({ mode: 'serial' });

type Balance = { sku: string; variant_id: number; warehouse_id: number; warehouse_name: string; lot_id: number | null; stock_status: string; qty_on_hand: string; qty_reserved: string };

/** [tồn Tốt, đang giữ Tốt, tồn Lỗi, đang giữ Lỗi] của SKU tại kho A. */
async function stock(api: Api, sku: string, run: string) {
  const { items } = await api.get<{ items: Balance[] }>('/inventory/balances', { q: sku, page_size: 50, include_zero: true });
  const at = items.filter((b) => b.sku === sku && b.warehouse_name === `Kho A ${run}`);
  const sum = (status: string, col: 'qty_on_hand' | 'qty_reserved') =>
    at.filter((b) => b.stock_status === status).reduce((s, b) => s + Number(b[col]), 0);
  return [sum('GOOD', 'qty_on_hand'), sum('GOOD', 'qty_reserved'), sum('DEFECTIVE', 'qty_on_hand'), sum('DEFECTIVE', 'qty_reserved')];
}

async function ok(api: Api, method: 'POST' | 'PUT', path: string, data: unknown = {}) {
  const res = await api.raw(method, path, data);
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBeTruthy();
  return res.json();
}

test('TC-TL-01: bán thanh lý trọn vòng — duyệt, giữ, mở lại, xuất, giao thất bại, giao, khách trả', async ({ api, run }) => {
  test.setTimeout(120_000);
  const c = codes(run);
  const skus = [c.sku1d, c.sku2, c.sku3];
  const find = async (sku: string, status: string) =>
    (await api.get<{ items: Balance[] }>('/inventory/balances', { q: sku, page_size: 50 })).items
      .find((b) => b.sku === sku && b.warehouse_name === `Kho A ${run}` && b.stock_status === status && Number(b.qty_on_hand) - Number(b.qty_reserved) >= 1)!;
  const good = await Promise.all(skus.map((s) => find(s, 'GOOD')));
  good.forEach((b, i) => expect(b, `${skus[i]}: còn hàng Tốt ở kho A`).toBeTruthy());
  const wh = good[0].warehouse_id;
  const matched = async () => (JSON.stringify(await api.get('/reports/reconciliation')).match(/"matched":false/g) ?? []).length;
  const recon = await matched();

  // Ghi nhận lỗi: hàng thường, hàng theo lô, hàng theo serial
  const serial = (await api.get('/inventory/serials', { variant_id: good[2].variant_id, warehouse_id: wh })).items[0].serial_no;
  const reason = (await api.get('/lookups')).DAMAGE_REASON[0].id;
  const mark = await ok(api, 'POST', '/damage-reports', {
    warehouse_id: wh, disposition: 'MARK_DEFECTIVE',
    lines: good.map((b, i) => ({ variant_id: b.variant_id, qty: '1', reason_id: reason, lot_id: b.lot_id, serial_nos: i === 2 ? [serial] : [] })),
  });
  await ok(api, 'POST', `/damage-reports/${mark.id}/process`);
  const start = await Promise.all(skus.map((s) => stock(api, s, run)));

  // Lấy khách, kênh, ĐVT từ một đơn đã có
  const sample = await api.get(`/sales-orders/${(await api.get('/sales-orders', { q: run, page_size: 1 })).items[0].id}`);
  const units = await Promise.all(skus.map(async (s) =>
    (await api.get('/options/variants/picker', { q: s, warehouse_id: wh })).items[0]));
  units.forEach((u, i) => expect(Number(u.defective_qty), 'popup chọn sản phẩm trả tồn Lỗi').toBe(start[i][2] - start[i][3]));
  const line = (i: number, stock_status: string, qty = '1') => ({
    variant_id: good[i].variant_id, unit_id: units[i].units.find((u: { is_base: boolean }) => u.is_base).unit_id, qty, stock_status, unit_price: '1000', discount_value: '0',
  });
  const body = (lines: unknown[]) => ({ customer_id: sample.customer_id, channel_id: sample.channel_id, warehouse_id: wh, lines });

  // Tình trạng sai; thiếu hàng Lỗi thì báo rõ là hàng lỗi dù còn hàng Tốt
  expect((await api.raw('POST', '/sales-orders', body([line(0, 'IN_TRANSIT')]))).status()).toBe(400);
  const big = await ok(api, 'POST', '/sales-orders', body([line(0, 'DEFECTIVE', String(start[0][2] + 1))]));
  await ok(api, 'POST', `/sales-orders/${big.id}/confirm`);
  const short = await api.raw('POST', `/sales-orders/${big.id}/approve`, {});
  expect(short.status()).toBe(422);
  expect(await short.text()).toContain(`${c.sku1d} hàng lỗi`);

  // Đơn trộn hàng Tốt và Lỗi, giá trị nhỏ: vẫn phải duyệt, chưa giữ hàng
  const so = await ok(api, 'POST', '/sales-orders', body([line(0, 'GOOD'), line(0, 'DEFECTIVE'), line(1, 'DEFECTIVE'), line(2, 'DEFECTIVE')]));
  expect(so.lines.map((l: { stock_status: string }) => l.stock_status)).toEqual(['GOOD', 'DEFECTIVE', 'DEFECTIVE', 'DEFECTIVE']);
  expect(Number(so.lines[1].defective_qty)).toBe(start[0][2]);
  const path = `/sales-orders/${so.id}`;
  let d = await ok(api, 'POST', `${path}/confirm`);
  expect(d.status).toBe('PENDING_APPROVAL');
  expect(JSON.stringify(d.approval_reasons)).toContain('DEFECTIVE_SALE');
  expect(await stock(api, c.sku1d, run)).toEqual(start[0]);

  // Duyệt → giữ đúng tình trạng; mở lại → nhả đúng tình trạng
  const held = start.map(([g, gr, x, xr], i) => [g, gr + (i === 0 ? 1 : 0), x, xr + 1]);
  const now = () => Promise.all(skus.map((s) => stock(api, s, run)));
  d = await ok(api, 'POST', `${path}/approve`, {});
  expect(d.status).toBe('CONFIRMED');
  expect(await now()).toEqual(held);
  await ok(api, 'POST', `${path}/reopen`);
  expect(await now()).toEqual(start);
  await ok(api, 'POST', `${path}/confirm`);
  d = await ok(api, 'POST', `${path}/approve`, {});

  // Xuất: serial đang Tốt không dùng được cho dòng Lỗi
  const lot = d.reservations.find((r: { line_id: number }) => r.line_id === d.lines[2].id).lot_id;
  const pick = (sn: string) => ({ lines: [
    { order_line_id: d.lines[2].id, qty: '1', lot_id: lot }, { order_line_id: d.lines[3].id, qty: '1', serial_nos: [sn] },
  ] });
  const other = (await api.get('/inventory/serials', { variant_id: good[2].variant_id, warehouse_id: wh })).items[0]?.serial_no;
  if (other) expect((await api.raw('POST', `${path}/ship`, pick(other))).ok()).toBeFalsy();
  await ok(api, 'POST', `${path}/ship`, pick(serial));
  const out = start.map(([g, gr, x, xr], i) => [g - (i === 0 ? 1 : 0), gr, x - 1, xr]);
  expect(await now()).toEqual(out);

  // Giao thất bại → hàng về đúng tình trạng Lỗi, rồi xuất lại và giao thành công
  const handover = { carrier_id: sample.carrier_id, tracking_no: `TL${run}` };
  await ok(api, 'POST', `${path}/handover`, handover);
  await ok(api, 'POST', `${path}/fail`, { note: 'E2E' });
  await ok(api, 'POST', `${path}/return-to-stock`, { note: 'E2E' });
  expect(await now()).toEqual(start);
  await ok(api, 'POST', `${path}/ship`, pick(serial));
  await ok(api, 'POST', `${path}/handover`, handover);
  d = await ok(api, 'POST', `${path}/deliver`);
  expect(d.status).toBe('DELIVERED');
  expect(Number(d.lines[1].cogs_amount), 'giá vốn hàng lỗi vẫn ghi nhận').toBeGreaterThan(0);

  // Khách trả lại hàng thanh lý: không nhập về Tốt được
  const origin = await api.get('/returns/origin', { return_type: 'CUSTOMER_RETURN', origin_id: so.id });
  expect(origin.lines.map((l: { stock_status: string }) => l.stock_status)).toEqual(['GOOD', 'DEFECTIVE', 'DEFECTIVE', 'DEFECTIVE']);
  const back = (item_condition?: string) => ({
    return_type: 'CUSTOMER_RETURN', origin_id: so.id, settlement: 'DEBT_OFFSET',
    lines: [{ origin_line_id: d.lines[1].id, qty: '1', item_condition }, { origin_line_id: d.lines[3].id, qty: '1', item_condition, serial_nos: [serial] }],
  });
  const denied = await api.raw('POST', '/returns', back('GOOD'));
  expect(denied.status()).toBe(400);
  expect(await denied.text()).toContain('chỉ nhập lại tình trạng Lỗi');
  const ret = await ok(api, 'POST', '/returns', back());
  await ok(api, 'POST', `/returns/${ret.id}/confirm`);
  await ok(api, 'POST', `/returns/${ret.id}/complete`);
  expect(await now()).toEqual(out.map(([g, gr, x, xr], i) => [g, gr, x + (i === 1 ? 0 : 1), xr]));

  // Sổ kho, công nợ vẫn khớp sổ cái
  expect(await matched()).toBe(recon);
});

test('TC-TL-02: màn đơn bán — chọn hàng Lỗi trên dòng, nhắc phải duyệt, duyệt, xuất, trả hàng khoá tình trạng', async ({ page, api, run }) => {
  test.setTimeout(150_000);
  const c = codes(run);
  const [, , defective, held] = await stock(api, c.sku1d, run);
  expect(defective - held, 'còn hàng Lỗi từ test trước').toBeGreaterThanOrEqual(1);
  const wh = (await api.get('/inventory/balances', { q: c.sku1d, page_size: 50 })).items.find((b: Balance) => b.warehouse_name === `Kho A ${run}`).warehouse_id;
  const sample = await api.get(`/sales-orders/${(await api.get('/sales-orders', { q: run, page_size: 1 })).items[0].id}`);
  const unit = (await api.get('/options/variants/picker', { q: c.sku1d, warehouse_id: wh })).items[0];
  const so = await ok(api, 'POST', '/sales-orders', {
    customer_id: sample.customer_id, channel_id: sample.channel_id, warehouse_id: wh,
    lines: [{ variant_id: unit.id, unit_id: unit.units.find((u: { is_base: boolean }) => u.is_base).unit_id, qty: '1', unit_price: '1000' }],
  });

  await open(page, `/sales/orders?open=${so.id}`);
  const d = dialog(page, /^Đơn/);
  const line = d.locator('.miho-order-lines-table tbody tr').first();
  await expect(line).toContainText('Tồn:');
  await expect(d.getByText('Đơn có hàng lỗi bán thanh lý')).toHaveCount(0);

  // Popup chọn sản phẩm hiện số hàng Lỗi
  await btn(d, 'Chọn sản phẩm').first().click();
  const pp = dialog(page, 'Chọn sản phẩm vào đơn hàng');
  await pp.getByPlaceholder(/Tìm tên sản phẩm, mã SKU/).fill(c.sku1d);
  await expect(pp.locator('.miho-picker-row').filter({ hasText: c.sku1d }).first()).toContainText(`Lỗi: ${defective - held}`);
  await pp.locator('.ant-modal-close').click();

  await pickIn(page, line.locator('.miho-order-lines-col-status .ant-select'), 'Lỗi', { search: '' });
  await expect(line).toContainText(`Tồn lỗi: ${defective - held}`);
  await expect(d.getByText('Đơn có hàng lỗi bán thanh lý nên phải được duyệt')).toBeVisible();
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, 'Đơn cần duyệt, đã gửi duyệt');
  await expect(d.locator('.ant-alert').filter({ hasText: 'Bán thanh lý hàng lỗi' })).toBeVisible();
  expect((await api.get(`/sales-orders/${so.id}`)).lines[0].stock_status).toBe('DEFECTIVE');

  await click(d, 'Duyệt');
  const pop = page.locator('.ant-popconfirm:visible');
  if (await pop.waitFor({ timeout: 1500 }).then(() => true).catch(() => false)) await confirmPop(page, 'Duyệt');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expect(d.locator('.miho-defective-tag').first()).toBeVisible();
  await click(d, 'Xuất kho');
  const sh = dialog(page, /Xuất kho đơn/);
  await expect(sh.locator('.miho-defective-tag')).toBeVisible();
  await click(sh, 'Xác nhận xuất');
  await confirmPop(page, 'Xuất kho');
  await expectToast(page, 'Đã xuất kho cho đơn');
  expect((await stock(api, c.sku1d, run))[2]).toBe(defective - 1);
  await closeAllDialogs(page);

  await ok(api, 'POST', `/sales-orders/${so.id}/handover`, { carrier_id: sample.carrier_id, tracking_no: `TL2${run}` });
  await ok(api, 'POST', `/sales-orders/${so.id}/deliver`);
  await open(page, `/sales/returns?origin=${so.id}`);
  const r = dialog(page);
  await expect(r.getByText('Hàng đã bán thanh lý')).toBeVisible();
  await expect(r.locator('.miho-return-cond-cell .ant-select')).toHaveClass(/ant-select-disabled/);
  await expect(r.locator('.miho-return-cond-cell .ant-select')).toContainText('Lỗi');
  await closeAllDialogs(page);
});
