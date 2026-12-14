import { expect, test } from '../fixtures';
import { codes } from '../data';
import { expectPrint, expectTitleStatus, reasonDialog } from '../flows';
import {
  btn, choose, click, closeAllDialogs, confirmPop, dialog, expectToast, fill, open, pick, pickIn, row, search, vnNumber, desc } from '../ui';
import { desc as descCell } from '../ui';
import type { Locator, Page } from '@playwright/test';

/** Mục 9 kịch bản: cấn trừ trả trước, phiếu thu / chi / chuyển quỹ, sổ quỹ, chi phí hoạt động. */

test.describe.configure({ mode: 'serial' });

const section = (d: Locator, title: string) => d.locator('section').filter({ has: d.page().locator('.miho-form-section-head', { hasText: title }) });

async function balanceOf(page: Page, path: string, partner: string) {
  await open(page, path);
  // Mặc định chỉ hiện đối tác còn số dư: bỏ lọc để đọc được cả số dư 0
  const only = page.getByRole('checkbox', { name: 'Chỉ đối tác còn số dư' });
  if (await only.isChecked()) await only.uncheck();
  await search(page, partner);
  const r = row(page, partner).first();
  await expect(r).toBeVisible();
  return vnNumber(await r.locator('td').nth(2).innerText());
}

test('TC-DB-01..05: phải thu — tuổi nợ, sổ chi tiết, cấn trừ trả trước, huỷ cấn trừ', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/debts/receivable');
  await page.getByText('Chỉ đối tác còn số dư').click();
  for (const h of ['Chưa đến hạn', '1–30']) await expect(page.locator('.ant-table-thead').getByText(h).first()).toBeVisible();
  await search(page, c.kh2);
  await row(page, c.kh2).locator('a').nth(1).click();
  await expect(dialog(page, new RegExp(`${c.kh2} — `))).toBeVisible();
  await closeAllDialogs(page);

  await row(page, c.kh2).locator('a').first().click();
  const l = dialog(page, /Sổ chi tiết công nợ/);
  await expect(l.locator('.ant-descriptions').filter({ hasText: 'Đầu kỳ' })).toBeVisible();
  await expect(btn(l, 'Trước')).toBeDisabled();

  const offset = async () => {
    await click(l, 'Cấn trừ trả trước');
    const d = dialog(page, /Cấn trừ trả trước/);
    await expect(d.locator('.ant-table-row').first()).toBeVisible();
    await fill(d, 'Ghi chú', 'Cấn trừ E2E');
    await click(d, 'Cấn trừ');
    await expectToast(page, /Đã cấn trừ/);
  };
  await offset();
  const offsets = l.locator('.ant-table').last().locator('.ant-table-row');
  await offsets.first().getByRole('button', { name: 'Huỷ' }).click();
  await reasonDialog(page, /Huỷ phiếu cấn trừ/, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu cấn trừ');
  await expect(offsets.first()).toContainText('Huỷ:');
  await offset();
  await closeAllDialogs(page);
});

async function newVoucher(page: Page, kind: 'Phiếu thu' | 'Phiếu chi' | 'Chuyển quỹ') {
  await click(page, kind);
  const d = dialog(page, new RegExp(`Tạo ${kind.toLowerCase()}|^${kind} [A-Z]`));
  await expect(d).toBeVisible();
  return d;
}

test('TC-CV-01..05: phiếu thu cấn trừ công nợ, nháp, ghi sổ, in, xoá nháp', async ({ page, run }) => {
  const c = codes(run);
  // Dữ liệu sạch: KH2 còn nợ 55.000 (200.000 đầu kỳ − 145.000 trả trước đã cấn trừ). Chạy lại nhiều lần có thể âm (trả trước dư).
  const due = await balanceOf(page, '/debts/receivable', c.kh2);
  const amount = due > 0 ? due : 100_000;

  await open(page, '/cash/vouchers');
  let d = await newVoucher(page, 'Phiếu thu');
  const money = section(d, 'Quỹ & giá trị giao dịch');
  await pick(page, money, 'Quỹ', c.cashTM);
  await pick(page, money, 'Loại thu', 'Thu nợ khách hàng');
  await fill(money, 'Số tiền', amount);
  const obj = section(d, 'Đối tượng & nội dung');
  await pick(page, obj, 'Đối tượng', 'Khách hàng');
  await pick(page, obj, 'Tên đối tượng', c.kh2);
  await fill(obj, 'Lý do', `Thu nợ ${c.kh2}`);
  if (due > 0) {
    const alloc = section(d, 'Cấn trừ chứng từ còn nợ');
    await expect(alloc.locator('.ant-table-row').first()).toBeVisible();
    await click(alloc, 'Tự phân bổ (hạn cũ trước)');
    await expect(alloc.locator('.ant-input-number-input').first()).not.toHaveValue('');
  }
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu nháp/);
  await click(d, 'Ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await expectPrint(page, btn(d, 'In'), /PHIẾU THU|Phiếu thu/i);
  await closeAllDialogs(page);
  expect(await balanceOf(page, '/debts/receivable', c.kh2)).toBe(due > 0 ? 0 : due - amount);

  await open(page, '/cash/vouchers');
  d = await newVoucher(page, 'Phiếu thu');
  await pick(page, d, 'Quỹ', c.cashTM);
  await pick(page, d, 'Loại thu', 'Thu khác');
  await fill(d, 'Số tiền', 1000);
  await pick(page, d, 'Đối tượng', /^Khác$/);
  await fill(d, 'Lý do', 'Nháp để xoá');
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu nháp/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await closeAllDialogs(page);
});

test('TC-CV-06..10: phiếu chi trả NCC, chi khác có TK đối ứng, chuyển quỹ, huỷ phiếu', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/cash/vouchers');
  let d = await newVoucher(page, 'Phiếu chi');
  await pick(page, d, 'Quỹ', c.cashTM);
  await pick(page, d, 'Loại chi', 'Chi trả nhà cung cấp');
  await fill(d, 'Số tiền', 1_000_000);
  await pick(page, d, 'Đối tượng', 'Nhà cung cấp');
  await pick(page, d, 'Tên đối tượng', c.ncc1);
  await fill(d, 'Lý do', `Trả tiền ${c.ncc1}`);
  await click(section(d, 'Cấn trừ chứng từ còn nợ'), 'Tự phân bổ (hạn cũ trước)');
  await click(d, 'Ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await closeAllDialogs(page);

  d = await newVoucher(page, 'Phiếu chi');
  await pick(page, d, 'Quỹ', c.cashTM);
  await pick(page, d, 'Loại chi', 'Chi khác');
  await fill(d, 'Số tiền', 150_000);
  await pick(page, d, 'Đối tượng', 'Nhân viên');
  await pick(page, d, 'Nhân viên', 'Quản trị hệ thống');
  await fill(d, 'Lý do', 'Tạm ứng công tác');
  await pick(page, d, 'Hình thức', 'Chuyển khoản');
  await fill(d, 'Mã giao dịch ngân hàng', `CK${run}`);
  await fill(d, 'Kèm chứng từ gốc', 2);
  await pick(page, d, 'TK đối ứng', '1381');
  await click(d, 'Ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await expect(d.locator('.ant-descriptions').filter({ hasText: 'Định khoản' })).toContainText('1381');

  // Huỷ phiếu đã ghi sổ (bắt buộc lý do)
  await click(d, 'Huỷ phiếu');
  const cd = dialog(page, /Huỷ phiếu/);
  await click(cd, 'Huỷ phiếu');
  await expect(cd.getByText('Nhập lý do')).toBeVisible();
  await fill(cd, 'Lý do huỷ', 'Nhập sai số tiền');
  await click(cd, 'Huỷ phiếu');
  await expectToast(page, 'Đã cập nhật phiếu');
  await expect(d.locator('.ant-alert').filter({ hasText: /huỷ/i }).first()).toBeVisible();
  await closeAllDialogs(page);

  // Chuyển quỹ: quỹ nhận trùng quỹ chuyển bị chặn
  d = await newVoucher(page, 'Chuyển quỹ');
  await pick(page, d, 'Quỹ chuyển', c.cashTM);
  await pick(page, d, 'Quỹ nhận', c.cashTM);
  await fill(d, 'Số tiền', 500_000);
  await fill(d, 'Lý do', 'Nộp tiền vào ngân hàng');
  await click(d, 'Ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expect(page.locator('.ant-message-notice-error, .ant-form-item-explain-error').first()).toBeVisible();
  if (await btn(d, 'Xoá nháp').count()) {
    await click(d, 'Xoá nháp');
    await confirmPop(page, 'Xoá');
  }
  await closeAllDialogs(page);
  await page.waitForTimeout(3500); // LỖI ĐÃ BIẾT: lưu lại ngay sau lỗi máy chủ bị bỏ qua

  d = await newVoucher(page, 'Chuyển quỹ');
  await pick(page, d, 'Quỹ chuyển', c.cashTM);
  await pick(page, d, 'Quỹ nhận', c.cashNH);
  await fill(d, 'Số tiền', 500_000);
  await fill(d, 'Lý do', 'Nộp tiền vào ngân hàng');
  await click(d, 'Ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await closeAllDialogs(page);
});

test('TC-CB-01..03: sổ quỹ — đầu kỳ + thu − chi = cuối kỳ, phân trang, in', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/cash/book');
  // Màn hình tự chọn sẵn quỹ đầu tiên nên không còn chữ gợi ý "Chọn quỹ": ô chọn quỹ là Select đầu tiên trong thẻ
  await pickIn(page, page.locator('.ant-card .ant-select').first(), c.cashTM, { search: '' });
  const desc = page.locator('.ant-descriptions');
  await expect(desc).toBeVisible();
  const v = async (label: string) => vnNumber(await descCell(page, label).innerText());
  const [opening, tin, tout, closing] = [await v('Số dư đầu kỳ'), await v('Tổng thu'), await v('Tổng chi'), await v('Số dư cuối kỳ')];
  expect(opening + tin - tout).toBe(closing);
  await expect(btn(page, 'Trước')).toBeDisabled();
  await expectPrint(page, btn(page, 'In sổ quỹ'), /Sổ quỹ|SỔ QUỸ/i);
});

test('TC-EXP-01..07: chi phí hoạt động — chi ngay, ghi nợ NCC, danh mục lương, huỷ, xoá nháp', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/expenses/list');
  const create = async (cat: string, amount: number, vat: number, mode: 'Chi ngay' | 'Ghi nợ') => {
    await click(page, 'Thêm chi phí');
    const d = dialog(page, /Thêm chi phí hoạt động|Chi phí [A-Z]/);
    const info = section(d, 'Thông tin chi phí');
    await pick(page, info, 'Danh mục chi phí', cat);
    await pick(page, info, 'Bộ phận', c.dept);
    await fill(info, 'Diễn giải', `Chi phí E2E ${run}`);
    const val = section(d, 'Giá trị & hoá đơn');
    await fill(val, 'Số tiền chưa VAT', amount);
    await fill(val, 'VAT', vat);
    await fill(val, 'Số hoá đơn', `HD${run}`);
    await choose(page, section(d, 'Thanh toán & đối tượng'), 'Hình thức thanh toán', mode === 'Chi ngay' ? 'Chi ngay (tự lập phiếu chi)' : 'Ghi nợ phải trả NCC');
    return d;
  };
  let d = await create(`Chi phí E2E ${run}`, 1_000_000, 100_000, 'Chi ngay');
  await expect(section(d, 'Giá trị & hoá đơn')).toContainText('1.100.000');
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await expect(desc(d, 'Phiếu chi').locator('a').first()).toBeVisible();
  await closeAllDialogs(page);

  d = await create(`Chi phí E2E ${run}`, 200_000, 0, 'Ghi nợ');
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expect(d.getByText('Chọn nhà cung cấp')).toBeVisible();
  await pick(page, section(d, 'Thanh toán & đối tượng'), 'Nhà cung cấp', c.ncc2);
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, /Đã ghi sổ/);
  await expect(d.locator('.ant-descriptions').filter({ hasText: 'Đã trả / phải trả' })).toBeVisible();
  await click(d, 'Huỷ phiếu');
  await reasonDialog(page, /Huỷ phiếu/, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu');
  await closeAllDialogs(page);

  // Danh mục lương bắt buộc nhân viên
  d = await create('Lương & phụ cấp', 5_000_000, 0, 'Chi ngay');
  await click(d, 'Lưu nháp');
  await expect(page.locator('.ant-message-notice-error, .ant-form-item-explain-error').first()).toBeVisible();
  await pick(page, section(d, 'Giá trị & hoá đơn'), 'Nhân viên liên quan', 'Quản trị hệ thống');
  await page.waitForTimeout(3500); // LỖI ĐÃ BIẾT: lưu lại ngay sau lỗi máy chủ bị bỏ qua
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await expectTitleStatus(d, /Chi phí/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);

  const totals = page.locator('.ant-table-summary').filter({ hasText: 'Cộng theo bộ lọc' }).first();
  await expect(totals).toContainText('Cộng theo bộ lọc');
});
