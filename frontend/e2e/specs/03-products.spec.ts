import { expect, test } from '../fixtures';
import { codes } from '../data';
import { chooseFile, pngFile, xlsxFile } from '../files';
import { importExcel } from '../flows';
import {
  btn, click, confirmPop, dialog, expectDialogClosed, expectToast, fill, open, pick, pickIn, row, rowDeleteBtn, search,
} from '../ui';
import type { Locator, Page } from '@playwright/test';

/** Mục 2.2 (Danh mục SP) và mục 3 kịch bản: sản phẩm, biến thể, ảnh, kho của SKU, import. */

test.describe.configure({ mode: 'serial' });

const section = (d: Locator, title: string) => d.locator('section').filter({ has: d.page().locator('.miho-form-section-head', { hasText: title }) });

test('TC-PCAT-01: danh mục sản phẩm dạng cây', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/products/categories');
  for (const [code, name, parent] of [[c.cat, `Danh mục E2E ${run}`, ''], [c.catChild, `Danh mục con E2E ${run}`, c.cat]]) {
    await click(page.locator('.ant-card-extra'), 'Thêm');
    const d = dialog(page, /^Thêm danh mục/);
    await fill(d, 'Mã', code);
    await fill(d, 'Tên', name);
    if (parent) await pick(page, d, 'Danh mục cha', parent);
    await click(d, 'Lưu');
    await expectToast(page, 'Đã lưu');
  }
  await search(page, c.cat);
  await expect(row(page, `Danh mục E2E ${run}`).first()).toBeVisible();
});

async function basicInfo(page: Page, d: Locator, run: string, name: string, tracking: string) {
  const c = codes(run);
  const s = section(d, 'Thông tin cơ bản');
  await fill(s, 'Tên sản phẩm', name);
  await pick(page, s, 'Danh mục', c.catChild);
  await pick(page, s, 'Thương hiệu', c.brand);
  await pick(page, s, 'ĐVT cơ sở (lưu tồn)', c.unitC);
  await fill(s, 'Mô tả', 'Sản phẩm kiểm thử E2E');
  const t = section(d, 'Theo dõi tồn kho & thuế suất');
  await pick(page, t, 'Kiểu theo dõi', tracking);
  await pick(page, t, 'Thuế suất bán', 'VAT 0%');
  await pick(page, t, 'Thuế suất mua', 'VAT 0%');
}

test('TC-PRD-01..06: thêm sản phẩm có biến thể, ĐVT quy đổi, ảnh', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/products/list');
  await click(page, 'Thêm sản phẩm');
  const d = dialog(page, 'Thêm sản phẩm');
  await fill(section(d, 'Thông tin cơ bản'), 'Mã sản phẩm', c.sp1);
  await basicInfo(page, d, run, `E2E SP1 ${run}`, 'Không theo dõi');

  // ĐVT quy đổi: thêm 2 dòng, xoá 1
  const units = section(d, 'Đơn vị quy đổi');
  await click(units, 'Thêm ĐVT quy đổi');
  await click(units, 'Thêm ĐVT quy đổi');
  await expect(units.locator('.miho-form-list-row')).toHaveCount(2);
  await units.getByRole('button', { name: 'Xoá dòng' }).last().click();
  const u = units.locator('.miho-form-list-row').first();
  await pickIn(page, u.locator('.ant-select').first(), c.unitH);
  await u.getByPlaceholder('= ? ĐVT cơ sở').fill('10');
  await u.getByText('Mặc định mua').click();

  // Thuộc tính → biến thể tự sinh
  const attrs = section(d, 'Thuộc tính biến thể');
  await click(attrs, 'Thêm thuộc tính');
  const a = attrs.locator('.miho-form-list-row').first();
  await a.getByPlaceholder('Vd: Màu').fill('Màu');
  const tags = a.locator('.ant-select-selection-search-input');
  for (const v of ['Đỏ', 'Xanh']) {
    await tags.fill(v);
    await tags.press('Enter');
  }
  const variants = section(d, 'Biến thể (SKU)').locator('.ant-table-row');
  await expect(variants).toHaveCount(2);
  const vals: [string, string][] = [['Đỏ', c.sku1d], ['Xanh', c.sku1x]];
  for (const [color, sku] of vals) {
    const r = variants.filter({ hasText: color });
    await r.getByPlaceholder('Tự sinh').fill(sku);
    await r.locator('.ant-input-number-input').fill('150000');
  }
  // Tắt rồi bật lại "Đang bán" của một biến thể
  const sw = variants.filter({ hasText: 'Xanh' }).getByRole('switch');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();

  // Ảnh: tải 2, xoá 1
  const imgs = section(d, 'Hình ảnh sản phẩm');
  await chooseFile(page, btn(imgs, 'Thêm ảnh'), pngFile('sp1-a.png'));
  await expect(imgs.locator('img')).toHaveCount(1);
  await chooseFile(page, btn(imgs, 'Thêm ảnh'), pngFile('sp1-b.png'));
  await expect(imgs.locator('img')).toHaveCount(2);
  await imgs.locator('button.ant-btn-dangerous').last().click();
  await expect(imgs.locator('img')).toHaveCount(1);
  await expect(imgs.getByLabel('Ảnh chính')).toBeChecked();

  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu sản phẩm');
  await expectDialogClosed(page, 'Thêm sản phẩm');
});

test('TC-PRD-07: vị trí và tồn tối thiểu theo kho của SKU', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/products/list');
  await search(page, c.sp1);
  await row(page, c.sp1).locator('a').first().click();
  const d = dialog(page, 'Sản phẩm');
  const r = section(d, 'Biến thể (SKU)').locator('.ant-table-row').filter({ hasText: 'Đỏ' });
  await r.locator('button').last().click();
  const k = dialog(page, `Kho của SKU ${c.sku1d}`);
  const wh = k.locator('.ant-table-row').filter({ hasText: c.whA });
  await pickIn(page, wh.locator('.ant-select'), 'A-01');
  await wh.locator('.ant-input-number-input').fill('5');
  await click(k, 'Lưu');
  await expectToast(page, 'Đã lưu');
  await d.locator('.ant-modal-close').click();
});

test('TC-PRD-07b: mở ô chọn ngay khi popup vừa hiện, danh sách vẫn rộng bằng ô', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/products/list');
  await search(page, c.sp1);
  await row(page, c.sp1).locator('a').first().click();
  const d = dialog(page, 'Sản phẩm');
  const r = section(d, 'Biến thể (SKU)').locator('.ant-table-row').filter({ hasText: 'Đỏ' });
  // Bấm trong lúc popup còn đang chạy hiệu ứng mở (80ms sau khi ô xuất hiện): locator.click() sẽ chờ popup đứng yên nên không dùng được
  await page.evaluate(() => {
    const o = new MutationObserver(() => {
      const m = [...document.querySelectorAll('.ant-modal')].find((x) => x.textContent?.includes('Kho của SKU'));
      const s = m?.querySelector('.ant-table-row .ant-select-selector');
      if (!s) return;
      o.disconnect();
      setTimeout(() => s.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 80);
    });
    o.observe(document.body, { childList: true, subtree: true });
  });
  await r.locator('button').last().click();
  const k = dialog(page, `Kho của SKU ${c.sku1d}`);
  const list = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
  await expect(list).toBeVisible();
  const box = await k.locator('.ant-table-row .ant-select').first().boundingBox();
  await expect.poll(async () => Math.round((await list.boundingBox())?.width ?? 0)).toBe(Math.round(box!.width));
  await page.keyboard.press('Escape');
});

test('TC-PRD-08..09: sản phẩm theo lô và theo serial', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/products/list');
  for (const [code, sku, name, tracking] of [
    [c.sp2, c.sku2, `E2E SP2 lô ${run}`, 'Lô + hạn dùng'],
    [c.sp3, c.sku3, `E2E SP3 serial ${run}`, 'Serial / IMEI'],
  ]) {
    await click(page, 'Thêm sản phẩm');
    const d = dialog(page, 'Thêm sản phẩm');
    await fill(section(d, 'Thông tin cơ bản'), 'Mã sản phẩm', code);
    await basicInfo(page, d, run, name, tracking);
    if (tracking.startsWith('Lô')) await fill(section(d, 'Theo dõi tồn kho & thuế suất'), 'Cảnh báo trước hạn dùng (ngày)', 30);
    const v = section(d, 'Biến thể (SKU)').locator('.ant-table-row').first();
    await v.getByPlaceholder('Tự sinh').fill(sku);
    await v.locator('.ant-input-number-input').fill(tracking.startsWith('Lô') ? '80000' : '1500000');
    await click(d, 'Lưu');
    await expectToast(page, 'Đã lưu sản phẩm');
    await expectDialogClosed(page, 'Thêm sản phẩm');
  }
});

test('TC-PRD-10..12: lọc, sửa, xoá sản phẩm', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/products/list');
  await search(page, run);
  await expect(row(page, c.sp1)).toBeVisible();
  await page.locator('.ant-select').filter({ hasText: /ảnh/i }).first().click().catch(() => undefined);
  await page.keyboard.press('Escape');

  await row(page, c.sp2).locator('a').first().click();
  const d = dialog(page, 'Sản phẩm');
  await fill(section(d, 'Thông tin cơ bản'), 'Tên sản phẩm', `E2E SP2 lô ${run} (sửa)`);
  await click(d, 'Lưu');
  await expectToast(page, 'Đã lưu sản phẩm');
  // Sửa xong popup vẫn mở để lưu tiếp; đóng lại
  await d.locator('.ant-modal-close').click();
  await expectDialogClosed(page, 'Sản phẩm');
  await expect(row(page, '(sửa)')).toBeVisible();

  // SP tạm để xoá
  await click(page, 'Thêm sản phẩm');
  const t = dialog(page, 'Thêm sản phẩm');
  await fill(section(t, 'Thông tin cơ bản'), 'Mã sản phẩm', `TMP${run}`);
  await basicInfo(page, t, run, `Tạm ${run}`, 'Không theo dõi');
  await click(t, 'Lưu');
  await expectToast(page, 'Đã lưu sản phẩm');
  await search(page, `TMP${run}`);
  await rowDeleteBtn(row(page, `TMP${run}`)).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá sản phẩm');
  await expect(row(page, `TMP${run}`)).toHaveCount(0);
});

test('TC-PRD-01 (lỗi): thiếu tên và ĐVT không lưu được, đóng khi đang sửa hỏi xác nhận', async ({ page }) => {
  await open(page, '/products/list');
  await click(page, 'Thêm sản phẩm');
  const d = dialog(page, 'Thêm sản phẩm');
  await click(d, 'Lưu');
  await expect(d.getByText('Nhập tên sản phẩm')).toBeVisible();
  await expect(d.getByText('Chọn ĐVT')).toBeVisible();
  await fill(section(d, 'Thông tin cơ bản'), 'Mô tả', 'đang nhập dở');
  await d.locator('.ant-modal-close').click();
  const box = page.locator('.ant-modal-confirm:visible');
  await expect(box).toContainText('Đóng mà không lưu?');
  await click(box, 'Đóng luôn');
  await expectDialogClosed(page, 'Thêm sản phẩm');
});

test('TC-IMP-01..03: import sản phẩm từ Excel', async ({ page, run }) => {
  const c = codes(run);
  const headers = ['Mã SP', 'Tên SP *', 'Danh mục', 'ĐVT cơ sở *', 'SKU', 'Giá niêm yết'];
  const good = [
    [`IMA${run}`, `Import A ${run}`, c.cat, c.unitC, `IMA${run}-1`, 10000],
    [`IMB${run}`, `Import B ${run}`, c.cat, c.unitC, `IMB${run}-1`, 20000],
    [`IMC${run}`, `Import C ${run}`, c.cat, c.unitC, `IMC${run}-1`, 30000],
  ];
  await open(page, '/products/list');
  await importExcel(page, btn(page, 'Import Excel'), {
    bad: await xlsxFile('sp-loi.xlsx', headers, [...good, [`IMD${run}`, null, c.cat, c.unitC, `IMD${run}-1`, 1]]),
    good: await xlsxFile('sp.xlsx', headers, good),
    toast: /Đã thêm 3/,
  });
  await search(page, `IMB${run}`);
  await expect(row(page, `Import B ${run}`).first()).toBeVisible();
});
