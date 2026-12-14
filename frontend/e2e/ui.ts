import { expect, type Locator, type Page } from '@playwright/test';

/** Helper thao tác Ant Design 5 theo cách người dùng bấm thật (không gọi API thay thao tác). */

export const today = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

/**
 * Nút theo nhãn. Chuỗi = khớp đúng nhãn. Nút Ant Design từng ở trạng thái loading giữ lại icon
 * "loading" ẩn trong DOM nên tên truy cập được thành "loading Lưu": cho phép tiền tố đó.
 */
export function btn(scope: Page | Locator, name: string | RegExp) {
  const re = typeof name === 'string' ? new RegExp(`^(loading\\s+)?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : name;
  return scope.getByRole('button', { name: re });
}

export async function click(scope: Page | Locator, name: string | RegExp) {
  await btn(scope, name).click();
}

/** Popup đang mở (Modal / Drawer) có tiêu đề chứa `title`; không truyền thì lấy popup trên cùng. */
export function dialog(page: Page, title?: string | RegExp): Locator {
  const all = page.locator('.ant-modal-wrap:visible .ant-modal, .ant-drawer-content-wrapper:visible');
  if (!title) return all.last();
  return all.filter({ has: page.locator('.ant-modal-title, .ant-drawer-title').filter({ hasText: title }) }).last();
}

/** Đóng mọi popup đang mở (bấm nút X từ popup trên cùng xuống), xác nhận "Đóng luôn" nếu được hỏi. */
export async function closeAllDialogs(page: Page) {
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(400); // chờ hiệu ứng mở / đóng popup xong
    const confirm = page.locator('.ant-modal-confirm:visible').filter({ has: page.getByRole('button', { name: 'Đóng luôn' }) });
    if (await confirm.count()) {
      await confirm.getByRole('button', { name: 'Đóng luôn' }).click();
      continue;
    }
    const top = page.locator('.ant-modal-wrap:visible .ant-modal, .ant-drawer-content-wrapper:visible').last();
    if (!(await top.count())) return;
    await top.locator('.ant-modal-close, .ant-drawer-close').first().click({ timeout: 3000 }).catch(() => undefined);
  }
}

export async function expectDialogClosed(page: Page, title: string | RegExp) {
  await expect(dialog(page, title)).toHaveCount(0);
}

/** Bấm nút xác nhận trong Popconfirm đang mở. */
export async function confirmPop(page: Page, okText: string) {
  const pop = page.locator('.ant-popconfirm:visible').last();
  await expect(pop).toBeVisible();
  await btn(pop, okText).click();
}

/** Bấm nút trong hộp modal.confirm (Ant Design `Modal.confirm`). */
export async function confirmModal(page: Page, okText: string) {
  const box = page.locator('.ant-modal-confirm:visible').last();
  await expect(box).toBeVisible();
  await btn(box, okText).click();
}

/**
 * Chờ một thông báo MỚI khớp `text` (xem installToastRecorder). Mỗi thông báo chỉ được dùng một lần,
 * nên thông báo cũ còn hiện trên màn hình không làm test qua nhầm.
 */
export async function expectToast(page: Page, text: string | RegExp) {
  const re = typeof text === 'string' ? { s: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f: '' } : { s: text.source, f: text.flags };
  await expect.poll(() => page.evaluate(({ s, f }) => {
    const w = window as unknown as { __toasts?: Element[]; __toastSeen: number };
    if (!w.__toasts) return 'chưa cài bộ ghi thông báo';
    const rx = new RegExp(s, f);
    for (let i = w.__toastSeen; i < w.__toasts.length; i++) {
      if (rx.test(w.__toasts[i].textContent ?? '')) {
        w.__toastSeen = i + 1;
        return 'ok';
      }
    }
    return w.__toasts.slice(w.__toastSeen).map((e) => e.textContent).join(' | ') || '(chưa có thông báo mới)';
  }, re), { message: `Chờ thông báo mới "${text}"`, timeout: 10_000 }).toBe('ok');
}

export async function expectError(page: Page, text: string | RegExp) {
  await expect(page.locator('.ant-message-notice-error, .ant-alert-error, .ant-form-item-explain-error, .ant-modal-confirm-error')
    .filter({ hasText: text }).first()).toBeVisible();
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Form.Item theo nhãn. Không dùng getByLabel: nhiều form trên cùng trang (form trang + form popup)
 * sinh trùng id (`username`, `note`…) nên `<label for>` có thể trỏ sang ô của form khác.
 */
export function formItem(scope: Page | Locator, label: string | RegExp) {
  const re = typeof label === 'string' ? new RegExp(`^\\s*${esc(label)}\\s*$`) : label;
  return scope.locator('.ant-form-item-label > label').filter({ hasText: re })
    .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-form-item ")][1]').last();
}

/** Ô nhập của Form.Item theo nhãn (input / textarea / switch; với Select là ô tìm bên trong). */
export function field(scope: Page | Locator, label: string | RegExp) {
  return formItem(scope, label).locator('.ant-form-item-control')
    .locator('input:not([type="hidden"]):not([type="file"]), textarea, button[role="switch"]').first();
}

export async function fill(scope: Page | Locator, label: string | RegExp, value: string | number) {
  const el = field(scope, label);
  await el.fill(String(value));
}

function openDropdown(page: Page) {
  return page.locator('.ant-select-dropdown:visible');
}

/** Chọn giá trị trong một Select (theo locator ô chọn). `text` khớp một phần nhãn tuỳ chọn. */
export async function pickIn(page: Page, select: Locator, text: string | RegExp, opts: { multiple?: boolean; search?: string; keyboard?: boolean } = {}) {
  // Luôn bấm vào khung .ant-select (bấm vào input có thể bị phần giá trị đang chọn che). Locator tự chờ phần tử hiện.
  const box = select.locator('xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]');
  const input = box.locator('input').first();
  await box.click();
  if (await input.isEditable().catch(() => false)) {
    const q = opts.search ?? (typeof text === 'string' ? text : undefined);
    if (q) await input.pressSequentially(q, { delay: 15 });
  }
  const option = openDropdown(page).locator('.ant-select-item-option').filter({ hasText: text }).first();
  // Danh sách ảo chỉ vẽ ~10 mục: cuộn dần để tìm tuỳ chọn ở cuối danh sách
  for (let i = 0; i < 30 && !(await option.count()); i++) {
    await openDropdown(page).locator('.rc-virtual-list-holder, .ant-select-item-option').first().hover();
    await page.mouse.wheel(0, i < 10 ? -200 : 200); // lên đầu trước (danh sách mở ở mục đang chọn), rồi xuống
    await page.waitForTimeout(80);
  }
  await expect(option).toBeVisible();
  if (opts.keyboard) {
    // Chọn bằng bàn phím: tuỳ chọn đang active (khớp ô tìm) + Enter.
    await expect(openDropdown(page).locator('.ant-select-item-option-active')).toContainText(text);
    await page.keyboard.press('Enter');
  } else {
    await option.click();
  }
  if (opts.multiple) await page.keyboard.press('Escape');
  await expect(openDropdown(page)).toHaveCount(0);
}

/** Ô lọc (Select không nằm trong Form.Item) theo placeholder hoặc giá trị đang chọn. */
export async function pickFilter(page: Page, placeholder: string | RegExp, text: string | RegExp, opts: { multiple?: boolean } = {}) {
  const sel = page.locator('.ant-select').filter({ has: page.locator('.ant-select-selection-placeholder, .ant-select-selection-item').filter({ hasText: placeholder }) }).first();
  await pickIn(page, sel, text, { search: '', ...opts });
}

/** Chọn giá trị trong Select gắn nhãn Form.Item `label`. */
export async function pick(page: Page, scope: Page | Locator, label: string | RegExp, text: string | RegExp, opts: { multiple?: boolean; search?: string } = {}) {
  await pickIn(page, field(scope, label), text, opts);
}

/** Ô chọn SKU (VariantSelect): gõ để tìm trên máy chủ rồi chọn. */
export async function pickVariant(page: Page, select: Locator, sku: string) {
  await pickIn(page, select, sku, { search: sku });
}

/** Ô ngày (DatePicker) gắn nhãn: gõ DD/MM/YYYY rồi Enter. */
export async function date(scope: Page | Locator, label: string | RegExp, value: string) {
  const el = field(scope, label);
  await el.click();
  await el.fill(value);
  await el.press('Enter');
}

/** Tìm trên thanh lọc của danh sách. */
export async function search(page: Page, text: string) {
  const box = page.getByPlaceholder(/^Tìm/).first();
  await box.fill(text);
  await box.press('Enter');
}

export function row(scope: Page | Locator, text: string | RegExp) {
  return scope.locator('.ant-table-row').filter({ hasText: text });
}

/** Nút chỉ có icon trong dòng bảng: nút sửa (bút chì) là nút không "danger" đầu tiên, nút xoá là nút danger. */
export function rowEditBtn(r: Locator) {
  return r.locator('button:not(.ant-btn-dangerous)').first();
}
export function rowDeleteBtn(r: Locator) {
  return r.locator('button.ant-btn-dangerous').first();
}

/** Thẻ (Card) có tiêu đề chứa `title`. */
export function card(page: Page, title: string | RegExp) {
  return page.locator('.ant-card').filter({ has: page.locator('.ant-card-head-title').filter({ hasText: title }) }).first();
}

/** Mở trang qua URL rồi chờ bảng / thẻ chính hiện. */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('.ant-card').first()).toBeVisible();
}

/** Nhấp vào link (mã chứng từ) trong dòng bảng chứa `text`. */
export async function openRow(page: Page, text: string | RegExp) {
  const r = row(page, text).first();
  await expect(r).toBeVisible();
  await r.locator('a').first().click();
}

/** Đọc số kiểu Việt Nam "1.250.000" thành 1250000. */
export function vnNumber(s: string | null | undefined) {
  return Number((s ?? '').replace(/[^\d,-]/g, '').replace(',', '.'));
}

/** Chọn giá trị cho Form.Item dạng Radio / Radio button hoặc Select (tự nhận biết). */
export async function choose(page: Page, scope: Page | Locator, label: string | RegExp, option: string) {
  const item = formItem(scope, label);
  const radios = item.locator('.ant-radio-wrapper, .ant-radio-button-wrapper');
  if (await radios.count()) await radios.filter({ hasText: option }).first().click();
  else await pick(page, scope, label, option);
}

/** Dòng hàng dạng thẻ (Card size small) trong form phiếu kho / chuyển kho / hàng lỗi. */
export function lineCard(d: Locator, i: number) {
  return d.locator('.ant-card-small').filter({ has: d.page().locator('.ant-form-item-label', { hasText: /^SKU$/ }) }).nth(i);
}

/** Ô giá trị của một mục Descriptions theo nhãn (bordered: ô td kế bên nhãn; thường: span kế bên). */
export function desc(scope: Page | Locator, label: string | RegExp) {
  return scope.locator('.ant-descriptions-item-label').filter({ hasText: label }).first()
    .locator('xpath=following-sibling::*[contains(@class,"ant-descriptions-item-content")][1]');
}
