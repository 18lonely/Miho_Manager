import { CONTEXT_OPTIONS, expect, installToastRecorder, test } from '../fixtures';
import { ADMIN_PASSWORD } from '../env';
import { btn, click, dialog, expectError, field } from '../ui';

/** Mục 1 kịch bản: đăng nhập, điều hướng, tìm nhanh, theme, trang Sắp có. */

const MODULES: { label: string; tabs: string[]; soon?: string[] }[] = [
  { label: 'Bán hàng', tabs: ['Đơn bán hàng', 'Khách trả hàng', 'Khách đổi hàng', 'Đối soát COD / sàn', 'Bảng giá'] },
  { label: 'Đối tác', tabs: ['Khách hàng', 'Nhà cung cấp', 'ĐVVC & sàn thu hộ'] },
  { label: 'Mua hàng', tabs: ['Đơn mua PO', 'Chi phí mua hàng', 'Trả hàng NCC'] },
  { label: 'Sản phẩm', tabs: ['Danh sách SP', 'Danh mục SP'] },
  { label: 'Kho vận', tabs: ['Tồn kho', 'Phiếu nhập', 'Phiếu xuất', 'Chuyển kho', 'Hàng lỗi / hỏng', 'Kiểm kê', 'Kho & Vị trí'] },
  {
    label: 'Tài chính',
    tabs: ['Phiếu thu / chi', 'Sổ quỹ', 'Tài khoản quỹ', 'Phải thu', 'Phải trả', 'Chi phí HĐ', 'Đối chiếu CN', 'Phân bổ CP', 'Bảng lương'],
  },
  { label: 'Kế toán', tabs: ['Sổ NKC', 'Bút toán tay', 'Kỳ kế toán', 'Hệ thống TK', 'Định khoản tự động', 'Số dư đầu kỳ'] },
  {
    label: 'Báo cáo',
    tabs: ['Lãi lỗ', 'Sổ cái & CĐPS', 'Đối chiếu sổ', 'Bán hàng', 'Xuất nhập tồn', 'Công nợ', 'Dòng tiền', 'Chi phí'],
  },
  {
    label: 'Hệ thống',
    tabs: ['Người dùng', 'Vai trò & quyền', 'Danh mục nền', 'Lookup chung', 'Cấu hình', 'Mẫu in', 'Nhật ký HĐ', 'Sao lưu', 'Quy tắc IP'],
    soon: ['Nhật ký KT'],
  },
];

test.describe('Đăng nhập (trình duyệt riêng)', () => {
  test('TC-AUTH-01..05: form đăng nhập, sai mật khẩu, theme, quên mật khẩu', async ({ browser }) => {
    const ctx = await browser.newContext(CONTEXT_OPTIONS);
    await installToastRecorder(ctx);
    const page = await ctx.newPage();
    await page.goto('/login');

    await click(page, 'Đăng nhập');
    await expect(page.getByText('Nhập tên đăng nhập')).toBeVisible();
    await expect(page.getByText('Nhập mật khẩu', { exact: true })).toBeVisible();

    await page.getByLabel('Tên đăng nhập').fill('admin');
    await page.getByLabel('Mật khẩu', { exact: true }).fill('sai-mat-khau');
    await click(page, 'Đăng nhập');
    await expectError(page, 'Tên đăng nhập hoặc mật khẩu không đúng');

    const theme = page.getByRole('button', { name: /Chuyển sang giao diện/ });
    const before = await theme.getAttribute('aria-label');
    await theme.click();
    await expect(theme).not.toHaveAttribute('aria-label', before!);
    await page.reload();
    await expect(page.getByRole('button', { name: /Chuyển sang giao diện/ })).not.toHaveAttribute('aria-label', before!);
    await page.getByRole('button', { name: /Chuyển sang giao diện/ }).click();

    await click(page, 'Quên mật khẩu?');
    const d = dialog(page, 'Quên mật khẩu');
    await field(d, 'Tên đăng nhập').fill('admin');
    await field(d, /Ghi chú cho quản trị/).fill('E2E: SĐT 0900000000');
    await click(d, 'Gửi yêu cầu');
    // API giới hạn số lần gửi theo ~15 phút: chạy lại liền nhau thì nhận thông báo "Quá nhiều yêu cầu" (cũng là hành vi đúng).
    const outcome = d.locator('.ant-alert-success, .ant-alert-error');
    await expect(outcome.first()).toBeVisible();
    if (await d.locator('.ant-alert-success').count()) {
      await click(d, 'Đóng');
    } else {
      await expect(d.locator('.ant-alert-error')).toContainText('Quá nhiều yêu cầu');
      await click(d, 'Huỷ');
    }
    await expect(dialog(page, 'Quên mật khẩu')).toHaveCount(0);

    await page.getByLabel('Tên đăng nhập').fill('admin');
    await page.getByLabel('Mật khẩu', { exact: true }).fill(ADMIN_PASSWORD);
    await click(page, 'Đăng nhập');
    await page.waitForURL((u) => u.pathname === '/');
    await ctx.close();
  });
});

test.describe.serial('Khung ứng dụng', () => {
  test('TC-NAV-01..04: mọi phân hệ, mọi tab, các tab Sắp có', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.ant-card').first()).toBeVisible();
    const top = page.getByRole('navigation', { name: 'Danh sách phân hệ' });
    for (const m of MODULES) {
      await top.getByRole('button', { name: m.label, exact: true }).click();
      for (const t of m.tabs) {
        await page.getByRole('tab', { name: t, exact: true }).click();
        await expect(page.locator('.miho-content .ant-card').first(), `${m.label} › ${t}`).toBeVisible();
        await expect(page.getByText('Chức năng đang được xây dựng'), `${m.label} › ${t} không được là trang Sắp có`).toHaveCount(0);
      }
      for (const t of m.soon ?? []) {
        await page.getByRole('tab', { name: t, exact: true }).click();
        await expect(page.getByText('Chức năng đang được xây dựng'), `${m.label} › ${t}`).toBeVisible();
      }
    }
    await page.getByRole('button', { name: 'Trang chủ Miho Manager' }).first().click();
    await expect(page).toHaveURL('/');
  });

  test('TC-NAV-05..06: thu gọn chỉ hiện icon, thu gọn vào mép', async ({ page }) => {
    await page.goto('/sales/orders');
    await page.getByRole('button', { name: 'Thu gọn thanh điều hướng', exact: true }).click();
    await page.reload();
    await expect(page.locator('.miho-island-item[data-compact="true"]').first()).toBeVisible();
    await page.getByRole('button', { name: 'Mở rộng thanh điều hướng', exact: true }).click();
    await expect(page.locator('.miho-island-item[data-compact="false"]').first()).toBeVisible();

    await page.getByRole('button', { name: 'Thu gọn thanh điều hướng lên viền trên' }).click();
    await page.getByRole('button', { name: 'Mở thanh điều hướng chính' }).first().click();
    await expect(page.getByRole('navigation', { name: 'Danh sách phân hệ' })).toBeVisible();
  });

  test('TC-NAV-07..08: tìm nhanh Ctrl K và đổi theme', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.miho-shell')).toBeVisible();
    await expect(page.locator('.ant-card').first()).toBeVisible();
    await page.keyboard.press('Control+k');
    const input = page.getByRole('textbox', { name: 'Tìm nhanh' });
    await input.fill('kiem ke');
    await input.press('ArrowDown');
    await input.press('ArrowUp');
    await input.press('Enter');
    await expect(page).toHaveURL('/inventory/counts');

    await page.getByRole('button', { name: 'Tìm nhanh' }).first().click();
    await page.getByRole('textbox', { name: 'Tìm nhanh' }).fill('so quy');
    await page.locator('.miho-palette-item').first().click();
    await expect(page).toHaveURL('/cash/book');

    await page.getByRole('button', { name: 'Tìm nhanh' }).first().click();
    await expect(page.getByRole('textbox', { name: 'Tìm nhanh' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('textbox', { name: 'Tìm nhanh' })).toHaveCount(0);

    const theme = page.getByRole('button', { name: /Chuyển sang giao diện/ }).first();
    const before = await theme.getAttribute('aria-label');
    await theme.click();
    await expect(theme).not.toHaveAttribute('aria-label', before!);
    await theme.click();
    await expect(theme).toHaveAttribute('aria-label', before!);
  });

  test('TC-NAV-10: URL không tồn tại hiện trang tạm', async ({ page }) => {
    await page.goto('/khong-ton-tai');
    await expect(page.getByText('Chức năng đang được xây dựng')).toBeVisible();
  });

  test('TC-NTF-01..04: chuông thông báo (yêu cầu quên mật khẩu đã gửi ở trên)', async ({ page }) => {
    await page.goto('/');
    const bell = page.getByRole('button', { name: /^Thông báo/ });
    await expect(bell).toBeVisible();
    const hadUnread = /chưa đọc/.test((await bell.getAttribute('aria-label')) ?? '');
    await bell.click();
    const pop = page.locator('.ant-popover:visible');
    await expect(pop.locator('.miho-notice-item').first()).toBeVisible();
    if (hadUnread) {
      await btn(pop, 'Đánh dấu đã đọc tất cả').click();
      await expect(bell).toHaveAccessibleName('Thông báo');
    }
    await expect(btn(pop, 'Đánh dấu đã đọc tất cả')).toBeDisabled();
    await pop.locator('.miho-notice-item').first().click();
    await expect(page).not.toHaveURL('/');
  });

  test('TC-AUTH-12: đổi mật khẩu từ menu tài khoản (mở / huỷ)', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Tài khoản' }).first().click();
    await page.getByRole('menuitem', { name: 'Đổi mật khẩu' }).click();
    const d = dialog(page, 'Đổi mật khẩu');
    await expect(d).toBeVisible();
    await click(d, 'Đổi mật khẩu');
    await expect(d.getByText('Nhập mật khẩu hiện tại')).toBeVisible();
    await d.locator('.ant-modal-close').click();
    await expect(dialog(page, 'Đổi mật khẩu')).toHaveCount(0);
  });
});
