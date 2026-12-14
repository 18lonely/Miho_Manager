import { expect, openSession, test } from '../fixtures';
import { codes } from '../data';
import { recall, remember } from '../env';
import { xlsxFile } from '../files';
import { expectPrint, expectTitleStatus, importExcel, reasonDialog } from '../flows';
import {
  btn, choose, click, closeAllDialogs, confirmPop, date, dialog, expectToast, field, fill, open, pick, pickIn, row, rowDeleteBtn,
  search, today, desc } from '../ui';
import type { Locator, Page } from '@playwright/test';

/** Mục 8 kịch bản: bảng giá, đơn bán (mọi trạng thái), chi phí đơn, thu tiền, trả / đổi hàng, đối soát COD. */

test.describe.configure({ mode: 'serial' });

const section = (d: Locator, title: string) => d.locator('section').filter({ has: d.page().locator('.miho-form-section-head', { hasText: title }) });
const soDialog = (page: Page) => dialog(page, /Tạo đơn bán hàng|^Đơn [A-Z]/);

test('TC-PL-01..04: bảng giá — thêm, dòng giá, import, ngừng dùng, xoá', async ({ page, run }) => {
  const c = codes(run);
  const uid = Date.now().toString(36).slice(-3).toUpperCase(); // chạy lại trên cùng run không trùng mã
  c.priceList = `${c.priceList}${uid}`;
  await open(page, '/sales/price-lists');
  const create = async (code: string, withLines: boolean) => {
    await click(page, 'Thêm bảng giá');
    const d = dialog(page, 'Thêm bảng giá');
    await fill(d, 'Mã', code);
    await fill(d, 'Tên', `Bảng giá ${code}`);
    await pick(page, d, 'Áp dụng cho loại khách hàng', c.customerType);
    await date(d, 'Hiệu lực từ', '01/01/2026');
    if (withLines) {
      const rows = d.locator('div.ant-row:not(.ant-form-item-row)').filter({ has: page.getByPlaceholder('Giá chưa VAT') });
      for (const [i, [unit, price]] of ([[`Cái E2E ${run}`, 140_000], [`Hộp ${run}`, 1_300_000]] as const).entries()) {
        await click(d, 'Thêm dòng giá');
        const r = rows.nth(i);
        await pickIn(page, r.locator('.ant-select').first(), c.sku1d, { search: c.sku1d });
        await pickIn(page, r.locator('.ant-select').nth(1), unit, { search: '' });
        await r.getByPlaceholder('Giá chưa VAT').fill(String(price));
      }
    }
    await click(d, 'Lưu');
    await expectToast(page, 'Đã lưu bảng giá');
  };
  await create(c.priceList, true);
  await closeAllDialogs(page);

  // Mở lại: import dòng giá cho SP1-Xanh
  await search(page, c.priceList);
  await row(page, c.priceList).locator('a').first().click();
  const d = dialog(page, 'Bảng giá');
  await importExcel(page, btn(d, 'Import dòng giá'), {
    bad: await xlsxFile('gia-loi.xlsx', ['SKU *', 'Giá bán *'], [[c.sku1x, 145000], ['KHONG-CO', 1]]),
    good: await xlsxFile('gia.xlsx', ['SKU *', 'Giá bán *'], [[c.sku1x, 145000]]),
    toast: /Đã cập nhật 1/,
  });
  await closeAllDialogs(page);

  // Bảng giá tạm: tắt "Đang dùng" rồi xoá
  await create(`BGT${run}${uid}`, false);
  await closeAllDialogs(page);
  await search(page, `BGT${run}${uid}`);
  await row(page, `BGT${run}${uid}`).locator('a').first().click();
  const t = dialog(page, 'Bảng giá');
  await field(t, 'Đang dùng').click();
  await click(t, 'Lưu');
  await expectToast(page, 'Đã lưu bảng giá');
  await closeAllDialogs(page);
  await rowDeleteBtn(row(page, `BGT${run}${uid}`)).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá bảng giá');
});

/** Tạo đơn bán qua popup chọn khách hàng và popup chọn sản phẩm. */
async function newOrder(page: Page, run: string, o: {
  customer: string; items: { sku: string; qty: number }[]; cod?: boolean;
}) {
  const c = codes(run);
  await click(page, 'Tạo đơn');
  const d = soDialog(page);
  const info = section(d, 'Thông tin đơn hàng');
  await info.locator('.miho-picker-trigger').first().click();
  const cp = dialog(page, 'Chọn khách hàng');
  await cp.getByPlaceholder(/Tìm theo tên, mã KH/).fill(o.customer);
  // Tìm theo mã KH; dòng kết quả hiển thị tên (+ mã). Chờ đúng dòng của khách cần chọn (danh sách cũ còn hiện trong lúc debounce)
  const name = o.customer === c.kh1 ? `Khách E2E 1 ${run}` : o.customer === c.kh2 ? `Khách E2E 2 ${run}` : o.customer;
  const hit = cp.locator('.miho-picker-row').filter({ hasText: name });
  await expect(hit).toHaveCount(1);
  await hit.click();
  await expect(info.locator('.miho-picker-trigger')).toContainText(name);
  await expect(dialog(page, 'Chọn khách hàng')).toHaveCount(0);
  await pick(page, info, 'Kênh bán', c.channel);
  await pick(page, info, 'Kho xuất', c.whA);
  await date(info, 'Giao dự kiến', today());

  const ship = section(d, 'Giao nhận & thu tiền');
  if (o.cod) {
    await choose(page, ship, 'Bên thu tiền', 'ĐVVC thu hộ (COD)');
    await pick(page, ship, 'Đơn vị vận chuyển', c.carrier);
  }
  await fill(ship, 'Ghi chú nội bộ', `E2E ${run}`);

  await btn(section(d, 'Chi tiết hàng hoá & thanh toán'), 'Chọn sản phẩm').first().click();
  const pp = dialog(page, 'Chọn sản phẩm vào đơn hàng');
  for (const it of o.items) {
    await pp.getByPlaceholder(/Tìm tên sản phẩm, mã SKU/).fill(it.sku);
    const r = pp.locator('.miho-picker-row').filter({ hasText: it.sku }).first();
    await r.locator('.miho-qty-stepper input').fill(String(it.qty));
    await expect(r).toHaveClass(/selected/);
  }
  await pp.getByRole('button', { name: /Thêm \d+ sản phẩm vào đơn/ }).click();
  await expect(d.locator('.miho-order-lines-table tbody tr')).toHaveCount(o.items.length);
  return d;
}

async function orderCode(d: Locator) {
  return (await d.locator('.ant-modal-title').innerText()).match(/[A-Z]+\d{6,}/)?.[0] ?? '';
}

test('TC-SO-01..09: tạo đơn, giá theo bảng giá, cần duyệt, từ chối, xác nhận, mở lại', async ({ page, browser, api, run }) => {
  const c = codes(run);
  await open(page, '/sales/orders');
  const d = await newOrder(page, run, { customer: c.kh1, items: [{ sku: c.sku1d, qty: 3 }] });
  const line = d.locator('.miho-order-lines-table tbody tr').first();
  await expect(line.getByPlaceholder('Đơn giá')).toHaveValue('140.000');

  // Chiết khấu 25% vượt ngưỡng 20% → cần duyệt
  await pickIn(page, line.locator('.miho-order-lines-col-disc .ant-select'), '%', { search: '' });
  await line.locator('.miho-order-lines-col-disc input.ant-input-number-input').fill('25');
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, 'Đơn cần duyệt, đã gửi duyệt');
  await expectTitleStatus(d, 'Chờ duyệt');
  await expect(d.locator('.ant-alert').filter({ hasText: 'Đơn cần duyệt vì' })).toBeVisible();
  const code = await orderCode(d);
  remember('so1', code);
  const id = (await api.get<{ items: { id: number; code: string }[] }>('/sales-orders', { q: code })).items[0].id;
  remember('so1id', id);
  await closeAllDialogs(page);

  // Người duyệt từ chối
  const approver = await openSession(browser, `e2e.duyet.${run.toLowerCase()}`);
  await approver.page.goto(`/sales/orders?open=${id}`);
  const ad = soDialog(approver.page);
  await click(ad, 'Từ chối');
  await expectToast(approver.page, 'Đã cập nhật đơn hàng');
  await expect(ad.locator('.ant-alert').filter({ hasText: 'Đơn bị từ chối duyệt' })).toBeVisible();
  await approver.ctx.close();

  // Bỏ chiết khấu → xác nhận được, giữ hàng
  await page.goto(`/sales/orders?open=${id}`);
  const d2 = soDialog(page);
  await d2.locator('.miho-order-lines-table tbody tr').first().locator('.miho-order-lines-col-disc input.ant-input-number-input').fill('0');
  await click(d2, 'Lưu & xác nhận');
  await expectToast(page, 'Đã xác nhận đơn và giữ hàng');
  await expectTitleStatus(d2, 'Đã xác nhận');

  await click(d2, 'Mở lại để sửa');
  await confirmPop(page, 'Mở lại');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expectTitleStatus(d2, 'Nháp');
  await click(d2, 'Lưu & xác nhận');
  await expectToast(page, 'Đã xác nhận đơn và giữ hàng');
  await closeAllDialogs(page);
});

test('TC-SO-10..19: xuất kho, bàn giao, đã giao, chi phí đơn, thu tiền, in', async ({ page, run }) => {
  const c = codes(run);
  await page.goto(`/sales/orders?open=${recall('so1id')}`);
  const d = soDialog(page);
  await click(d, 'Xuất kho');
  const sh = dialog(page, /Xuất kho đơn/);
  await fill(sh, 'Ghi chú phiếu xuất', 'E2E');
  await click(sh, 'Xác nhận xuất');
  await confirmPop(page, 'Xuất kho');
  await expectToast(page, 'Đã xuất kho cho đơn');
  await expectTitleStatus(d, 'Đã xuất hàng');

  await click(d, 'Bàn giao ĐVVC');
  let m = dialog(page, 'Bàn giao ĐVVC');
  await pick(page, m, 'Đơn vị vận chuyển', c.carrier);
  await fill(m, 'Mã vận đơn', `VD${run}1`);
  await click(m, 'Lưu');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expectTitleStatus(d, 'Đang vận chuyển');

  await click(d, 'Đã giao');
  await confirmPop(page, 'Đã giao');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expectTitleStatus(d, 'Đã giao');

  for (const tab of [/^Sản phẩm/, /^Thanh toán/, /^Chi phí đơn/, /^Chứng từ kho/, /^Lịch sử/]) {
    await d.getByRole('tab', { name: tab }).click();
    await expect(d.locator('.ant-tabs-tabpane-active')).toBeVisible();
  }
  await expect(d.locator('.ant-tabs-tabpane-active').locator('.ant-table-row').first()).toBeVisible();

  // Chi phí đơn: thêm, sửa, xoá
  await d.getByRole('tab', { name: /^Chi phí đơn/ }).click();
  const pane = d.locator('.ant-tabs-tabpane-active');
  await click(pane, 'Thêm chi phí');
  let cd = dialog(page, 'Thêm chi phí đơn hàng');
  await pick(page, cd, 'Loại chi phí', 'Phí vận chuyển thực trả');
  await pick(page, cd, /Đối tượng nhận/, c.collector);
  await fill(cd, 'Số tiền (chưa VAT)', 30_000);
  await click(cd, 'Lưu');
  await expectToast(page, 'Đã cập nhật chi phí đơn hàng');
  await expect(pane.locator('.ant-descriptions').filter({ hasText: 'Chi phí đơn' })).toContainText('30.000');
  await pane.locator('.ant-table-row').first().getByRole('button', { name: 'Sửa' }).click();
  cd = dialog(page, 'Sửa chi phí đơn hàng');
  await fill(cd, 'Số tiền (chưa VAT)', 25_000);
  await click(cd, 'Lưu');
  await expectToast(page, 'Đã cập nhật chi phí đơn hàng');
  await click(pane, 'Thêm chi phí');
  cd = dialog(page, 'Thêm chi phí đơn hàng');
  await pick(page, cd, 'Loại chi phí', 'Đóng gói');
  await fill(cd, 'Số tiền (chưa VAT)', 5_000);
  await click(cd, 'Lưu');
  await expectToast(page, 'Đã cập nhật chi phí đơn hàng');
  await pane.locator('.ant-table-row').filter({ hasText: 'Đóng gói' }).locator('button.ant-btn-dangerous').click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã cập nhật chi phí đơn hàng');

  // Thu tiền hai lần
  for (const amount of [200_000, null]) {
    await click(d, 'Thu tiền');
    m = dialog(page, 'Thu tiền đơn');
    await pick(page, m, 'Quỹ', c.cashTM);
    if (amount) await field(m, /^Số tiền/).fill(String(amount));
    await pick(page, m, 'Hình thức', 'Tiền mặt');
    await click(m, 'Lưu');
    await expectToast(page, /Đã (lập|ghi sổ|thu|cập nhật)/);
  }
  await expect(btn(d, 'Thu tiền')).toHaveCount(0);

  // In 3 mẫu
  for (const fmt of ['Đơn hàng (A4)', 'Phiếu giao (A5)', 'Bill K80']) {
    await click(d, 'In');
    await expectPrint(page, page.getByRole('menuitem', { name: fmt }), recall('so1'));
  }

  await desc(d, 'Khách hàng').locator('a').first().click();
  await expect(dialog(page, new RegExp(`${c.kh1} — `))).toBeVisible();
  await closeAllDialogs(page);
});

test('TC-SO-20..23: đơn COD giao thất bại, giao lại, nhập hoàn kho, huỷ đơn', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/sales/orders');
  const d = await newOrder(page, run, { customer: c.kh2, items: [{ sku: c.sku1d, qty: 1 }], cod: true });
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, 'Đã xác nhận đơn và giữ hàng');
  await click(d, 'Xuất kho');
  await click(dialog(page, /Xuất kho đơn/), 'Xác nhận xuất');
  await confirmPop(page, 'Xuất kho');
  await expectToast(page, 'Đã xuất kho cho đơn');
  await click(d, 'Bàn giao ĐVVC');
  let m = dialog(page, 'Bàn giao ĐVVC');
  await fill(m, 'Mã vận đơn', `VD${run}2`);
  await click(m, 'Lưu');
  await expectToast(page, 'Đã cập nhật đơn hàng');

  await click(d, 'Giao thất bại');
  await confirmPop(page, 'Giao thất bại');
  await expectTitleStatus(d, /Giao thất bại/);
  await click(d, 'Giao lại');
  m = dialog(page, 'Bàn giao ĐVVC');
  await fill(m, 'Mã vận đơn', `VD${run}3`);
  await click(m, 'Lưu');
  await expectTitleStatus(d, 'Đang vận chuyển');
  await click(d, 'Giao thất bại');
  await confirmPop(page, 'Giao thất bại');

  await click(d, 'Nhập hoàn kho');
  m = dialog(page, /Nhập hoàn kho/);
  await fill(m, 'Phí ship chiều về (công ty chịu)', 20_000);
  await fill(m, 'Ghi chú', 'Khách không nhận');
  await click(m, 'Lưu');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expect(btn(d, 'Xuất kho lại')).toBeVisible();

  await click(d, 'Huỷ đơn');
  m = dialog(page, 'Huỷ đơn');
  await pick(page, m, 'Lý do huỷ', 'Giao thất bại');
  await click(m, 'Lưu');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expectTitleStatus(d, 'Đã huỷ');
  await expect(d.locator('.ant-descriptions').filter({ hasText: 'Lý do huỷ' })).toBeVisible();
  await closeAllDialogs(page);
});

test('TC-SO-24..28: huỷ đơn đã thu tiền (giữ trả trước), xoá nháp, vượt tồn, đơn COD đã giao', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/sales/orders');

  // Đơn đã thu tiền rồi huỷ: giữ làm tiền khách trả trước (dùng ở TC-DB-04)
  let d = await newOrder(page, run, { customer: c.kh2, items: [{ sku: c.sku1x, qty: 1 }] });
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, 'Đã xác nhận đơn và giữ hàng');
  await click(d, 'Thu tiền');
  let m = dialog(page, 'Thu tiền đơn');
  await pick(page, m, 'Quỹ', c.cashTM);
  await click(m, 'Lưu');
  await expectToast(page, /Đã (lập|ghi sổ|thu|cập nhật)/);
  await click(d, 'Huỷ đơn');
  m = dialog(page, 'Huỷ đơn');
  await pick(page, m, 'Lý do huỷ', 'Khách huỷ');
  await choose(page, m, /Đơn đã thu/, 'Giữ làm tiền khách trả trước');
  await click(m, 'Lưu');
  await expectToast(page, 'Đã cập nhật đơn hàng');
  await expectTitleStatus(d, 'Đã huỷ');
  await closeAllDialogs(page);

  // Xoá nháp
  d = await newOrder(page, run, { customer: c.kh1, items: [{ sku: c.sku1x, qty: 1 }] });
  await click(d, 'Lưu nháp');
  await expectToast(page, 'Đã lưu đơn');
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await closeAllDialogs(page);

  // Vượt tồn (giữ tổng đơn dưới ngưỡng duyệt 5 triệu, KH2 không đặt hạn mức nợ, để đi tới bước kiểm tồn)
  d = await newOrder(page, run, { customer: c.kh2, items: [{ sku: c.sku1x, qty: 30 }] });
  await click(d, 'Lưu & xác nhận');
  await expect(page.locator('.ant-message-notice-error').filter({ hasText: /chỉ còn|khả dụng|không đủ/ }).first()).toBeVisible();
  // Đơn đã lưu nháp trước khi xác nhận lỗi: xoá để không chặn đóng kỳ
  if (await btn(d, 'Xoá nháp').count()) {
    await click(d, 'Xoá nháp');
    await confirmPop(page, 'Xoá');
  }
  await closeAllDialogs(page);

  // Đơn COD của KH1 giao xong, dùng cho đối soát COD
  d = await newOrder(page, run, { customer: c.kh1, items: [{ sku: c.sku1x, qty: 1 }], cod: true });
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, 'Đã xác nhận đơn và giữ hàng');
  const code = await orderCode(d);
  remember('soCod', code);
  await click(d, 'Xuất kho');
  await click(dialog(page, /Xuất kho đơn/), 'Xác nhận xuất');
  await confirmPop(page, 'Xuất kho');
  await click(d, 'Bàn giao ĐVVC');
  m = dialog(page, 'Bàn giao ĐVVC');
  await fill(m, 'Mã vận đơn', `VD${run}4`);
  await click(m, 'Lưu');
  await click(d, 'Đã giao');
  await confirmPop(page, 'Đã giao');
  await expectTitleStatus(d, 'Đã giao');
  await closeAllDialogs(page);
});

test('TC-RT-01..06: khách trả hàng — trừ công nợ, hoàn tiền, vượt số đã mua, huỷ, xoá nháp', async ({ page, run }) => {
  const c = codes(run);
  await page.goto(`/sales/orders?open=${recall('so1id')}`);
  await click(soDialog(page), 'Trả hàng');
  await expect(page).toHaveURL(/\/sales\/returns/);
  const create = async (qty: number, refund: boolean, fromOrder = false) => {
    if (!fromOrder) await click(page, 'Tạo phiếu trả');
    const d = dialog(page, /Tạo phiếu — khách trả hàng|Phiếu trả /);
    if (!fromOrder) await pickIn(page, field(d, 'Đơn bán gốc'), recall('so1'), { search: recall('so1') });
    await pick(page, d, 'Lý do', 'Hàng lỗi');
    await d.getByLabel(refund ? 'Hoàn tiền (lập phiếu chi)' : 'Trừ công nợ').check();
    if (refund) await pick(page, d, 'Quỹ chi hoàn tiền', c.cashTM);
    const r = d.locator('.ant-table-row').filter({ hasText: c.sku1d });
    await r.locator('.ant-input-number-input').fill(String(qty));
    await r.locator('.ant-input-number-input').blur(); // ô số kẹp về "còn trả được" khi rời ô
    return d;
  };
  let d = await create(1, false, true);
  await expect(field(d, 'Đơn bán gốc')).toBeVisible();
  await pickIn(page, d.locator('.ant-table-row').filter({ hasText: c.sku1d }).locator('.ant-select').first(), 'Lỗi', { search: '' });
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, /xác nhận|Đã lưu/);
  await click(d, 'Nhập hàng & hoàn tất');
  await confirmPop(page, 'Hoàn tất');
  await expectToast(page, 'Đã hoàn tất phiếu');
  await expect(desc(d, 'Phiếu kho').locator('a').first()).toBeVisible();
  await closeAllDialogs(page);

  d = await create(1, true);
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, /xác nhận|Đã lưu/);
  await click(d, 'Nhập hàng & hoàn tất');
  await confirmPop(page, 'Hoàn tất');
  await expectToast(page, 'Đã hoàn tất phiếu');
  await expect(desc(d, 'Phiếu chi hoàn tiền').locator('a').first()).toBeVisible();
  await closeAllDialogs(page);

  // Còn trả được 1: ô SL không cho nhập quá
  d = await create(5, false);
  await expect(d.locator('.ant-table-row').filter({ hasText: c.sku1d }).locator('.ant-input-number-input')).toHaveValue('1');
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);

  d = await create(1, false);
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, /xác nhận|Đã lưu/);
  await click(d, 'Huỷ phiếu');
  await reasonDialog(page, 'Huỷ phiếu trả', 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu');
  await closeAllDialogs(page);
});

test('TC-EX-01..04: khách đổi hàng — đơn giao đổi', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/sales/exchanges');
  await click(page, 'Tạo phiếu đổi');
  const d = dialog(page, /Tạo phiếu — khách đổi hàng|Phiếu đổi /);
  await pickIn(page, field(d, 'Đơn bán gốc'), recall('soCod'), { search: recall('soCod') });
  await d.locator('.ant-table-row').filter({ hasText: c.sku1x }).locator('.ant-input-number-input').fill('1');
  const nl = d.locator('.ant-space.miho-flex').first();
  await pickIn(page, nl.locator('.ant-select').first(), c.sku1d, { search: c.sku1d });
  await nl.getByPlaceholder('SL', { exact: true }).fill('1');
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, /xác nhận|Đã lưu/);
  const link = desc(d, 'Đơn giao đổi').locator('a').first();
  await expect(link).toBeVisible();
  await click(d, 'Nhận hàng về & hoàn tất');
  await confirmPop(page, 'Hoàn tất');
  await expectToast(page, 'Đã hoàn tất phiếu');
  await link.click();
  await expect(page).toHaveURL(/\/sales\/orders/);
  const so = soDialog(page);
  await desc(so, 'Đơn giao đổi của phiếu').locator('a').first().click();
  await expect(page).toHaveURL(/\/sales\/exchanges/);
  await closeAllDialogs(page);
});

test('TC-COD-01..08: đối soát COD — thêm đơn trong kỳ, xác nhận, nhận tiền, huỷ', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/sales/cod');
  const create = async () => {
    await click(page, 'Tạo phiếu');
    const d = dialog(page, /Tạo phiếu đối soát COD \/ sàn|Đối soát /);
    await expect(btn(d, 'Thêm mọi đơn còn phải thu trong kỳ')).toBeDisabled();
    await pick(page, d, 'ĐVVC / sàn', c.collector);
    await fill(d, 'Mã bảng kê', `BK${run}`);
    await click(d, 'Thêm mọi đơn còn phải thu trong kỳ');
    await expect(d.locator('.ant-table-row').filter({ hasText: recall('soCod') })).toBeVisible();
    return d;
  };
  let d = await create();
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);

  d = await create();
  await click(d, 'Lưu & xác nhận');
  await confirmPop(page, 'Xác nhận');
  await expectToast(page, /Đã xác nhận/);
  await click(d, 'Huỷ phiếu');
  await reasonDialog(page, /Huỷ phiếu/, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu');
  await closeAllDialogs(page);

  d = await create();
  await click(d, 'Lưu & xác nhận');
  await confirmPop(page, 'Xác nhận');
  await expectToast(page, /Đã xác nhận/);
  await click(d, 'Nhận tiền');
  const m = dialog(page, /Nhận tiền đối soát/);
  await pick(page, m, 'Quỹ nhận tiền', c.cashNH);
  await fill(m, 'Mã giao dịch ngân hàng', `GD${run}`);
  await click(m, 'Lập & ghi sổ phiếu thu');
  await expectToast(page, 'Đã lập phiếu thu');
  await expect(btn(d, 'Huỷ phiếu')).toHaveCount(0);
  await closeAllDialogs(page);
});
