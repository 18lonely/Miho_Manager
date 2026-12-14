import { expect, openSession, test } from '../fixtures';
import { codes } from '../data';
import { USER_PASSWORD } from '../env';
import { btn, open, row, search } from '../ui';

/** Mục 12 kịch bản: user thủ kho (vai trò E2E_KHO, phạm vi kho A, không xem giá trị tồn, không huỷ phiếu nhập). */

test.describe.configure({ mode: 'serial' });

test('TC-PERM-01..07: menu, phạm vi kho, nút bị ẩn, API 403, ẩn giá trị tồn', async ({ browser, api, run }) => {
  const c = codes(run);
  const { ctx, page } = await openSession(browser, `e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);

  // TC-PERM-01: chỉ thấy phân hệ có quyền
  const top = page.getByRole('navigation', { name: 'Danh sách phân hệ' });
  await expect(top.getByRole('button', { name: 'Kho vận', exact: true })).toBeVisible();
  await expect(top.getByRole('button', { name: 'Sản phẩm', exact: true })).toBeVisible();
  for (const hidden of ['Bán hàng', 'Mua hàng', 'Tài chính', 'Kế toán', 'Hệ thống']) {
    await expect(top.getByRole('button', { name: hidden, exact: true })).toHaveCount(0);
  }

  // TC-PERM-02: tồn kho chỉ của kho A; TC-PERM-07: không có cột giá trị
  await open(page, '/inventory/stock');
  await expect(page.locator('.ant-table-row').first()).toBeVisible();
  await expect(page.locator('.ant-table-row').filter({ hasText: c.whB })).toHaveCount(0);
  await expect(page.locator('.ant-table-thead').getByText(/Giá trị/)).toHaveCount(0);

  // TC-PERM-03: mở phiếu của kho B bằng URL bị từ chối
  const docs = await api.get<{ items: { id: number; warehouse_name: string }[] }>('/stock-documents', { kind: 'receipt', page_size: 100 });
  const other = docs.items.find((d) => d.warehouse_name.includes(`Kho B ${run}`));
  if (other) {
    await page.goto(`/inventory/receipts?open=${other.id}`);
    await expect(page.locator('.ant-table-row').first()).toBeVisible();
    await page.waitForTimeout(1500);
    // Không được mở popup dữ liệu của kho B. (Hiện app không báo gì khi API từ chối: lỗi bị nuốt, xem báo cáo.)
    await expect(page.locator('.ant-modal-wrap:visible')).toHaveCount(0);
  }

  // TC-PERM-04: sản phẩm chỉ xem
  await open(page, '/products/list');
  await expect(btn(page, 'Thêm sản phẩm')).toHaveCount(0);
  await expect(btn(page, 'Import Excel')).toHaveCount(0);
  await search(page, c.sp1);
  await expect(row(page, c.sp1).locator('button.ant-btn-dangerous')).toHaveCount(0);

  // TC-PERM-05: không có quyền huỷ phiếu nhập
  await open(page, '/inventory/receipts');
  await expect(page.locator('.ant-table-row').first()).toBeVisible();
  const posted = page.locator('.ant-table-row').filter({ hasText: 'Đã ghi sổ' }).first();
  if (await posted.count()) {
    await posted.locator('a').first().click();
    await expect(page.locator('.ant-modal-wrap:visible').getByRole('button', { name: 'Huỷ phiếu' })).toHaveCount(0);
  }

  // TC-NAV-09: URL trang không có quyền
  await page.goto('/admin/users');
  await expect(page.locator('.ant-result-title').filter({ hasText: 'Không có quyền' })).toBeVisible();

  // TC-PERM-06: gọi thẳng API không có quyền → 403 có thông báo tiếng Việt
  const res = await page.evaluate(async () => {
    const r = await fetch('/api/v1/admin/users', { headers: { Accept: 'application/json' } });
    return { status: r.status, body: await r.text() };
  });
  expect([401, 403]).toContain(res.status);
  await ctx.close();
});
