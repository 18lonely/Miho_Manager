import { expect, test } from '../fixtures';
import { codes } from '../data';
import { xlsxFile } from '../files';
import { importExcel } from '../flows';
import {
  btn, card, click, closeAllDialogs, confirmModal, confirmPop, date, dialog, expectToast, field, fill, open, pick, pickIn, row,
  search, vnNumber,
} from '../ui';

/** Mục 5 kịch bản: hệ thống TK, định khoản tự động, tài khoản quỹ, công nợ đầu kỳ, số dư đầu kỳ TK. */

test.describe.configure({ mode: 'serial' });

const firstOfMonth = () => {
  const d = new Date();
  return `01/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

test('TC-ACC-01..05: hệ thống tài khoản — thêm TK con, trùng số hiệu, sửa, xoá', async ({ page, run }) => {
  const code = `1119${parseInt(run, 36) % 90 + 10}`;
  await open(page, '/accounting/accounts');
  await page.getByPlaceholder('Tìm theo số hiệu, tên TK').fill('111');
  await page.getByPlaceholder('Tìm theo số hiệu, tên TK').press('Enter');
  await row(page, /^111\s*Tiền mặt/).first().getByRole('button', { name: 'Thêm TK con' }).click();
  let d = dialog(page, 'Thêm tài khoản');
  await fill(d, 'Số hiệu', code);
  await fill(d, 'Tên tài khoản', `E2E tiền mặt phụ ${run}`);
  await pick(page, d, 'Tính chất', 'Dư Nợ');
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu tài khoản');

  await click(page, 'Thêm TK cấp 1');
  d = dialog(page, 'Thêm tài khoản');
  await fill(d, 'Số hiệu', '131');
  await fill(d, 'Tên tài khoản', 'Trùng');
  await click(d, 'Lưu');
  await expect(page.locator('.ant-message-notice-error, .ant-form-item-explain-error').first()).toBeVisible();
  await closeAllDialogs(page);

  await page.getByPlaceholder('Tìm theo số hiệu, tên TK').fill(code);
  await page.getByPlaceholder('Tìm theo số hiệu, tên TK').press('Enter');
  const r = row(page, code).first();
  await r.getByRole('button', { name: 'Sửa' }).click();
  d = dialog(page, /Sửa tài khoản/);
  await field(d, 'Theo dõi đối tượng').click();
  await field(d, 'Đang sử dụng').click();
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu tài khoản');
  await expect(r.getByText('Có')).toBeVisible();
  await r.getByRole('button', { name: 'Xoá' }).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');

  // TK hệ thống không có nút Xoá
  await page.getByPlaceholder('Tìm theo số hiệu, tên TK').fill('131');
  await page.getByPlaceholder('Tìm theo số hiệu, tên TK').press('Enter');
  await expect(row(page, /^131/).first().getByRole('button', { name: 'Xoá' })).toHaveCount(0);
});

test('TC-MAP-01..03: định khoản tự động — lọc, thêm, sửa, xoá quy tắc', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/accounting/mappings');
  const sw = page.locator('.ant-card-body').getByRole('switch').first();
  const before = await page.locator('.ant-table-row').count();
  await sw.click();
  await expect.poll(() => page.locator('.ant-table-row').count()).not.toBe(before);
  await sw.click();

  await click(page, 'Thêm quy tắc');
  let d = dialog(page, 'Thêm quy tắc ánh xạ');
  await pickIn(page, field(d, 'Nghiệp vụ'), /./, { search: '' });
  await pick(page, d, 'TK Nợ', '1561');
  await pick(page, d, 'TK Có', '331');
  await pick(page, d, 'Điều kiện: kho', c.whB);
  await fill(d, 'Diễn giải', `E2E rule ${run}`);
  await fill(d, 'Ưu tiên', 10);
  await click(d, 'Lưu');
  await expectToast(page, /Đã lưu ánh xạ/);

  const r = row(page, `E2E rule ${run}`);
  await r.getByRole('button', { name: 'Sửa' }).click();
  d = dialog(page, 'Sửa quy tắc ánh xạ');
  await fill(d, 'Ưu tiên', 20);
  await click(d, 'Lưu');
  await expectToast(page, /Đã lưu ánh xạ/);
  await expect(r).toContainText('20');
  await r.getByRole('button', { name: 'Xoá' }).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');
  await expect(row(page, `E2E rule ${run}`)).toHaveCount(0);
});

test('TC-CA-01..04: tài khoản quỹ', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/cash/accounts');
  const add = async (code: string, name: string, type: string, gl: string, opening?: number, extra?: (d: ReturnType<typeof dialog>) => Promise<void>) => {
    await click(page, 'Thêm quỹ');
    const d = dialog(page, 'Thêm tài khoản quỹ');
    await fill(d, 'Mã quỹ', code);
    await fill(d, 'Tên quỹ', name);
    await pick(page, d, 'Loại', type);
    await pick(page, d, 'TK kế toán (111x / 112x / 113x)', gl);
    await pick(page, d, 'Thủ quỹ', 'Quản trị hệ thống');
    if (extra) await extra(d);
    if (opening) {
      await fill(d, 'Số dư đầu', opening);
      await date(d, 'Ngày số dư đầu', firstOfMonth());
    }
    await click(d, 'Lưu');
    await expectToast(page, 'Đã lưu tài khoản quỹ');
  };
  await add(c.cashTM, `Tiền mặt E2E ${run}`, 'Tiền mặt', '1111', 10_000_000, async (d) => {
    await expect(field(d, 'Số tài khoản')).toHaveCount(0);
    await field(d, 'Quỹ mặc định').click();
  });
  await add(c.cashNH, `Ngân hàng E2E ${run}`, 'Ngân hàng', '1121', undefined, async (d) => {
    await fill(d, 'Ngân hàng / ví', 'Ngân hàng Thử');
    await fill(d, 'Chi nhánh', 'CN 1');
    await fill(d, 'Số tài khoản', '0011223344');
    await fill(d, 'Chủ tài khoản', 'CONG TY E2E');
  });
  await add(`TMP${run}`, `Quỹ tạm ${run}`, 'Ví điện tử', '1121');

  await row(page, c.cashNH).locator('a').first().click();
  const d = dialog(page, 'Sửa tài khoản quỹ');
  await fill(d, 'Chi nhánh', 'CN 2');
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu tài khoản quỹ');

  await row(page, `TMP${run}`).getByRole('button', { name: 'Xoá' }).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');
  await expect(row(page, `TMP${run}`)).toHaveCount(0);
});

test('TC-DO-01..04: công nợ đầu kỳ phải thu / phải trả, import, xoá và nhập lại', async ({ page, run }) => {
  const c = codes(run);
  const addOpening = async (path: string, title: RegExp, partner: string, amount: number) => {
    await open(page, path);
    await click(page, 'Nhập số dư đầu kỳ');
    const d = dialog(page, title);
    await pick(page, d, 'Đối tác', partner);
    await fill(d, 'Số dư', amount);
    await date(d, 'Ngày số dư', firstOfMonth());
    await fill(d, 'Diễn giải', 'Số dư đầu kỳ E2E');
    await click(d, 'Lưu');
    await expectToast(page, 'Đã nhập số dư đầu kỳ');
  };
  await addOpening('/debts/receivable', /Nhập số dư đầu kỳ — .*phải thu/, c.kh2, 200_000);
  await addOpening('/debts/payable', /Nhập số dư đầu kỳ — .*phải trả/, c.ncc1, 300_000);

  // Xoá số dư đầu kỳ trong sổ chi tiết rồi nhập lại
  await open(page, '/debts/receivable');
  await search(page, c.kh2);
  await row(page, c.kh2).locator('a').first().click();
  const ledger = dialog(page, /Sổ chi tiết công nợ/);
  await row(ledger, 'Số dư đầu kỳ E2E').getByRole('button', { name: 'Xoá' }).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá số dư đầu kỳ');
  await closeAllDialogs(page);
  await addOpening('/debts/receivable', /Nhập số dư đầu kỳ — .*phải thu/, c.kh2, 200_000);
  await search(page, c.kh2);
  await expect(row(page, c.kh2)).toContainText('200.000');

  // Import số dư đầu kỳ (khách import ở spec 04)
  await importExcel(page, btn(page, 'Import số dư đầu kỳ'), {
    bad: await xlsxFile('no-loi.xlsx', ['Mã / SĐT đối tác *', 'Số dư *', 'Ngày số dư *'],
      [[`KHI1${run}`, 50000, firstOfMonth()], ['KHONG-CO', 1, firstOfMonth()]]),
    good: await xlsxFile('no.xlsx', ['Mã / SĐT đối tác *', 'Số dư *', 'Ngày số dư *'], [[`KHI1${run}`, 50000, firstOfMonth()]]),
    toast: /Đã thêm 1/,
  });
});

test('TC-OB-01..05: số dư đầu kỳ tài khoản', async ({ page }) => {
  await open(page, '/accounting/opening');
  const c = card(page, 'Số dư đầu kỳ tài khoản');
  await expect(btn(c, 'Lấy từ sổ quỹ & công nợ đầu kỳ')).toBeVisible(); // chờ nạp xong dữ liệu
  const hasEntry = await btn(c, 'Xoá').count();
  if (hasEntry) {
    await click(c, 'Xoá');
    await confirmPop(page, 'Xoá');
    await expectToast(page, 'Đã xoá số dư đầu kỳ');
  }
  await date(c, 'Ngày số dư đầu', firstOfMonth());
  await click(c, 'Lấy từ sổ quỹ & công nợ đầu kỳ');
  // Đã có dòng thì trang hỏi "Thay các dòng đang nhập?" (hiện sau khi gọi API gợi ý)
  await page.locator('.ant-modal-confirm:visible').waitFor({ timeout: 3000 }).then(() => confirmModal(page, 'Thay')).catch(() => undefined);
  await expect(c.locator('.ant-select').filter({ hasText: '1111' }).first()).toBeVisible();

  // Lệch Nợ / Có thì không lưu được; thêm dòng 4111 bên Có để cân
  const totals = c.locator('.ant-typography strong');
  const debit = vnNumber(await totals.nth(0).innerText());
  const credit = vnNumber(await totals.nth(1).innerText());
  expect(debit).toBeGreaterThan(0);
  await click(c, 'Lưu');
  await expectToast(page, /phải bằng tổng Có/);
  // LỖI ĐÃ BIẾT (xem 02-admin): lưu lại trong ~3 giây sau lỗi máy chủ bị bỏ qua âm thầm; chờ qua khoảng đó.
  await page.waitForTimeout(3500);

  await click(c, 'Thêm dòng');
  // Dòng vừa thêm là dòng cuối có ô số tiền; chốt chỉ số trước khi chọn TK (locator được đánh giá lại mỗi lần dùng)
  const lineRows = c.locator('div.ant-row:not(.ant-form-item-row)').filter({ has: page.locator('.ant-input-number') });
  const line = lineRows.nth((await lineRows.count()) - 1);
  await pickIn(page, line.locator('.ant-select').first(), '411');
  await line.locator('.ant-input-number-input').nth(1).fill(String(debit - credit));
  await expect(c.getByText('Nợ = Có')).toBeVisible();
  await click(c, 'Lưu');
  await expectToast(page, /Đã lưu số dư đầu kỳ/);
  await expect(c.locator('.ant-descriptions').getByText('Số bút toán')).toBeVisible();
});
