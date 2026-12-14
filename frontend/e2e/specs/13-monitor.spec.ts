import { expect, test } from '../fixtures';
import { chooseFile, expectDownload } from '../files';
import { btn, card, confirmPop, expectError, expectToast, open, pickFilter } from '../ui';

/** Mục 12b kịch bản: nhật ký hoạt động, chặn file độc (file thử EICAR chuẩn), sao lưu. */

test.describe.configure({ mode: 'serial' });

/** Chuỗi kiểm thử chuẩn EICAR: vô hại, mọi trình quét virus nhận diện là "virus thử". */
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

test('TC-ACT-04: tải file nhiễm virus thử bị chặn', async ({ page }) => {
  await open(page, '/admin/settings');
  const c = card(page, 'Thông tin công ty');
  await chooseFile(page, btn(c, 'Tải logo'), { name: 'eicar.png', mimeType: 'image/png', buffer: Buffer.from(EICAR) });
  await expectError(page, /virus|độc|chặn|không hợp lệ/i);
});

test('TC-ACT-01..03: nhật ký hoạt động — lọc, mở rộng dòng, phân trang', async ({ page }) => {
  await open(page, '/monitor/activity');
  const rows = page.locator('.ant-table-row');
  await expect(rows.first()).toBeVisible();
  await pickFilter(page, 'Phân hệ', 'Kế toán');
  await expect(rows.first()).toBeVisible();
  await pickFilter(page, 'Kế toán', /^Đăng nhập$/);
  await pickFilter(page, 'Hành động', 'Đăng nhập sai');
  await expect(rows.first()).toContainText('Đăng nhập sai');
  await pickFilter(page, /^Đăng nhập$/, /^File$/);
  await pickFilter(page, 'Đăng nhập sai', 'Chặn file độc');
  await expect(rows.first()).toContainText('Chặn file độc');
  await rows.first().locator('.ant-table-row-expand-icon').click();
  await expect(page.locator('.miho-activity-expand').first()).toContainText('Mã yêu cầu');
  await expect(btn(page, 'Trước')).toBeDisabled();
});

test('TC-BK-01..05: sao lưu ngay, kiểm tra khôi phục, tải về', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  await open(page, '/monitor/backups');
  await expect(card(page, 'Job sao lưu')).toBeVisible();
  await btn(page, 'Sao lưu ngay').click();
  await confirmPop(page, 'Sao lưu');
  await expectToast(page, /sao lưu|Đã/i);
  const history = card(page, 'Lịch sử sao lưu').locator('.ant-table-row');
  await expect(history.first()).toContainText(/Chờ chạy|Đang chạy|Thành công/);

  // Dịch vụ backup của stack chạy lượt QUEUED; chờ tới khi xong
  await expect(async () => {
    await page.reload();
    await expect(card(page, 'Lịch sử sao lưu').locator('.ant-table-row').first()).toContainText(/Thành công|Lỗi/, { timeout: 2000 });
  }).toPass({ timeout: 4 * 60_000, intervals: [5000] });
  const first = card(page, 'Lịch sử sao lưu').locator('.ant-table-row').first();
  await expect(first, 'lượt sao lưu vừa chạy phải thành công').toContainText('Thành công');

  await expectDownload(page, first.locator('button').last(), /.+/);
  await first.locator('button').first().click();
  await expectToast(page, /khôi phục|Đã/i);
});
