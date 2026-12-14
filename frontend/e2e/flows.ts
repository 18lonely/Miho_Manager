import { expect, type Locator, type Page } from '@playwright/test';
import { chooseFile, expectDownload } from './files';
import { btn, click, confirmPop, dialog, expectToast, pickIn } from './ui';

type UploadFile = { name: string; mimeType: string; buffer: Buffer };

/**
 * Luồng Import Excel (components/ImportExcel.tsx): mở popup → Tải file mẫu → chọn file lỗi (kiểm tra báo lỗi,
 * nút ghi bị khoá, "Chỉ dòng lỗi") → chọn file đúng → ghi.
 */
export async function importExcel(page: Page, trigger: Locator, opts: {
  bad?: UploadFile;
  good: UploadFile;
  before?: (d: Locator) => Promise<void>;
  /** Import tồn kho: nút ghi mở Popconfirm "Ghi sổ". */
  confirm?: string;
  toast: string | RegExp;
}) {
  await trigger.click();
  const d = dialog(page, /Import/);
  await expect(d).toBeVisible();
  await expectDownload(page, btn(d, 'Tải file mẫu'), /\.xlsx$/);
  if (opts.before) await opts.before(d);

  if (opts.bad) {
    await chooseFile(page, btn(d, 'Chọn file Excel'), opts.bad);
    await expect(d.locator('.ant-alert-error')).toContainText('dòng có lỗi');
    await expect(d.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(d.getByRole('button', { name: /Ghi/ }).last()).toBeDisabled();
    await d.getByRole('switch').click();
    await chooseFile(page, btn(d, 'Chọn file khác'), opts.good);
  } else {
    await chooseFile(page, btn(d, 'Chọn file Excel'), opts.good);
  }
  await expect(d.locator('.ant-alert-success')).toBeVisible();
  const commit = d.locator('.ant-modal-footer').getByRole('button', { name: /Ghi/ });
  await expect(commit).toBeEnabled();
  await commit.click();
  if (opts.confirm) await confirmPop(page, opts.confirm);
  await expectToast(page, opts.toast);
  await expect(dialog(page, /Import/)).toHaveCount(0);
}

/** Đóng popup bằng nút X ở góc. */
export async function closeDialog(d: Locator) {
  await d.locator('.ant-modal-close, .ant-drawer-close').first().click();
}

export { click };

const exact = (s: string) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

export type PickItem = { sku: string; qty?: number; unit?: string };

/**
 * Popup "Chọn sản phẩm" (components/ProductPickerPopup.tsx): bấm nút "Chọn sản phẩm" trong `scope`, tìm từng SKU,
 * đặt SL (ô +/−) hoặc tích chọn khi popup không có cột SL, đổi ĐVT nếu cần, rồi bấm nút thêm ở chân popup.
 */
export async function pickProducts(page: Page, scope: Locator, items: PickItem[]) {
  await btn(scope, 'Chọn sản phẩm').first().click();
  const searchBox = page.getByPlaceholder('Tìm tên sản phẩm, mã SKU, barcode…');
  const pp = page.locator('.ant-modal-wrap:visible .ant-modal').filter({ has: searchBox });
  await expect(pp).toBeVisible();
  for (const it of items) {
    await pp.getByPlaceholder('Tìm tên sản phẩm, mã SKU, barcode…').fill(it.sku);
    // Danh sách cũ còn hiện trong lúc debounce: chờ đúng dòng có mã SKU khớp tuyệt đối
    const r = pp.locator('.miho-picker-row').filter({ has: page.locator('.miho-picker-code', { hasText: exact(it.sku) }) });
    await expect(r).toHaveCount(1);
    const stepper = r.locator('.miho-qty-stepper input');
    if (await stepper.count()) await stepper.fill(String(it.qty ?? 1));
    else await r.locator('.ant-checkbox-input').check();
    await expect(r).toHaveClass(/selected/);
    // Ô ĐVT chỉ hiện khi SKU có từ 2 ĐVT trở lên
    if (it.unit && await r.locator('.ant-select').count()) await pickIn(page, r.locator('.ant-select').first(), it.unit, { search: '' });
  }
  await pp.locator('.miho-picker-footer-actions .ant-btn-primary').click();
  await expect(pp).toHaveCount(0);
}

/** Ô "Đơn bán gốc" (SalesOrderPickerTrigger): mở popup "Chọn đơn bán gốc", tìm theo mã đơn rồi bấm vào dòng. */
export async function pickSalesOrder(page: Page, scope: Locator, code: string) {
  await scope.locator('.miho-picker-trigger').first().click();
  const op = dialog(page, 'Chọn đơn bán gốc');
  await op.getByPlaceholder(/Tìm mã đơn/).fill(code);
  // Danh sách cũ còn hiện trong lúc debounce: chờ đúng dòng của đơn
  const r = op.locator('.miho-picker-row').filter({ has: page.locator('.miho-picker-entity-name', { hasText: exact(code) }) });
  await expect(r).toHaveCount(1);
  await r.click();
  await expect(dialog(page, 'Chọn đơn bán gốc')).toHaveCount(0);
  await expect(scope.locator('.miho-picker-trigger').first()).toContainText(code);
}

/** Dòng hàng theo SKU trong bảng dòng của form chứng từ (`.miho-order-lines-table`). */
export function orderLine(scope: Locator, sku: string) {
  return scope.locator('.miho-order-lines-table tbody tr')
    .filter({ has: scope.page().locator('.miho-picker-code', { hasText: exact(sku) }) });
}

/** Ô của dòng hàng `sku` dưới cột có tiêu đề `header` (bảng dòng không gộp ô nên vị trí th = vị trí td). */
export async function lineCell(scope: Locator, sku: string, header: string) {
  const heads = await scope.locator('.miho-order-lines-table thead th').allInnerTexts();
  const i = heads.findIndex((h) => h.trim() === header);
  expect(i, `Không thấy cột "${header}" (${heads.join(' | ')})`).toBeGreaterThanOrEqual(0);
  return orderLine(scope, sku).locator('> td').nth(i);
}

/** Popup xác nhận có ô lý do (huỷ phiếu, từ chối, trả về): điền lý do rồi bấm nút xác nhận. */
export async function reasonDialog(page: Page, title: string | RegExp, okText: string, reason = 'Kiểm thử E2E') {
  const d = dialog(page, title);
  await expect(d).toBeVisible();
  const ok = d.locator('.miho-crud-footer').getByRole('button', { name: new RegExp(`^(loading\\s+)?${okText}$`) });
  await expect(ok).toBeDisabled({ timeout: 1000 }).catch(() => undefined); // phần lớn popup khoá nút khi lý do trống
  await d.locator('textarea, input:not([type="hidden"])').first().fill(reason);
  await ok.click();
}

/** Bấm nút In: trang mở cửa sổ in (window.open), kiểm tra nội dung rồi đóng. */
export async function expectPrint(page: Page, trigger: Locator, text: string | RegExp) {
  const popup = page.waitForEvent('popup');
  await trigger.click();
  const w = await popup;
  await expect(w.locator('body')).toContainText(text);
  await w.close();
}

/** Trạng thái hiện ở tiêu đề popup chứng từ (LookupTag / Tag). */
export async function expectTitleStatus(d: Locator, status: string | RegExp) {
  await expect(d.locator('.ant-modal-title, .ant-drawer-title').first()).toContainText(status);
}
