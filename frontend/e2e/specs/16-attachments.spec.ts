import { Api, expect, test } from '../fixtures';
import { USER_PASSWORD } from '../env';
import { chooseFile, pngFile } from '../files';
import { click, closeAllDialogs, confirmPop, dialog, expectToast, formItem, open, pick } from '../ui';

/** Mục 14c kịch bản: file đính kèm trên chứng từ — quyền xem / gắn / gỡ qua API, thao tác trên từng màn. */

test.describe.configure({ mode: 'serial' });

const DOCS: [string, string, string][] = [
  ['SALES_ORDER', '/sales-orders', '/sales/orders'],
  ['PURCHASE_ORDER', '/purchase-orders', '/purchase/orders'],
  ['STOCK_DOCUMENT', '/stock-documents?kind=receipt', '/inventory/receipts'],
  ['STOCK_DOCUMENT', '/stock-documents?kind=issue', '/inventory/issues'],
  ['STOCK_TRANSFER', '/stock-transfers', '/inventory/transfers'],
  ['RETURN_ORDER', '/returns?return_type=CUSTOMER_RETURN', '/sales/returns'],
  ['RETURN_ORDER', '/returns?return_type=EXCHANGE', '/sales/exchanges'],
  ['RETURN_ORDER', '/returns?return_type=SUPPLIER_RETURN', '/purchase/returns'],
  ['LANDED_COST', '/landed-costs', '/purchase/landed-costs'],
  ['COD_SETTLEMENT', '/cod-settlements', '/sales/cod'],
  ['CASH_VOUCHER', '/cash-vouchers', '/cash/vouchers'],
  ['EXPENSE', '/expenses', '/expenses/list'],
];
const q = (entity_type: string, entity_id: number) => ({ entity_type, entity_id });

test('TC-ATT-01: quyền — theo đúng quyền và phạm vi của chứng từ, không gắn được file của người khác', async ({ api, run }) => {
  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  const { items } = await api.get('/stock-documents', { kind: 'receipt', page_size: 200 });
  const inA = items.find((d: { warehouse_name: string }) => d.warehouse_name.includes(`Kho A ${run}`));
  const inB = items.find((d: { warehouse_name: string }) => d.warehouse_name.includes(`Kho B ${run}`));
  const so = (await api.get('/sales-orders', { page_size: 100 })).items.find((d: { warehouse_name: string }) => d.warehouse_name.includes(`Kho A ${run}`));
  const cv = (await api.get('/cash-vouchers')).items[0];
  expect(inA && inB && so && cv, 'cần dữ liệu từ các spec trước').toBeTruthy();

  // Kho được gán: gắn được file của mình, gắn lại cùng file không tạo dòng trùng
  const mine = await kho.upload(pngFile('thu-kho.png'));
  let res = await kho.raw('POST', '/attachments', { ...q('STOCK_DOCUMENT', inA.id), file_id: mine });
  expect(res.status(), await res.text()).toBe(200);
  const count = (await res.json()).items.length;
  res = await kho.raw('POST', '/attachments', { ...q('STOCK_DOCUMENT', inA.id), file_id: mine });
  const list = (await res.json()).items;
  expect(list).toHaveLength(count);

  // File người khác tải: không gắn được (nếu gắn được là lấy được link)
  const admins = await api.upload(pngFile('cua-admin.png'));
  res = await kho.raw('POST', '/attachments', { ...q('STOCK_DOCUMENT', inA.id), file_id: admins });
  expect(res.status()).toBe(400);

  // Kho không được gán và loại chứng từ không có quyền: không xem, không gắn, không gỡ
  const att = (await (await api.raw('POST', '/attachments', { ...q('STOCK_DOCUMENT', inB.id), file_id: admins })).json()).items.at(-1);
  for (const [type, id] of [['STOCK_DOCUMENT', inB.id], ['CASH_VOUCHER', cv.id]] as const) {
    expect((await kho.raw('GET', `/attachments?entity_type=${type}&entity_id=${id}`)).status(), type).toBe(403);
    expect((await kho.raw('POST', '/attachments', { ...q(type, id), file_id: mine })).status(), type).toBe(403);
  }
  expect((await kho.raw('DELETE', `/attachments/${att.id}`)).status()).toBe(403);
  // Đơn bán của kho mình: xem được để xuất hàng nhưng không có quyền sửa đơn nên không gắn được
  expect((await kho.get('/attachments', q('SALES_ORDER', so.id))).can_edit).toBe(false);
  expect((await kho.raw('POST', '/attachments', { ...q('SALES_ORDER', so.id), file_id: mine })).status()).toBe(403);
  expect((await api.get('/attachments', q('STOCK_DOCUMENT', inB.id))).items.map((x: { id: number }) => x.id)).toContain(att.id);

  // Loại / id không có thật
  expect((await api.raw('GET', '/attachments?entity_type=USERS&entity_id=1')).status()).toBe(400);
  expect((await api.raw('GET', '/attachments?entity_type=EXPENSE&entity_id=99999999')).status()).toBe(404);
  expect((await api.raw('DELETE', '/attachments/99999999')).status()).toBe(404);

  // Dọn: người gắn gỡ được; ghi nhật ký kèm số chứng từ
  expect((await kho.raw('DELETE', `/attachments/${list.at(-1).id}`)).status()).toBe(200);
  expect((await api.raw('DELETE', `/attachments/${att.id}`)).status()).toBe(200);
  const log = JSON.stringify((await api.get('/monitor/activity', { page_size: 20 })).items);
  expect(log).toContain('DETACH');
  expect(log).toContain(inB.code);
  await kho.dispose();
});

test('TC-ATT-02: mỗi loại chứng từ — tải lên, xem, gỡ trên popup chi tiết', async ({ page, api }) => {
  test.setTimeout(300_000);
  for (const [type, url, path] of DOCS) {
    await test.step(`${type} ${path}`, async () => {
      const doc = (await api.get(url)).items[0];
      expect(doc, `${url}: có chứng từ từ các spec trước`).toBeTruthy();
      await open(page, `${path}?open=${doc.id}`);
      const d = dialog(page);
      await expect(d.getByText('File đính kèm').first()).toBeVisible();
      const name = `dk-${type.toLowerCase()}-${doc.id}.png`;
      await chooseFile(page, d.locator('.miho-attachments-panel').getByRole('button', { name: /Tải|Thêm/ }).first(), pngFile(name));
      const line = d.locator('.miho-attachments-panel').getByText(name);
      await expect(line).toBeVisible();
      const saved = (await api.get('/attachments', q(type, doc.id))).items.find((x: { original_name: string }) => x.original_name === name);
      expect(saved, `${type}: đã lưu trên máy chủ`).toBeTruthy();
      // Link mở được và là đúng ảnh
      const file = await page.request.get(saved.url);
      expect(file.headers()['content-type']).toBe('image/png');
      await d.locator('.miho-attachments-panel').getByRole('button', { name: /^Gỡ/ }).last().click();
      await confirmPop(page, 'Gỡ');
      await expectToast(page, /[Gg]ỡ/);
      await expect(line).toHaveCount(0);
      await closeAllDialogs(page); // không được hỏi "Đóng mà không lưu?"
    });
  }
});

test('Ô chọn đối tác: gõ tìm trên máy chủ được đối tác ngoài 50 dòng đầu, đang chọn luôn hiện tên', async ({ page, api }) => {
  const first = (await api.get('/options/partners')).items.map((x: { id: number }) => x.id);
  const customers = (await api.get('/partners', { kind: 'customer', page_size: 200 })).items;
  const target = customers.find((x: { id: number }) => !first.includes(x.id)) ?? customers[0];
  await open(page, '/debts/receivable');
  await click(page, 'Nhập số dư đầu kỳ');
  const d = dialog(page, /Nhập số dư đầu kỳ/);
  await pick(page, d, 'Đối tác', target.code);
  const chosen = d.locator('.ant-select-selection-item').first();
  await expect(chosen).toContainText(target.code);
  await page.waitForTimeout(800); // danh sách tải lại sau khi chọn: tên vẫn phải còn
  await expect(chosen).toContainText(target.code);
  await closeAllDialogs(page);

  // Mở lại chứng từ đã lưu: hiện mã + tên, không phải số id
  const bill = (await api.get('/expenses', { page_size: 100 })).items.find((x: { settle_mode: string }) => x.settle_mode === 'PAYABLE');
  const saved = await api.get(`/expenses/${bill.id}`);
  await open(page, `/expenses/list?open=${bill.id}`);
  await expect(formItem(dialog(page), 'Nhà cung cấp').locator('.ant-select-selection-item')).toContainText(saved.partner_name);
  await closeAllDialogs(page);
});
