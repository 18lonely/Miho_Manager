import { expect, test } from '../fixtures';
import { codes } from '../data';
import { remember, recall } from '../env';
import { expectPrint, expectTitleStatus, orderLine, pickProducts, reasonDialog } from '../flows';
import {
  btn, click, closeAllDialogs, confirmPop, date, dialog, expectToast, fill, field, open, pick, pickFilter, pickIn, row, search, today,
  vnNumber, desc } from '../ui';
import type { Locator, Page } from '@playwright/test';

/** Mục 6 kịch bản: đơn mua, nhập kho theo PO, chi phí mua hàng, trả hàng NCC. */

test.describe.configure({ mode: 'serial' });

/** Hậu tố mỗi lần chạy cho serial (serial là duy nhất toàn hệ thống; chạy lại trên cùng run không trùng). */
const uid = Date.now().toString(36).slice(-4).toUpperCase();

const section = (d: Locator, title: string) => d.locator('section').filter({ has: d.page().locator('.miho-form-section-head', { hasText: title }) });
const poDialog = (page: Page) => dialog(page, /Tạo đơn mua hàng|Đơn mua /);
const lines = (d: Locator) => d.locator('.miho-order-lines-table tbody tr');

async function payable(page: Page, partner: string) {
  await open(page, '/debts/payable');
  await search(page, partner);
  const r = row(page, partner).first();
  return (await r.count()) ? vnNumber(await r.locator('td').nth(2).innerText()) : 0;
}

async function newPo(page: Page, run: string, items: { sku: string; qty: number; price: number; unit?: string }[]) {
  const c = codes(run);
  await click(page, 'Tạo đơn mua');
  const d = poDialog(page);
  const info = section(d, 'Thông tin đơn mua hàng');
  await pick(page, info, 'Nhà cung cấp', c.ncc1);
  await pick(page, info, 'Kho nhận', c.whA);
  await date(info, 'Dự kiến nhận', today());
  await fill(info, 'Điều khoản thanh toán', 'Thanh toán trong 15 ngày');
  await pickProducts(page, section(d, 'Chi tiết hàng hoá & thanh toán'), items);
  for (const it of items) await orderLine(d, it.sku).getByPlaceholder('Đơn giá', { exact: true }).fill(String(it.price));
  return d;
}

/** Popup nhập kho theo đơn: điền số thực nhận từng dòng (theo SKU), lô / serial nếu có. */
async function receive(page: Page, d: Locator, qty: Record<string, number>, extra?: (rc: Locator) => Promise<void>) {
  await click(d, 'Nhập kho');
  const rc = dialog(page, /Nhập kho theo đơn/);
  // Đặt rõ số cho MỌI dòng (dòng không nhận = 0): xem test LỖI ĐÃ BIẾT về popup giữ số của lần nhập trước.
  const cards = rc.locator('.ant-card');
  await expect(cards.first()).toBeVisible(); // count() không tự chờ popup vẽ xong
  for (let i = 0; i < await cards.count(); i++) {
    const card = cards.nth(i);
    const title = await card.locator('.ant-card-head-title').innerText();
    // Tiêu đề thẻ: tên sản phẩm, dòng dưới là mã SKU · ĐVT · đặt / đã nhận
    const sku = Object.keys(qty).find((k) => new RegExp(`(^|\\s)${k}(\\s|$)`).test(title));
    await field(card, 'Thực nhận').fill(String(sku ? qty[sku] : 0));
  }
  if (extra) await extra(rc);
  await click(rc, 'Ghi sổ phiếu nhập');
  await confirmPop(page, 'Ghi sổ');
}

test('TC-PO-01..08: tạo, lưu, gửi duyệt, trả về, duyệt, in đơn mua', async ({ page, run }) => {
  const c = codes(run);
  remember('ncc1Before', await payable(page, c.ncc1));
  await open(page, '/purchase/orders');
  const d = await newPo(page, run, [
    // SP1 có ĐVT Hộp đánh dấu "Mặc định mua" (spec 03) nên chọn lại Cái
    { sku: c.sku1d, qty: 10, price: 100_000, unit: `Cái E2E ${run}` },
    { sku: c.sku2, qty: 20, price: 50_000 },
    { sku: c.sku3, qty: 2, price: 1_000_000 },
  ]);
  // Thêm rồi xoá một dòng thừa
  await pickProducts(page, section(d, 'Chi tiết hàng hoá & thanh toán'), [{ sku: c.sku1x }]);
  await expect(lines(d)).toHaveCount(4);
  await orderLine(d, c.sku1x).getByRole('button', { name: /^Xoá / }).click();
  await expect(lines(d)).toHaveCount(3);
  await expect(d.locator('.miho-order-summary-total-amount')).toHaveText('4.000.000');

  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu đơn mua');
  await expectTitleStatus(d, 'Nháp');
  const code = (await d.locator('.ant-modal-title').innerText()).match(/[A-Z]+\d{6,}/)?.[0] ?? '';
  remember('po1', code);

  await click(d, 'Lưu & gửi duyệt');
  await expectToast(page, 'Đã gửi duyệt đơn mua');
  await expectTitleStatus(d, 'Chờ duyệt');
  await click(d, 'Trả về nháp');
  await expectToast(page, 'Đã cập nhật đơn mua');
  await expectTitleStatus(d, 'Nháp');
  await click(d, 'Duyệt');
  await confirmPop(page, 'Duyệt');
  await expectToast(page, 'Đã cập nhật đơn mua');
  await expectTitleStatus(d, 'Đã duyệt');
  await expect(btn(d, 'Nhập kho')).toBeVisible();

  await expectPrint(page, btn(d, 'In'), c.sku1d);
  await d.locator('.ant-descriptions').getByRole('link', { name: new RegExp(`NCC hàng hoá E2E ${run}`) }).click()
    .catch(async () => d.locator('.ant-descriptions a').first().click());
  await expect(dialog(page, new RegExp(`${c.ncc1} — `))).toBeVisible();
  await closeAllDialogs(page);
});

test('TC-PO-09..13: nhập kho một phần, nhận vượt, huỷ phiếu nhập, nhận đủ, đóng đơn', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/purchase/orders');
  await search(page, recall('po1'));
  await row(page, recall('po1')).first().locator('a').first().click();
  const d = poDialog(page);

  await receive(page, d, { [c.sku1d]: 6, [c.sku2]: 20, [c.sku3]: 2 }, async (rc) => {
    await fill(rc, 'Số hoá đơn NCC', `HD${run}`);
    const lot = rc.locator('.ant-card').filter({ hasText: c.sku2 });
    await fill(lot, 'Số lô', c.lot);
    await date(lot, 'NSX', '01/01/2026');
    await date(lot, 'Hạn dùng', '31/12/2027');
    const ser = field(rc.locator('.ant-card').filter({ hasText: c.sku3 }), 'Serial (mỗi cái một số)');
    for (const s of [`S${run}${uid}1`, `S${run}${uid}2`]) {
      await ser.fill(s);
      await ser.press('Enter');
    }
  });
  await expectToast(page, 'Đã nhập kho theo đơn mua');
  await expectTitleStatus(d, 'Nhận một phần');
  const receipts = d.locator('.ant-table').last().locator('.ant-table-row');
  await expect(receipts).toHaveCount(1);
  remember('receipt1', (await receipts.first().locator('td').first().innerText()).trim());

  // Nhận thêm 5 (vượt 1 = 10%, trong ngưỡng TC-SET-05) → đủ; rồi huỷ phiếu đó
  await receive(page, d, { [c.sku1d]: 5 });
  await expectToast(page, 'Đã nhập kho theo đơn mua');
  await expectTitleStatus(d, 'Đã nhận đủ');
  await receipts.nth(1).getByRole('button', { name: 'Huỷ phiếu' }).click();
  await confirmPop(page, 'Huỷ phiếu');
  await expectToast(page, 'Đã cập nhật đơn mua');
  await expectTitleStatus(d, 'Nhận một phần');

  // Vượt ngưỡng 10% bị chặn
  await receive(page, d, { [c.sku1d]: 6 });
  await expect(page.locator('.ant-message-notice-error').first()).toBeVisible();
  await closeAllDialogs(page);
  await page.waitForTimeout(3500); // LỖI ĐÃ BIẾT: lưu lại ngay sau lỗi máy chủ bị bỏ qua

  await search(page, recall('po1'));
  await row(page, recall('po1')).first().locator('a').first().click();
  await receive(page, poDialog(page), { [c.sku1d]: 4 });
  await expectToast(page, 'Đã nhập kho theo đơn mua');
  await expectTitleStatus(poDialog(page), 'Đã nhận đủ');

  await click(poDialog(page), 'Đóng đơn');
  await confirmPop(page, 'Đóng đơn');
  await expectToast(page, 'Đã cập nhật đơn mua');
  await expectTitleStatus(poDialog(page), 'Đã đóng');
  await expect(btn(poDialog(page), 'Nhập kho')).toHaveCount(0);
  await expect(poDialog(page).getByRole('button', { name: 'Huỷ phiếu' })).toHaveCount(0);
  await closeAllDialogs(page);
});

test('TC-PO-14..16: xoá đơn nháp, huỷ đơn đã duyệt, công nợ phải trả NCC', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/purchase/orders');
  let d = await newPo(page, run, [{ sku: c.sku1x, qty: 1, price: 1000, unit: `Cái E2E ${run}` }]);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu đơn mua');
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã cập nhật đơn mua');

  d = await newPo(page, run, [{ sku: c.sku1x, qty: 1, price: 1000, unit: `Cái E2E ${run}` }]);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu đơn mua');
  await click(d, 'Duyệt');
  await confirmPop(page, 'Duyệt');
  await expectTitleStatus(d, 'Đã duyệt');
  await click(d, 'Huỷ đơn');
  await confirmPop(page, 'Huỷ đơn');
  await expectTitleStatus(d, 'Đã huỷ');
  await closeAllDialogs(page);

  await pickFilter(page, /Trạng thái/, 'Đã huỷ', { multiple: true });
  await expect(page.locator('.ant-table-row').first()).toContainText('Đã huỷ');

  // Phải trả NCC1 tăng đúng giá trị đã nhập: 6×100k + 20×50k + 2×1.000k + 4×100k = 4.000.000
  await expect.poll(() => payable(page, c.ncc1)).toBe(Number(recall('ncc1Before')) + 4_000_000);
});

test('LỖI ĐÃ BIẾT: mở lại popup Nhập kho theo đơn giữ số thực nhận của lần trước', async ({ page, run }) => {
  test.fail(true, 'ReceiveDrawer dùng chung một form instance và initialValues chỉ áp lần đầu: mở "Nhập kho" lần 2 hiện lại '
    + 'số thực nhận / lô / serial của lần trước thay vì số còn lại. Gỡ test.fail khi đã sửa.');
  const c = codes(run);
  await open(page, '/purchase/orders');
  const d = await newPo(page, run, [{ sku: c.sku1x, qty: 3, price: 1000, unit: `Cái E2E ${run}` }]);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu đơn mua');
  await click(d, 'Duyệt');
  await confirmPop(page, 'Duyệt');
  await expectTitleStatus(d, 'Đã duyệt');
  await click(d, 'Nhập kho');
  let rc = dialog(page, /Nhập kho theo đơn/);
  await field(rc, 'Thực nhận').fill('2');
  await click(rc, 'Ghi sổ phiếu nhập');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, 'Đã nhập kho theo đơn mua');
  await click(d, 'Nhập kho');
  rc = dialog(page, /Nhập kho theo đơn/);
  try {
    await expect(field(rc, 'Thực nhận'), 'phải gợi ý số còn lại = 1').toHaveValue('1', { timeout: 3000 });
  } finally {
    await closeAllDialogs(page);
    await search(page, run);
  }
});

test('TC-LC-01..06: chi phí mua hàng — phân bổ, nháp, ghi sổ, huỷ', async ({ page, run }) => {
  const c = codes(run);
  const receipt = recall('receipt1');
  const create = async () => {
    await click(page, 'Tạo phiếu');
    const d = dialog(page, /Tạo phiếu chi phí mua hàng|Chi phí mua hàng /);
    await d.getByLabel('Theo số lượng').check();
    await pickIn(page, field(d, 'Phiếu nhập theo đơn mua'), receipt, { search: receipt, multiple: true });
    const item = d.locator('.ant-row').filter({ has: page.getByPlaceholder('Tiền chưa VAT') }).first();
    await pickIn(page, item.locator('.ant-select').first(), 'Vận chuyển hàng mua');
    await pickIn(page, item.locator('.ant-select').nth(1), c.ncc2);
    await item.getByPlaceholder('Tiền chưa VAT').fill('60000');
    await item.getByPlaceholder('Số hoá đơn').fill(`VC${run}`);
    await expect(d.getByText(/Phải trả 60\.000/)).toBeVisible();
    return d;
  };
  await open(page, '/purchase/landed-costs');
  let d = await create();
  await click(d, 'Thêm khoản');
  await d.locator('.miho-form-row-action').last().click();
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await expect(d.getByText('Phân bổ vào dòng nhập')).toBeVisible();
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);

  d = await create();
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await click(d, 'Huỷ phiếu');
  await reasonDialog(page, /Huỷ phiếu/, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu');
  await closeAllDialogs(page);

  d = await create();
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await closeAllDialogs(page);

  for (const st of ['Đã ghi sổ', 'Đã huỷ']) {
    await pickFilter(page, new RegExp(['Trạng thái', ...['Đã ghi sổ', 'Đã huỷ']].join('|')), st);
    await expect(page.locator('.ant-table-row').first()).toBeVisible();
  }
});

test('TC-PR-01..05: trả hàng NCC — trừ công nợ, hoàn tiền, huỷ, xoá nháp', async ({ page, run }) => {
  const c = codes(run);
  const receipt = recall('receipt1');
  await open(page, '/purchase/returns');
  const create = async (qty: number, refund: boolean) => {
    await click(page, 'Tạo phiếu trả');
    const d = dialog(page, /Tạo phiếu — trả hàng|Phiếu trả /);
    await pickIn(page, field(d, 'Phiếu nhập gốc'), receipt, { search: receipt });
    await pick(page, d, 'Lý do', 'Hàng lỗi');
    await d.getByLabel(refund ? 'NCC hoàn tiền (lập phiếu thu sau)' : 'Trừ công nợ phải trả').check();
    const r = d.locator('.ant-table-row').filter({ hasText: c.sku2 });
    await r.locator('.ant-input-number-input').fill(String(qty));
    await expect(d.locator('.ant-table-summary')).toContainText(String(qty * 50_000).replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
    return d;
  };
  let d = await create(2, false);
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, /xác nhận|Đã lưu/);
  await expectTitleStatus(d, /Đã xác nhận|Phiếu trả/);
  await click(d, 'Xuất trả & hoàn tất');
  await confirmPop(page, 'Hoàn tất');
  await expectToast(page, 'Đã hoàn tất phiếu');
  await expect(desc(d, 'Phiếu kho').locator('a').first()).toBeVisible();
  await closeAllDialogs(page);

  d = await create(1, true);
  await click(d, 'Lưu & xác nhận');
  await expectToast(page, /xác nhận|Đã lưu/);
  await click(d, 'Xuất trả & hoàn tất');
  await confirmPop(page, 'Hoàn tất');
  await expectToast(page, 'Đã hoàn tất phiếu');
  await closeAllDialogs(page);

  d = await create(1, false);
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

  // NCC1 vẫn còn phải trả sau khi trả hàng
  await expect.poll(() => payable(page, c.ncc1), { timeout: 30_000 }).toBeGreaterThan(0);
});
