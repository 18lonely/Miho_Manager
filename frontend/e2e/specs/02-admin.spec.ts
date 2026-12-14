import { CONTEXT_OPTIONS, expect, installToastRecorder, openSession, test } from '../fixtures';
import { USER_INITIAL_PASSWORD, USER_PASSWORD } from '../env';
import { chooseFile, hugeFile, pngFile } from '../files';
import {
  btn, card, click, confirmModal, confirmPop, dialog, expectDialogClosed, expectError, expectToast, field, fill, open,
  pick, pickFilter, row, rowDeleteBtn, rowEditBtn, search,
} from '../ui';

/** Mục 2 kịch bản: Cấu hình, Danh mục nền, Kho & vị trí, Lookup, Vai trò, Người dùng, Quy tắc IP. */

test.describe.configure({ mode: 'serial' });

test('TC-SET-01..03: thông tin công ty, logo, file quá lớn', async ({ page, run }) => {
  await open(page, '/admin/settings');
  const c = card(page, 'Thông tin công ty');
  await fill(c, 'Tên công ty / đơn vị', `Công ty E2E ${run}`);
  await fill(c, 'Mã số thuế', '0101234567');
  await fill(c, 'Điện thoại', '0281234567');
  await fill(c, 'Địa chỉ', '1 Đường Thử, TP.HCM');
  await fill(c, 'Email', 'e2e@example.com');

  await chooseFile(page, btn(c, 'Tải logo'), hugeFile());
  await expectError(page, /10 ?MB|quá lớn|vượt/i);

  await chooseFile(page, btn(c, 'Tải logo'), pngFile('logo.png'));
  await expect(c.locator('img').first()).toBeVisible();
  await click(c, 'Bỏ logo');
  await expect(btn(c, 'Bỏ logo')).toHaveCount(0);
  await chooseFile(page, btn(c, 'Tải logo'), pngFile('logo.png'));
  await expect(btn(c, 'Bỏ logo')).toBeVisible();
  await click(c, 'Lưu');
  await expectToast(page, 'Đã lưu cấu hình');
});

/**
 * Lưu một thẻ cấu hình và chờ trang nạp lại cấu hình xong.
 * LỖI ĐÃ BIẾT (SettingsPage): lưu một thẻ làm mọi thẻ khác setFieldsValue lại giá trị trên máy chủ, nên
 * phần đang sửa dở ở thẻ khác bị mất nếu sửa trước khi lượt nạp lại xong.
 */
async function saveCard(page: import('@playwright/test').Page, c: import('@playwright/test').Locator) {
  const reloaded = page.waitForResponse((r) => /\/api\/v1\/settings\/?$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET');
  await click(c, 'Lưu');
  await expectToast(page, 'Đã lưu cấu hình');
  await reloaded;
}

test('TC-SET-04..08: giá vốn, nhận vượt, ngưỡng duyệt, tuổi nợ, mật khẩu, rate limit', async ({ page }) => {
  await open(page, '/admin/settings');

  const costing = card(page, 'Phương pháp giá vốn');
  await costing.getByLabel('Nhập trước xuất trước (FIFO)').check();
  await saveCard(page, costing);

  const purchase = card(page, 'Nhập kho theo đơn mua');
  await fill(purchase, '% cho phép nhận vượt số lượng đặt', 10);
  await saveCard(page, purchase);

  const approval = card(page, 'Ngưỡng duyệt đơn bán');
  await fill(approval, 'Chiết khấu vượt', 20);
  await fill(approval, 'Tổng đơn trên', 5000000);
  for (const sw of ['Dư nợ + đơn vượt hạn mức công nợ của khách', 'Giá bán dưới giá vốn']) {
    const s = field(approval, sw);
    if ((await s.getAttribute('aria-checked')) !== 'true') await s.click();
  }
  await saveCard(page, approval);

  const aging = card(page, 'Nhóm tuổi nợ');
  await fill(aging, 'Mốc số ngày quá hạn', '30, 0');
  await click(aging, 'Lưu');
  await expect(aging.locator('.ant-form-item-explain-error')).toBeVisible();
  await fill(aging, 'Mốc số ngày quá hạn', '0, 30, 60, 90');
  await saveCard(page, aging);

  const pw = card(page, 'Chính sách mật khẩu');
  await fill(pw, 'Độ dài tối thiểu', 8);
  for (const sw of ['Có chữ hoa', 'Có chữ số']) {
    const s = field(pw, sw);
    if ((await s.getAttribute('aria-checked')) !== 'true') await s.click();
  }
  await saveCard(page, pw);
  await expect(field(pw, 'Có chữ hoa')).toHaveAttribute('aria-checked', 'true');

  // Không thử ngưỡng đăng nhập quá thấp: ô số tự kẹp về mức tối thiểu 3 và lưu được, sẽ khoá các lần đăng nhập sau của bộ test.
  const rate = card(page, 'Giới hạn tần suất (rate limit)');
  await fill(rate, 'Lần đăng nhập / 15 phút / IP', 500);
  await saveCard(page, rate);
});

const BASE_TABS = ['Kênh bán', 'ĐVVC', 'Đơn vị tính', 'Thuế suất', 'DM chi phí', 'Phòng ban'];

async function addCatalog(page: import('@playwright/test').Page, values: Record<string, string>, refs: Record<string, string> = {}) {
  await click(page.locator('.ant-card-extra'), 'Thêm');
  const d = dialog(page, /^Thêm /);
  for (const [k, v] of Object.entries(values)) await fill(d, k, v);
  for (const [k, v] of Object.entries(refs)) await pick(page, d, k, v);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu');
  await expectDialogClosed(page, /^Thêm /);
}

test('TC-CAT-01..06: danh mục nền — thêm, trùng mã, sửa, lọc, xoá', async ({ page, run }) => {
  await open(page, '/admin/channels');
  for (const t of BASE_TABS) {
    await page.locator('.ant-segmented-item').filter({ hasText: t }).click();
    await expect(page.locator('.ant-table')).toBeVisible();
  }

  await page.locator('.ant-segmented-item').filter({ hasText: 'Đơn vị tính' }).click();
  await addCatalog(page, { 'Mã': `C${run}`, 'Tên': `Cái ${run}` });
  await addCatalog(page, { 'Mã': `H${run}`, 'Tên': `Hộp ${run}` });

  // Trùng mã
  await click(page.locator('.ant-card-extra'), 'Thêm');
  let d = dialog(page, /^Thêm /);
  await fill(d, 'Mã', `C${run}`);
  await fill(d, 'Tên', 'Trùng');
  await click(d, 'Lưu');
  await expectError(page, /đã (có|tồn tại)|trùng/i);
  await click(d, 'Huỷ');

  // Sửa
  await search(page, `C${run}`);
  await rowEditBtn(row(page, `C${run}`)).click();
  d = dialog(page, /^Sửa /);
  await fill(d, 'Tên', `Cái E2E ${run}`);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu');
  await expect(row(page, `Cái E2E ${run}`)).toBeVisible();

  // Bản ghi tạm: ngừng dùng → lọc → xoá
  await addCatalog(page, { 'Mã': `TMP${run}`, 'Tên': `Tạm ${run}` });
  await search(page, `TMP${run}`);
  await rowEditBtn(row(page, `TMP${run}`)).click();
  d = dialog(page, /^Sửa /);
  await field(d, 'Đang sử dụng').click();
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu');
  await pickFilter(page, 'Trạng thái', 'Ngừng dùng');
  await expect(row(page, `TMP${run}`)).toBeVisible();
  await rowDeleteBtn(row(page, `TMP${run}`)).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');
  await expect(row(page, `TMP${run}`)).toHaveCount(0);

  await page.locator('.ant-segmented-item').filter({ hasText: 'Kênh bán' }).click();
  await addCatalog(page, { 'Mã': `KENH${run}`, 'Tên': `Kênh E2E ${run}` });
  await page.locator('.ant-segmented-item').filter({ hasText: 'ĐVVC' }).click();
  await addCatalog(page, { 'Mã': `GHN${run}`, 'Tên': `GHN E2E ${run}`, 'Điện thoại': '19001234' });
  await page.locator('.ant-segmented-item').filter({ hasText: 'DM chi phí' }).click();
  await addCatalog(page, { 'Mã': `CP${run}`, 'Tên': `Chi phí E2E ${run}` }, { 'Tài khoản hạch toán': '6428' });
  await page.locator('.ant-segmented-item').filter({ hasText: 'Phòng ban' }).click();
  await addCatalog(page, { 'Mã': `PB${run}`, 'Tên': `Phòng E2E ${run}` });
});

test('TC-WH-01..02: kho và vị trí kho', async ({ page, run }) => {
  await open(page, '/inventory/warehouses');
  for (const [code, name] of [[`KA${run}`, `Kho A ${run}`], [`KB${run}`, `Kho B ${run}`]]) {
    await addCatalog(page, { 'Mã': code, 'Tên': name, 'Địa chỉ': 'TP.HCM' });
  }
  await search(page, `KA${run}`);
  const r = row(page, `KA${run}`);
  await r.locator('.ant-table-row-expand-icon').click();
  const nested = page.locator('.ant-table-expanded-row');
  await expect(nested).toBeVisible();
  for (const loc of ['A-01', 'A-02', 'A-99']) {
    await click(nested, 'Thêm');
    const d = dialog(page, /^Thêm vị trí kho/);
    await fill(d, 'Mã', loc);
    await fill(d, 'Mô tả', `Kệ ${loc}`);
    await click(d, 'Lưu');
    await expectToast(page, 'Đã lưu');
  }
  // Trùng mã vị trí trong cùng kho
  await click(nested, 'Thêm');
  const d = dialog(page, /^Thêm vị trí kho/);
  await fill(d, 'Mã', 'A-01');
  await click(d, 'Lưu');
  await expectError(page, /đã (có|tồn tại)|trùng/i);
  await click(d, 'Huỷ');
  await rowDeleteBtn(row(nested, 'A-99')).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');
  await expect(row(nested, 'A-99')).toHaveCount(0);
});

test('TC-LKP-01..06: lookup chung', async ({ page, run }) => {
  await open(page, '/admin/lookups');
  const types = card(page, 'Loại danh mục');
  await types.locator('.miho-lookup-item').filter({ hasText: 'Trạng thái đơn hàng' }).click();
  await expect(page.getByRole('button', { name: 'Thêm giá trị' })).toHaveCount(0);

  await types.locator('.miho-lookup-item').filter({ hasText: 'Thương hiệu' }).click();
  for (const code of [`BR${run}`, `BRTMP${run}`]) {
    await click(page, 'Thêm giá trị');
    const d = dialog(page, 'Thêm giá trị');
    await fill(d, 'Mã', code);
    await fill(d, 'Tên hiển thị', `Hiệu ${code}`);
    await fill(d, 'Thứ tự', 5);
    await click(d, 'Lưu');
    await expectToast(page, 'Đã lưu');
  }
  await rowEditBtn(row(page, `BR${run}`)).click();
  const d = dialog(page, 'Sửa giá trị');
  await fill(d, 'Tên hiển thị', `Thương hiệu E2E ${run}`);
  await click(d, 'Lưu');
  await expect(row(page, `Thương hiệu E2E ${run}`)).toBeVisible();
  await rowDeleteBtn(row(page, `BRTMP${run}`)).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');

  await types.locator('.miho-lookup-item').filter({ hasText: 'Loại khách hàng' }).click();
  await click(page, 'Thêm giá trị');
  const d2 = dialog(page, 'Thêm giá trị');
  await fill(d2, 'Mã', `LKH${run}`);
  await fill(d2, 'Tên hiển thị', `Khách sỉ ${run}`);
  await click(d2, 'Lưu');
  await expectToast(page, 'Đã lưu');
});

test('TC-ROLE-01..06: vai trò và ma trận quyền', async ({ page, run }) => {
  await open(page, '/admin/roles');
  await page.getByRole('link', { name: 'Quản trị hệ thống' }).click().catch(() => row(page, 'Quản trị hệ thống').locator('a').click());
  let d = dialog(page, /Vai trò: Quản trị hệ thống/);
  await expect(d.getByText('Vai trò Quản trị hệ thống luôn có toàn bộ quyền.')).toBeVisible();
  await d.locator('.ant-modal-close').click();

  await click(page, 'Thêm vai trò');
  d = dialog(page, 'Thêm vai trò');
  await fill(d, 'Mã', `E2E_KHO_${run}`);
  await fill(d, 'Tên vai trò', `Thủ kho E2E ${run}`);
  await fill(d, 'Mô tả', 'Vai trò kiểm thử phạm vi kho');
  await d.getByLabel('Theo kho được gán').check();
  const panel = (name: string) => d.locator('.ant-collapse-item').filter({ has: page.locator('.ant-collapse-header', { hasText: name }) });
  // Tích cả phân hệ Kho, rồi bỏ "Xem giá trị tồn" và "Huỷ" của phiếu nhập
  await panel('Kho').locator('.ant-collapse-header .ant-checkbox-input').check();
  await panel('Kho').locator('.ant-collapse-header').click();
  const kho = panel('Kho');
  await kho.locator('tr').filter({ hasText: 'Tồn kho' }).getByLabel('Xem giá trị tồn').uncheck();
  await kho.locator('tr').filter({ hasText: 'Phiếu nhập kho' }).getByLabel('Huỷ').uncheck();
  // Sản phẩm: chỉ xem
  await panel('Sản phẩm').locator('.ant-collapse-header').click();
  for (const f of ['Sản phẩm', 'Danh mục sản phẩm']) {
    await panel('Sản phẩm').locator('tr').filter({ hasText: new RegExp(`^${f}`) }).getByLabel('Xem', { exact: true }).check();
  }
  await expect(panel('Kho').locator('.ant-collapse-header .ant-checkbox-indeterminate')).toBeVisible();
  await click(d, 'Lưu');
  await expectToast(page, /Đã lưu vai trò/);

  // Vai trò tạm để xoá
  await click(page, 'Thêm vai trò');
  d = dialog(page, 'Thêm vai trò');
  await fill(d, 'Mã', `E2E_TMP_${run}`);
  await fill(d, 'Tên vai trò', `Tạm ${run}`);
  await click(d, 'Lưu');
  await expectToast(page, /Đã lưu vai trò/);
  await rowDeleteBtn(row(page, `Tạm ${run}`)).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá vai trò');
});

async function addUser(page: import('@playwright/test').Page, run: string, username: string, fullName: string, role: string, warehouse?: string) {
  await click(page, 'Thêm người dùng');
  const d = dialog(page, 'Thêm người dùng');
  await chooseFile(page, btn(d, 'Tải ảnh'), pngFile('avatar.png'));
  await expect(btn(d, 'Bỏ ảnh')).toBeVisible();
  await fill(d, 'Tên đăng nhập', username);
  await fill(d, 'Họ tên', fullName);
  await fill(d, 'Mật khẩu ban đầu', USER_INITIAL_PASSWORD);
  await fill(d, 'Email', `${username}@example.com`);
  await pick(page, d, 'Phòng ban', `PB${run}`);
  await pick(page, d, 'Vai trò', role, { multiple: true });
  if (warehouse) await pick(page, d, 'Kho được phép thao tác', warehouse, { multiple: true });
  await click(d, 'Lưu');
}

test('TC-USR-01..05: thêm, trùng tên, sửa, lọc người dùng', async ({ page, run }) => {
  const r = run.toLowerCase();
  await open(page, '/admin/users');
  await addUser(page, run, `e2e.kho.${r}`, `Thủ kho E2E ${run}`, `Thủ kho E2E ${run}`, `KA${run}`);
  await expectToast(page, 'Đã lưu người dùng');
  await addUser(page, run, `e2e.duyet.${r}`, `Giám đốc E2E ${run}`, 'Giám đốc');
  await expectToast(page, 'Đã lưu người dùng');
  await addUser(page, run, `e2e.tmp.${r}`, `Tạm E2E ${run}`, 'Thủ quỹ');
  await expectToast(page, 'Đã lưu người dùng');

  await addUser(page, run, `e2e.kho.${r}`, 'Trùng', 'Thủ quỹ');
  await expectError(page, /đã (có|tồn tại|được dùng)|trùng/i);
  await dialog(page, 'Thêm người dùng').locator('.ant-modal-close').click();

  await search(page, `e2e.tmp.${r}`);
  await row(page, `e2e.tmp.${r}`).locator('a').first().click();
  const d = dialog(page, 'Sửa người dùng');
  await click(d, 'Bỏ ảnh');
  await fill(d, 'Điện thoại', '0901234567');
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu người dùng');
});

test('TC-AUTH-07..10 + TC-USR-06..11: đổi MK lần đầu, phiên, đặt lại MK, khoá / mở khoá', async ({ page, browser, run }) => {
  const r = run.toLowerCase();
  const user = `e2e.tmp.${r}`;

  // Đăng nhập lần đầu bị bắt đổi mật khẩu; MK yếu bị từ chối theo chính sách
  const other = await (async () => {
    const ctx = await browser.newContext(CONTEXT_OPTIONS);
    await installToastRecorder(ctx);
    const p = await ctx.newPage();
    await p.goto('/login');
    await p.getByLabel('Tên đăng nhập').fill(user);
    await p.getByLabel('Mật khẩu', { exact: true }).fill(USER_INITIAL_PASSWORD);
    await click(p, 'Đăng nhập');
    await p.waitForURL('**/change-password');
    await p.goto('/sales/orders');
    await expect(p).toHaveURL(/change-password/);
    await p.getByLabel('Mật khẩu hiện tại').fill(USER_INITIAL_PASSWORD);
    await p.getByLabel('Mật khẩu mới', { exact: true }).fill('yeu');
    await p.getByLabel('Nhập lại mật khẩu mới').fill('khac');
    await click(p, 'Đổi mật khẩu');
    await expect(p.getByText(/không khớp/i)).toBeVisible();
    await p.getByLabel('Mật khẩu mới', { exact: true }).fill('abcdefgh');
    await p.getByLabel('Nhập lại mật khẩu mới').fill('abcdefgh');
    await click(p, 'Đổi mật khẩu');
    await expectError(p, /chữ hoa|chữ số|ký tự/i);
    await p.getByLabel('Mật khẩu mới', { exact: true }).fill(USER_PASSWORD);
    await p.getByLabel('Nhập lại mật khẩu mới').fill(USER_PASSWORD);
    await click(p, 'Đổi mật khẩu');
    await expectToast(p, 'Đã đổi mật khẩu');
    await p.waitForURL((u) => u.pathname !== '/change-password');
    return { ctx, p };
  })();

  await open(page, '/admin/users');
  await search(page, user);
  const menu = async (item: string) => {
    await row(page, user).locator('button').last().click();
    await page.getByRole('menuitem', { name: item }).click();
  };

  await menu('Phiên đăng nhập');
  let d = dialog(page, /Phiên đăng nhập/);
  await expect(d.locator('.ant-table-row').first()).toBeVisible();
  await click(d, 'Buộc đăng xuất mọi phiên');
  await confirmModal(page, 'Đăng xuất');
  await expect(d.getByText('Không có phiên nào đang hoạt động')).toBeVisible();
  await click(d, 'Đóng');
  // Phiên kia bị đá ra ở thao tác tiếp theo
  await other.p.reload();
  await other.p.waitForURL('**/login');

  await menu('Đặt lại mật khẩu');
  d = dialog(page, /Đặt lại mật khẩu/);
  await fill(d, 'Mật khẩu mới', USER_INITIAL_PASSWORD);
  await click(d, 'Đặt lại');
  await expectDialogClosed(page, /Đặt lại mật khẩu/);

  await menu('Khoá tài khoản');
  await confirmModal(page, 'Khoá');
  await expect(row(page, user).getByText('Đã khoá')).toBeVisible();
  await other.p.getByLabel('Tên đăng nhập').fill(user);
  await other.p.getByLabel('Mật khẩu', { exact: true }).fill(USER_INITIAL_PASSWORD);
  await click(other.p, 'Đăng nhập');
  await expect(other.p.locator('.ant-alert-error')).toBeVisible();

  await menu('Mở khoá');
  await expect(row(page, user).getByText('Đã khoá')).toHaveCount(0);
  await click(other.p, 'Đăng nhập');
  await other.p.waitForURL('**/change-password');
  await other.ctx.close();

  // Lọc theo trạng thái
  await pickFilter(page, 'Trạng thái', 'Hoạt động');
  await expect(row(page, user)).toBeVisible();

  // Không tự khoá chính mình
  await search(page, 'admin');
  await row(page, 'admin').first().locator('button').last().click();
  await expect(page.getByRole('menuitem', { name: 'Khoá tài khoản' })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('Người duyệt và thủ kho đăng nhập lần đầu, đổi mật khẩu', async ({ browser, run }) => {
  const r = run.toLowerCase();
  for (const u of [`e2e.kho.${r}`, `e2e.duyet.${r}`]) {
    const s = await openSession(browser, u, USER_INITIAL_PASSWORD, USER_PASSWORD);
    await s.ctx.close();
  }
});

test('TC-IP-01..04: quy tắc IP', async ({ page, run }) => {
  const ip = `10.99.${parseInt(run, 36) % 250}.${(Date.now() % 250) + 1}`; // chạy lại trên cùng run không trùng
  await open(page, '/monitor/ip-rules');
  await click(page, 'Thêm quy tắc');
  let d = dialog(page, 'Thêm quy tắc IP');
  await fill(d, 'IP hoặc dải CIDR', '10.0.0.1/40');
  await click(d, 'Lưu');
  await expectError(page, /CIDR/);
  await click(d, 'Huỷ');

  await click(page, 'Thêm quy tắc');
  d = dialog(page, 'Thêm quy tắc IP');
  await fill(d, 'IP hoặc dải CIDR', ip);
  await pick(page, d, 'Loại', 'Tin cậy');
  await expect(field(d, 'Hạn mức (request / phút)')).toBeVisible();
  await fill(d, 'Hạn mức (request / phút)', 300);
  await fill(d, 'Ghi chú', 'E2E');
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu quy tắc IP');

  await row(page, ip).locator('a').first().click();
  d = dialog(page, 'Sửa quy tắc IP');
  await pick(page, d, 'Loại', 'Chặn');
  await expect(field(d, 'Hạn mức (request / phút)')).toHaveCount(0);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu quy tắc IP');
  await expect(row(page, ip).getByText('Chặn')).toBeVisible();

  await row(page, ip).getByRole('button', { name: 'Xoá' }).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá');
  await expect(row(page, ip)).toHaveCount(0);
});

test('LỖI ĐÃ BIẾT: sửa và lưu lại ngay sau lỗi máy chủ bị bỏ qua âm thầm', async ({ page, run }) => {
  test.fail(true, 'Sau khi API trả 400, bấm Lưu lại trong ~3 giây không gửi request nào và không báo gì '
    + '(form.validateFields() reject bị .catch(() => undefined) nuốt). Đợi > 3,5 giây thì lưu được. Gỡ test.fail khi đã sửa.');
  const ip = `10.98.${parseInt(run, 36) % 250}.1`;
  await open(page, '/monitor/ip-rules');
  await click(page, 'Thêm quy tắc');
  const d = dialog(page, 'Thêm quy tắc IP');
  await fill(d, 'IP hoặc dải CIDR', '10.0.0.1/40');
  await click(d, 'Lưu');
  await expectError(page, /CIDR/);
  await fill(d, 'IP hoặc dải CIDR', ip);
  await fill(d, 'Ghi chú', 'E2E');
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu quy tắc IP');
});
