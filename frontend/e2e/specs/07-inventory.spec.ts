import { expect, test } from '../fixtures';
import { codes } from '../data';
import { remember } from '../env';
import { chooseFile, pngFile, xlsxFile } from '../files';
import { expectPrint, importExcel, lineCell, orderLine, pickProducts, reasonDialog } from '../flows';
import {
  btn, choose, click, closeAllDialogs, confirmModal, confirmPop, date, dialog, expectToast, fill, open, pick,
  pickFilter, pickIn, row, search, desc } from '../ui';
import type { Locator, Page } from '@playwright/test';

/** Mục 7 kịch bản: phiếu nhập / xuất khác, tồn kho & thẻ kho, chuyển kho, hàng lỗi, kiểm kê. */

test.describe.configure({ mode: 'serial' });

/** Hậu tố mỗi lần chạy cho serial (serial là duy nhất toàn hệ thống; chạy lại trên cùng run không trùng). */
const uid = Date.now().toString(36).slice(-4).toUpperCase();

/** Ngày ghi lùi: hôm qua, để mùng 1 vẫn là lùi ngày (sang kỳ trước, đang mở). */
const yesterday = () => {
  const d = new Date(Date.now() - 86_400_000);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

type Line = { sku: string; qty: number; price?: number; lotNo?: string; lot?: string | RegExp; serials?: string[]; pickSerial?: boolean };

/** Điền dòng hàng của SKU (phiếu kho / chuyển kho / hàng lỗi) trong bảng dòng, sau khi đã chọn SKU qua popup. */
async function fillRow(page: Page, d: Locator, l: Line) {
  const r = orderLine(d, l.sku);
  await r.getByPlaceholder('SL', { exact: true }).fill(String(l.qty));
  if (l.price !== undefined) await r.getByPlaceholder('Đơn giá', { exact: true }).fill(String(l.price));
  if (l.lotNo) {
    await r.getByPlaceholder('Số lô', { exact: true }).fill(l.lotNo);
    for (const [ph, v] of [['NSX', '01/01/2026'], ['HSD', '31/12/2027']]) {
      const el = r.getByPlaceholder(ph, { exact: true });
      await el.click();
      await el.fill(v);
      await el.press('Enter');
    }
  }
  // Ô lô tự chọn sẵn khi SKU chỉ có một lô, nên tìm theo cột thay vì theo chữ gợi ý
  if (l.lot) await pickIn(page, (await lineCell(d, l.sku, 'Lô / Serial')).locator('.ant-select').first(), l.lot, { search: '' });
  // Ô serial là Select nhiều giá trị duy nhất trong dòng (nhập: gõ + Enter; xuất: chọn serial đang tồn)
  if (l.serials) {
    const s = r.locator('.ant-select-multiple input').first();
    for (const v of l.serials) {
      await s.fill(v);
      await s.press('Enter');
    }
  }
  if (l.pickSerial) await pickIn(page, r.locator('.ant-select-multiple'), /./, { search: '', multiple: true });
}

/** Chọn các SKU qua popup "Chọn sản phẩm" rồi điền từng dòng. */
async function addLines(page: Page, d: Locator, lines: Line[]) {
  await pickProducts(page, d, lines.map((l) => ({ sku: l.sku, qty: l.qty })));
  for (const l of lines) await fillRow(page, d, l);
}

async function newStockDoc(page: Page, kind: 'receipt' | 'issue', run: string, reason: string, lines: Line[], docDate?: string) {
  const c = codes(run);
  await click(page, kind === 'receipt' ? 'Nhập khác' : 'Xuất khác');
  const d = dialog(page, kind === 'receipt' ? /Thêm phiếu nhập|Phiếu nhập kho / : /Thêm phiếu xuất|Phiếu xuất kho /);
  await pick(page, d, 'Kho', c.whA);
  await pick(page, d, 'Lý do', reason);
  if (docDate) await date(d, 'Ngày chứng từ', docDate);
  await fill(d, 'Ghi chú', `E2E ${run}`);
  await addLines(page, d, lines);
  return d;
}

/** Popup phiếu kho tự đóng sau mỗi lần lưu: mở lại phiếu mới nhất (dòng đầu danh sách). */
async function reopenNewest(page: Page) {
  await page.locator('.ant-table-row').first().locator('a').first().click();
  const d = dialog(page, /Phiếu (nhập|xuất) kho /);
  await expect(d).toBeVisible();
  return d;
}

test('TC-SD-01..07: phiếu nhập khác — thiếu serial, nháp, ghi sổ, in, huỷ bằng phiếu đảo, xoá nháp', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/receipts');
  const d = await newStockDoc(page, 'receipt', run, 'Nhập khác', [
    { sku: c.sku1x, qty: 10, price: 90_000 },
    { sku: c.sku2, qty: 5, price: 50_000, lotNo: `${c.lot}B` },
    { sku: c.sku3, qty: 1, price: 1_000_000 },
  ]);
  await click(d, 'Lưu nháp');
  await expect(d.getByText('Nhập serial')).toBeVisible();
  await fillRow(page, d, { sku: c.sku3, qty: 1, serials: [`S${run}${uid}3`] });
  await expect(d.getByText(/Tổng giá trị nhập: 2\.150\.000/)).toBeVisible();
  await click(d, 'Lưu nháp');
  await expectToast(page, 'Đã lưu nháp phiếu nhập');
  let r = await reopenNewest(page);
  await expect(r.locator('.ant-modal-title')).toContainText('Phiếu nhập kho');
  await click(r, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, 'Đã ghi sổ phiếu nhập');
  r = await reopenNewest(page);
  await expectPrint(page, btn(r, 'In'), c.sku1x);
  await closeAllDialogs(page);

  // Phiếu nhỏ để huỷ bằng phiếu đảo
  const d2 = await newStockDoc(page, 'receipt', run, 'Nhập khác', [{ sku: c.sku1x, qty: 1, price: 90_000 }]);
  await click(d2, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, 'Đã ghi sổ phiếu nhập');
  r = await reopenNewest(page);
  await click(r, 'Huỷ phiếu');
  await confirmPop(page, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu bằng phiếu đảo');
  await closeAllDialogs(page);

  const d3 = await newStockDoc(page, 'receipt', run, 'Nhập khác', [{ sku: c.sku1x, qty: 1, price: 90_000 }]);
  await click(d3, 'Lưu nháp');
  await expectToast(page, 'Đã lưu nháp phiếu nhập');
  r = await reopenNewest(page);
  await click(r, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá phiếu nháp');
  await closeAllDialogs(page);

  for (const st of ['Đã ghi sổ', 'Đã huỷ', 'Nháp']) await pickFilter(page, new RegExp(['Trạng thái', 'Đã ghi sổ', 'Đã huỷ', 'Nháp'].join('|')), st);
});

test('TC-SD-08: ghi lùi ngày — chặn khi SKU có chi phí mua sau ngày đó; xem trước tính lại giá vốn', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/receipts');
  // SP2 đã có chi phí mua hàng ghi sổ hôm nay (spec 06): không cho ghi lùi ngày trước đó
  let d = await newStockDoc(page, 'receipt', run, 'Nhập khác', [{ sku: c.sku2, qty: 2, price: 40_000, lotNo: `${c.lot}C` }], yesterday());
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expect(page.locator('.ant-message-notice-error').filter({ hasText: /chưa tính lại được giá vốn/ })).toBeVisible();
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá phiếu nháp');
  await closeAllDialogs(page);

  // SP1-Xanh có phát sinh sau ngày chứng từ, không có chi phí mua: hỏi xem trước rồi ghi sổ
  d = await newStockDoc(page, 'receipt', run, 'Nhập khác', [{ sku: c.sku1x, qty: 1, price: 80_000 }], yesterday());
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  const box = page.locator('.ant-modal-confirm:visible');
  await expect(box).toContainText('Ghi lùi ngày: tính lại giá vốn');
  await confirmModal(page, 'Ghi sổ');
  await expectToast(page, 'Đã ghi sổ phiếu nhập');
  await closeAllDialogs(page);
});

test('TC-SD-09..12: phiếu xuất khác, vượt tồn, import tồn kho', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/issues');
  let d = await newStockDoc(page, 'issue', run, 'Hàng mẫu', [{ sku: c.sku1x, qty: 99_999 }]);
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expect(page.locator('.ant-message-notice-error').filter({ hasText: /chỉ còn .* khả dụng/ }).first()).toBeVisible();
  // Phiếu đã được lưu nháp trước khi ghi sổ lỗi: xoá để không chặn đóng kỳ
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá phiếu nháp');
  await closeAllDialogs(page);

  d = await newStockDoc(page, 'issue', run, 'Hàng mẫu', [
    { sku: c.sku1x, qty: 3 },
    { sku: c.sku2, qty: 1, lot: c.lot },
    { sku: c.sku3, qty: 1, pickSerial: true },
  ]);
  await click(d, 'Lưu & ghi sổ');
  await confirmPop(page, 'Ghi sổ');
  await expectToast(page, 'Đã ghi sổ phiếu xuất');
  await closeAllDialogs(page);

  await open(page, '/inventory/receipts');
  const headers = ['SKU *', 'Số lượng *', 'Đơn giá nhập'];
  await importExcel(page, btn(page, 'Import tồn kho'), {
    before: async (im) => {
      await pickIn(page, im.locator('.ant-select').filter({ hasText: 'Kho' }).first(), c.whB, { search: c.whB });
      await pickIn(page, im.locator('.ant-select').filter({ hasText: 'Lý do' }).first(), 'Nhập khác', { search: '' });
    },
    bad: await xlsxFile('ton-loi.xlsx', headers, [[c.sku1x, 5, 90000], ['KHONG-CO-SKU', 1, 1]]),
    good: await xlsxFile('ton.xlsx', headers, [[c.sku1x, 5, 90000]]),
    confirm: 'Ghi sổ',
    toast: /Đã ghi sổ phiếu nhập/,
  });
});

test('TC-STK-01..03: tồn kho, bộ lọc, thẻ kho', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/stock');
  await pickIn(page, page.locator('.ant-select').filter({ hasText: 'Kho' }).first(), c.whA, { search: c.whA });
  await search(page, c.sku1x);
  await expect(row(page, c.sku1x).first()).toBeVisible();
  await pickFilter(page, 'Tình trạng', 'Tốt');
  await pickFilter(page, 'Cảnh báo', 'Dưới tồn tối thiểu');
  await pickFilter(page, 'Dưới tồn tối thiểu', 'Cận date');
  await pickFilter(page, 'Cận date', 'Hết hạn');
  await page.locator('.ant-space').filter({ hasText: 'Hiện dòng tồn 0' }).last().getByRole('switch').click();
  await page.locator('.ant-select').filter({ hasText: 'Hết hạn' }).hover();
  await page.locator('.ant-select').filter({ hasText: 'Hết hạn' }).locator('.ant-select-clear').click();

  await search(page, c.sku1x);
  await row(page, c.sku1x).first().locator('a').first().click();
  const card = dialog(page, /Thẻ kho:/);
  await expect(card.locator('.ant-table-row').first()).toBeVisible();
  await expect(btn(card, 'Trước')).toBeDisabled();
  await closeAllDialogs(page);
});

test('TC-TR-01..06: chuyển kho — nháp, xuất chuyển, nhận thiếu, huỷ khi đang chuyển', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/transfers');
  const create = async (l: Line[]) => {
    await click(page, 'Tạo phiếu chuyển');
    const d = dialog(page, /Tạo phiếu chuyển kho|Phiếu chuyển kho /);
    await pick(page, d, 'Kho nguồn', c.whA);
    await pick(page, d, 'Kho đích', c.whB);
    await addLines(page, d, l);
    return d;
  };
  let d = await create([{ sku: c.sku1x, qty: 1 }]);
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);

  d = await create([{ sku: c.sku1x, qty: 4 }, { sku: c.sku2, qty: 2, lot: c.lot }]);
  await click(d, 'Lưu & xuất chuyển');
  await confirmPop(page, 'Xuất chuyển');
  await expectToast(page, /Đã xuất chuyển/);
  const recv = d.locator('.ant-table-row').filter({ hasText: c.sku1x }).locator('.ant-input-number-input');
  await recv.fill('3');
  await d.locator('.ant-table-row').filter({ hasText: c.sku2 }).locator('.ant-input-number-input').fill('2');
  await click(d, 'Nhận hàng');
  await expect(page.locator('.ant-popconfirm:visible')).toContainText('1381');
  await confirmPop(page, 'Nhận hàng');
  await expectToast(page, 'Đã nhận hàng');
  await expect(desc(d, 'Phiếu nhận chuyển').locator('a').first()).toBeVisible();
  await closeAllDialogs(page);

  d = await create([{ sku: c.sku1x, qty: 1 }]);
  await click(d, 'Lưu & xuất chuyển');
  await confirmPop(page, 'Xuất chuyển');
  await expectToast(page, /Đã xuất chuyển/);
  await click(d, 'Huỷ phiếu');
  await expect(page.locator('.ant-popconfirm:visible')).toContainText('về lại kho nguồn');
  await confirmPop(page, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu chuyển');
  await closeAllDialogs(page);

  d = await create([{ sku: c.sku1x, qty: 1 }]);
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Huỷ phiếu');
  await confirmPop(page, 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu chuyển');
  await closeAllDialogs(page);
});

test('TC-DM-01..07: hàng lỗi — ghi nhận lỗi, sửa xong, huỷ hàng có duyệt', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/damages');
  const create = async (disp: string, qty: number, reason?: string) => {
    await click(page, 'Tạo phiếu');
    const d = dialog(page, /Tạo phiếu hàng lỗi \/ hỏng|Phiếu hàng lỗi /);
    await pick(page, d, 'Kho', c.whA);
    await choose(page, d, 'Cách xử lý', disp);
    await addLines(page, d, [{ sku: c.sku1x, qty }]);
    if (reason) await pickReason(d, reason);
    return d;
  };
  const pickReason = async (d: Locator, reason: string) =>
    pickIn(page, (await lineCell(d, c.sku1x, 'Lý do')).locator('.ant-select'), reason, { search: '' });
  let d = await create('Ghi nhận lỗi', 2);
  await click(d, 'Lưu nháp');
  await expect(d.getByText('Chọn lý do')).toBeVisible();
  await pickReason(d, 'Vỡ / hỏng');
  await chooseFile(page, btn(await lineCell(d, c.sku1x, 'Ảnh / minh chứng'), 'Ảnh'), pngFile('loi.png'));
  await click(d, 'Lưu & xử lý');
  await confirmPop(page, 'Xử lý');
  await expectToast(page, /Đã xử lý/);
  await closeAllDialogs(page);

  d = await create('Sửa xong', 1);
  await click(d, 'Lưu & xử lý');
  await confirmPop(page, 'Xử lý');
  await expectToast(page, /Đã xử lý/);
  await closeAllDialogs(page);

  d = await create('Huỷ hàng', 1);
  await expect(btn(d, 'Lưu & xử lý')).toHaveCount(0);
  await click(d, 'Lưu & gửi duyệt');
  await expectToast(page, /Đã gửi duyệt/);
  await click(d, 'Trả về');
  await reasonDialog(page, 'Trả phiếu về nháp', 'Trả về');
  await expectToast(page, 'Đã trả về nháp');
  await click(d, 'Lưu & gửi duyệt');
  await expectToast(page, /Đã gửi duyệt/);
  await click(d, 'Duyệt');
  await confirmPop(page, 'Duyệt');
  await expectToast(page, 'Đã duyệt');
  await click(d, 'Xuất huỷ');
  await confirmPop(page, 'Xuất huỷ');
  await expectToast(page, 'Đã xử lý');
  await expect(desc(d, 'Phiếu kho').locator('a').first()).toBeVisible();
  await closeAllDialogs(page);

  d = await create('Ghi nhận lỗi', 1, 'Khác');
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Huỷ phiếu');
  await reasonDialog(page, 'Huỷ phiếu hàng lỗi', 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu');
  await closeAllDialogs(page);

  d = await create('Ghi nhận lỗi', 1, 'Khác');
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);
});

test('TC-CNT-01..10: kiểm kê — bắt đầu, đếm, gửi duyệt, đếm lại, duyệt chênh lệch', async ({ page, run }) => {
  const c = codes(run);
  await open(page, '/inventory/counts');
  const create = async () => {
    await click(page, 'Tạo phiếu kiểm kê');
    const d = dialog(page, /Tạo phiếu kiểm kê|Phiếu kiểm kê /);
    await pick(page, d, 'Kho', c.whA);
    await choose(page, d, 'Phạm vi', 'Danh mục');
    await pick(page, d, 'Danh mục (gồm danh mục con)', c.cat, { multiple: true });
    await fill(d, 'Ghi chú', `Kiểm kê E2E ${run}`);
    return d;
  };
  let d = await create();
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Xoá nháp');
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá nháp');
  await closeAllDialogs(page);

  d = await create();
  await click(d, 'Lưu & bắt đầu kiểm');
  await confirmPop(page, 'Bắt đầu');
  await expectToast(page, /Đã chụp sổ, \d+ dòng cần đếm/);
  const rows = d.locator('.ant-table-row');
  await expect(rows.first()).toBeVisible();
  await expect(btn(d, 'Lưu số đếm')).toBeDisabled();

  // Đếm khớp sổ mọi dòng, trừ SP1-Đỏ thiếu 1 và SP1-Xanh thừa 2
  const n = await rows.count();
  // Tìm cột theo tiêu đề (thứ tự cột có thể đổi, vd thêm cột Vị trí)
  const heads = (await d.locator('.ant-table-thead th').allInnerTexts()).map((h) => h.trim());
  const [sysCol, afterCol] = [heads.indexOf('Sổ lúc chụp'), heads.indexOf('Nhập/xuất sau chụp')];
  expect(sysCol, heads.join(' | ')).toBeGreaterThanOrEqual(0);
  expect(afterCol, heads.join(' | ')).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < n; i++) {
    const r = rows.nth(i);
    const sys = Number((await r.locator('td').nth(sysCol).innerText()).replace(/\./g, '')) || 0;
    const after = Number((await r.locator('td').nth(afterCol).innerText()).replace(/\./g, '').replace('−', '-')) || 0;
    const text = await r.innerText();
    let v = sys + after;
    if (text.includes(c.sku1d) && text.includes('Tốt')) v -= 1;
    if (text.includes(c.sku1x) && text.includes('Tốt')) v += 2;
    await r.locator('.ant-input-number-input').fill(String(Math.max(v, 0)));
  }
  await click(d, 'Lưu số đếm');
  await expectToast(page, 'Đã lưu số đếm');
  await d.getByRole('switch').click();
  await expect(rows).not.toHaveCount(n);
  await d.getByRole('switch').click();

  await click(d, 'Lưu & gửi duyệt');
  await confirmPop(page, 'Gửi duyệt');
  await expectToast(page, 'Đã gửi duyệt');
  await click(d, 'Đếm lại');
  await reasonDialog(page, 'Yêu cầu đếm lại', 'Trả về đếm lại');
  await expectToast(page, 'Đã trả về đếm lại');
  await click(d, 'Lưu & gửi duyệt');
  await confirmPop(page, 'Gửi duyệt');
  await expectToast(page, 'Đã gửi duyệt');
  await click(d, 'Duyệt');
  await confirmPop(page, 'Duyệt');
  await expectToast(page, 'Đã duyệt, đã sinh phiếu điều chỉnh');
  const desc = d.locator('.ant-descriptions');
  await expect(desc.filter({ hasText: 'Phiếu xuất thiếu' }).locator('a').first()).toBeVisible();
  await expect(desc.filter({ hasText: 'Phiếu nhập thừa' }).locator('a').first()).toBeVisible();
  remember('countDone', 1);
  await closeAllDialogs(page);

  d = await create();
  await click(d, 'Lưu nháp');
  await expectToast(page, /Đã lưu/);
  await click(d, 'Huỷ phiếu');
  await reasonDialog(page, 'Huỷ phiếu kiểm kê', 'Huỷ phiếu');
  await expectToast(page, 'Đã huỷ phiếu');
  await closeAllDialogs(page);
});
