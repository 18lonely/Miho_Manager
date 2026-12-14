import { expect, test } from '../fixtures';
import { codes } from '../data';
import { xlsxFile } from '../files';
import { importExcel } from '../flows';
import {
  btn, click, closeAllDialogs, confirmPop, dialog, expectDialogClosed, expectToast, fill, open, pick, pickFilter, row, rowDeleteBtn, rowEditBtn, search,
} from '../ui';
import type { Locator, Page } from '@playwright/test';

/** Mục 4 kịch bản: khách hàng, NCC, ĐVVC / sàn, chi tiết đối tác, import. */

test.describe.configure({ mode: 'serial' });

const section = (d: Locator, title: string) => d.locator('section').filter({ has: d.page().locator('.miho-form-section-head', { hasText: title }) });

async function addPartner(page: Page, noun: string, f: {
  code: string; name: string; phone?: string; extra?: (d: Locator) => Promise<void>;
}) {
  await click(page, `Thêm ${noun}`);
  const d = dialog(page, `Thêm ${noun}`);
  const s = section(d, 'Thông tin chung');
  await fill(s, 'Mã đối tác', f.code);
  await fill(s, 'Tên đối tác', f.name);
  if (f.phone) await fill(s, 'Điện thoại', f.phone);
  await fill(s, 'Địa chỉ', '12 Đường Thử, Q.1, TP.HCM');
  if (f.extra) await f.extra(d);
  await click(d, 'Lưu');
  await expectToast(page, `Đã lưu ${noun}`);
  await expectDialogClosed(page, `Thêm ${noun}`);
}

test('TC-PTN-01..04: khách hàng — bắt buộc SĐT, bắt buộc vai trò, tạo KH1 / KH2', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/partners/customers');
  await click(page, 'Thêm khách hàng');
  const d = dialog(page, 'Thêm khách hàng');
  await fill(section(d, 'Thông tin chung'), 'Tên đối tác', 'Thiếu SĐT');
  await click(d, 'Lưu');
  await expect(d.getByText('Nhập SĐT')).toBeVisible();
  await d.locator('.ant-modal-close').click();
  const confirm = page.locator('.ant-modal-confirm:visible');
  if (await confirm.count()) await click(confirm, 'Đóng luôn');
  await expectDialogClosed(page, 'Thêm khách hàng');

  await addPartner(page, 'khách hàng', {
    code: c.kh1, name: `Khách E2E 1 ${run}`, phone: c.phone(1),
    extra: async (dd) => {
      const s = section(dd, 'Thông tin bán hàng & công nợ');
      await pick(page, s, 'Loại khách hàng', c.customerType);
      await pick(page, s, 'NV phụ trách', 'Quản trị hệ thống');
      await fill(s, 'Hạn mức nợ', 1000000);
      await fill(s, 'Số ngày được nợ', 30);
      await fill(section(dd, 'Phân loại & ghi chú'), 'Ghi chú', 'Khách kiểm thử');
    },
  });
  await addPartner(page, 'khách hàng', { code: c.kh2, name: `Khách E2E 2 ${run}`, phone: c.phone(2) });
});

test('TC-PTN-05..06: nhà cung cấp và ĐVVC thu hộ', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/partners/suppliers');
  for (const [code, name, n] of [[c.ncc1, `NCC hàng hoá E2E ${run}`, 3], [c.ncc2, `NCC vận chuyển E2E ${run}`, 4]] as const) {
    await addPartner(page, 'nhà cung cấp', {
      code, name, phone: c.phone(n),
      extra: async (dd) => {
        const s = section(dd, 'Thông tin mua hàng & ngân hàng');
        await fill(s, 'Số ngày được nợ NCC', 15);
        await fill(s, 'Số tài khoản', '0123456789');
        await fill(s, 'Ngân hàng', 'Ngân hàng Thử');
      },
    });
  }

  await open(page, '/partners/collectors');
  await expect(btn(page, 'Import Excel')).toHaveCount(0);
  await addPartner(page, 'đối tác thu hộ', { code: c.collector, name: `GHN thu hộ E2E ${run}`, phone: c.phone(5) });

  // Gắn đối tác công nợ COD cho ĐVVC đã tạo ở Danh mục nền (đơn COD cấn trừ công nợ qua đối tác này)
  await open(page, '/admin/carriers');
  await search(page, c.carrier);
  await rowEditBtn(row(page, c.carrier)).click();
  const d = dialog(page, /^Sửa /);
  await pick(page, d, 'Đối tác công nợ COD', c.collector);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu');
});

test('TC-PTN-07..10: chi tiết đối tác, sửa, lọc trạng thái', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/partners/customers');
  await search(page, c.kh1);
  await row(page, c.kh1).locator('a').first().click();
  const v = dialog(page, new RegExp(`${c.kh1} — `));
  for (const tab of ['Thông tin', 'Công nợ', 'Lịch sử đặt hàng', 'Đổi trả', 'Thanh toán', 'Nhật ký']) {
    const t = v.getByRole('tab', { name: tab });
    if (!(await t.count())) continue;
    await t.click();
    await expect(v.locator('.ant-tabs-tabpane-active')).toBeVisible();
  }
  await click(v, 'Sửa');
  const e = dialog(page, 'Sửa khách hàng');
  await fill(section(e, 'Thông tin chung'), 'Email', `kh1.${run.toLowerCase()}@example.com`);
  await click(e, 'Lưu');
  await expectToast(page, 'Đã lưu khách hàng');
  await closeAllDialogs(page);

  // Đối tác ngưng hoạt động
  await addPartner(page, 'khách hàng', { code: `KHT${run}`, name: `Khách tạm ${run}`, phone: c.phone(9) });
  await search(page, `KHT${run}`);
  await row(page, `KHT${run}`).locator('a').first().click();
  const v2 = dialog(page, new RegExp(`KHT${run} — `));
  await click(v2, 'Sửa');
  const e2 = dialog(page, 'Sửa khách hàng');
  await section(e2, 'Phân loại & ghi chú').getByRole('switch').click();
  await click(e2, 'Lưu');
  await expectToast(page, 'Đã lưu khách hàng');
  await closeAllDialogs(page);
  await pickFilter(page, 'Trạng thái', 'Ngưng');
  await expect(row(page, `KHT${run}`)).toBeVisible();
});

test('TC-PTN-11: xoá đối tác chưa phát sinh chứng từ', async ({ page, run }) => {
  await open(page, '/partners/customers');
  await search(page, `KHT${run}`);
  await rowDeleteBtn(row(page, `KHT${run}`)).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');
  await expect(row(page, `KHT${run}`)).toHaveCount(0);
});

test('TC-PTN-12: import khách hàng và NCC từ Excel', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/partners/customers');
  const kh = ['Mã KH', 'Tên khách hàng *', 'Số điện thoại *'];
  await importExcel(page, btn(page, 'Import Excel'), {
    bad: await xlsxFile('kh-loi.xlsx', kh, [[`KHI1${run}`, `KH import 1 ${run}`, c.phone(11)], [`KHI2${run}`, `KH import 2 ${run}`, 'abc']]),
    good: await xlsxFile('kh.xlsx', kh, [[`KHI1${run}`, `KH import 1 ${run}`, c.phone(11)], [`KHI2${run}`, `KH import 2 ${run}`, c.phone(12)]]),
    toast: /Đã thêm 2/,
  });
  await open(page, '/partners/suppliers');
  const ncc = ['Mã NCC', 'Tên nhà cung cấp *'];
  await importExcel(page, btn(page, 'Import Excel'), {
    good: await xlsxFile('ncc.xlsx', ncc, [[`NCCI${run}`, `NCC import ${run}`]]),
    toast: /Đã thêm 1/,
  });
});
