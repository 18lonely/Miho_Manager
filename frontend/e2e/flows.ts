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

/** Một dòng hàng (VariantSelect + ĐVT + SL + đơn giá) trong form chứng từ mua / bán / đổi. */
export async function fillLine(page: Page, line: Locator, f: { sku: string; qty: number; price?: number; unit?: string }) {
  const selects = line.locator('.ant-select');
  await pickIn(page, selects.first(), f.sku, { search: f.sku });
  if (f.unit) await pickIn(page, selects.nth(1), f.unit, { search: '' });
  await line.getByPlaceholder('SL', { exact: true }).fill(String(f.qty));
  if (f.price !== undefined) await line.getByPlaceholder(/^Đơn giá/).fill(String(f.price));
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
