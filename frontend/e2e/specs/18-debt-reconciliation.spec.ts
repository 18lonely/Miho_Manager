import ExcelJS from 'exceljs';
import { Api, expect, test } from '../fixtures';
import { codes } from '../data';
import { USER_PASSWORD } from '../env';
import { chooseFile, pngFile } from '../files';
import { btn, click, closeAllDialogs, dialog, expectToast, fill, open, pick, row } from '../ui';

/** Mục 14e kịch bản: biên bản đối chiếu công nợ — khớp sổ chi tiết, bản chụp giữ nguyên sau khi gửi, vòng trạng thái. */

test.describe.configure({ mode: 'serial' });

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = iso(new Date());
const from = `${today.slice(0, 8)}01`;

async function partnerId(api: Api, code: string, kind: 'customer' | 'supplier') {
  return (await api.get('/partners', { kind, q: code })).items.find((p: { code: string }) => p.code === code).id as number;
}

async function call(api: Api, method: 'POST' | 'PUT' | 'DELETE', path: string, data: unknown = {}) {
  const res = await api.raw(method, path, data);
  return { status: res.status(), body: await res.json() };
}

test('TC-DC-01: số liệu khớp sổ chi tiết hai phía, xuất Excel', async ({ api, run }) => {
  const c = codes(run);
  for (const [side, code, kind] of [['AR', c.kh2, 'customer'], ['AP', c.ncc1, 'supplier']] as const) {
    const partner = await partnerId(api, code, kind);
    const ledger = await api.get('/debts/ledger', { side, partner_id: partner, from, to: today, page_size: 500 });
    expect(ledger.items.length, `${side}: có phát sinh từ các spec trước`).toBeGreaterThan(0);
    const { status, body: d } = await call(api, 'POST', '/debt-reconciliations', { side, partner_id: partner, from_date: from, to_date: today });
    expect(status, JSON.stringify(d)).toBe(200);
    expect(d.code).toMatch(/^BBDC/);
    expect([d.opening_balance, d.increase_amount, d.decrease_amount, d.closing_balance].map(Number))
      .toEqual([ledger.opening, ledger.increase, ledger.decrease, ledger.closing].map(Number));
    expect(d.lines.map((l: { doc_code: string; balance: string }) => [l.doc_code, Number(l.balance)]))
      .toEqual(ledger.items.map((l: { doc_code: string; balance: string }) => [l.doc_code, Number(l.balance)]));
    expect(d.changed).toBe(false);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await (await api.raw('GET', `/debt-reconciliations/${d.id}/export`)).body()) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.getCell('A1').text).toContain(d.code);
    expect(Number(ws.lastRow!.getCell(6).value)).toBe(Number(d.closing_balance));
    expect((await call(api, 'DELETE', `/debt-reconciliations/${d.id}`)).status).toBe(200);
  }
});

test('TC-DC-02: gửi rồi thì số liệu giữ nguyên, báo khi sổ đổi; chênh lệch, xác nhận, mở lại', async ({ api, run }) => {
  const c = codes(run);
  const partner = await partnerId(api, c.kh2, 'customer');
  const dc = (path = '') => `/debt-reconciliations${path}`;
  const opening = (amount: number) => call(api, 'POST', '/debts/opening', { side: 'AR', partner_id: partner, amount, doc_date: today, description: `Đối chiếu E2E ${run}` });
  const made: number[] = [];

  // Dữ liệu sai
  const tomorrow = iso(new Date(Date.now() + 86_400_000));
  for (const bad of [{ side: 'XX' }, { to_date: tomorrow }, { from_date: today, to_date: from === today ? '2020-01-01' : from }]) {
    const r = await call(api, 'POST', dc(), { side: 'AR', partner_id: partner, from_date: from, to_date: today, ...bad });
    expect(r.status, JSON.stringify(bad)).toBe(400);
  }

  let d = (await call(api, 'POST', dc(), { side: 'AR', partner_id: partner, from_date: from, to_date: today, note: 'E2E' })).body;
  const id = d.id;
  const closing = Number(d.closing_balance);

  // Sổ đổi khi còn nháp: không gửi được số cũ; cập nhật xong mới gửi
  made.push((await opening(1000)).body.id);
  d = await api.get(dc(`/${id}`));
  expect([d.changed, Number(d.closing_balance), Number(d.current_closing)]).toEqual([true, closing, closing + 1000]);
  let r = await call(api, 'POST', dc(`/${id}/send`));
  expect([r.status, r.body.code]).toEqual([422, 'RECONCILIATION_OUTDATED']);
  r = await call(api, 'PUT', dc(`/${id}`), { from_date: from, to_date: today, version: d.version + 5 });
  expect(r.status, 'lệch phiên bản').toBe(409);
  d = (await call(api, 'PUT', dc(`/${id}`), { from_date: from, to_date: today, note: 'E2E', version: d.version })).body;
  expect([d.changed, Number(d.closing_balance)]).toEqual([false, closing + 1000]);
  d = (await call(api, 'POST', dc(`/${id}/send`))).body;
  expect(d.status).toBe('SENT');

  // Đã gửi: không sửa, không xoá; sổ đổi thì biên bản giữ nguyên và báo
  expect((await call(api, 'PUT', dc(`/${id}`), { from_date: from, to_date: today, version: d.version })).status).toBe(409);
  expect((await call(api, 'DELETE', dc(`/${id}`))).status).toBe(409);
  made.push((await opening(500)).body.id);
  d = await api.get(dc(`/${id}`));
  expect([d.changed, Number(d.closing_balance), Number(d.current_closing)]).toEqual([true, closing + 1000, closing + 1500]);

  // Chênh lệch → xác nhận → mở lại (bắt buộc lý do)
  expect((await call(api, 'POST', dc(`/${id}/dispute`), { partner_balance: String(closing + 1000) })).status, 'bằng nhau thì không phải chênh lệch').toBe(400);
  d = (await call(api, 'POST', dc(`/${id}/dispute`), { partner_balance: String(closing + 700), note: 'Thiếu phiếu thu' })).body;
  expect([d.status, Number(d.partner_balance), d.response_note]).toEqual(['DISPUTED', closing + 700, 'Thiếu phiếu thu']);
  d = (await call(api, 'POST', dc(`/${id}/confirm`), {})).body;
  expect([d.status, d.partner_balance]).toEqual(['CONFIRMED', null]);
  expect(d.confirmed_at).toBeTruthy();
  expect((await call(api, 'POST', dc(`/${id}/dispute`), { partner_balance: '1' })).status).toBe(409);
  expect((await call(api, 'POST', dc(`/${id}/reopen`), {})).status).toBe(400);
  d = (await call(api, 'POST', dc(`/${id}/reopen`), { reason: 'Lập lại' })).body;
  expect([d.status, d.confirmed_at]).toEqual(['DRAFT', null]);

  // Dọn: biên bản không đụng sổ công nợ
  expect((await call(api, 'DELETE', dc(`/${id}`))).status).toBe(200);
  for (const e of made) expect((await call(api, 'DELETE', `/debts/opening/${e}`)).status).toBe(200);
  const after = await api.get('/debts/ledger', { side: 'AR', partner_id: partner, from, to: today });
  expect(Number(after.closing)).toBe(closing);
});

test('TC-DC-03: người không có quyền công nợ không xem được', async ({ api, run }) => {
  const c = codes(run);
  const partner = await partnerId(api, c.kh2, 'customer');
  const d = (await call(api, 'POST', '/debt-reconciliations', { side: 'AR', partner_id: partner, from_date: from, to_date: today })).body;
  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  for (const path of ['', `/${d.id}`, `/${d.id}/export`]) expect((await kho.raw('GET', `/debt-reconciliations${path}`)).status(), path).toBe(403);
  expect((await kho.raw('GET', `/attachments?entity_type=DEBT_RECONCILIATION&entity_id=${d.id}`)).status()).toBe(403);
  await kho.dispose();
  await call(api, 'DELETE', `/debt-reconciliations/${d.id}`);
});

test('TC-DC-04: màn đối chiếu công nợ — lập, in, xuất Excel, gửi, báo chênh lệch, đính kèm bản ký, xác nhận', async ({ page, api, run }) => {
  test.setTimeout(120_000);
  const c = codes(run);
  await open(page, '/debts/reconciliations');
  await btn(page, 'Lập biên bản').first().click();
  let d = dialog(page, 'Lập biên bản đối chiếu công nợ');
  await d.locator('.ant-segmented-item').filter({ hasText: 'Công nợ phải trả' }).click();
  await pick(page, d, 'Nhà cung cấp', c.ncc1);
  await click(d, 'Tháng này');
  await fill(d, /^Ghi chú/, 'Đề nghị <b>phản hồi</b> sớm');
  await click(d, 'Lập biên bản');
  await expectToast(page, 'Đã lập biên bản BBDC');
  d = dialog(page, /^Biên bản BBDC/);
  const code = (await d.locator('.ant-modal-title').innerText()).match(/BBDC\d+/)![0];
  const item = (await api.get('/debt-reconciliations', { q: code })).items[0];
  const closing = Number(item.closing_balance);
  await expect(d).toContainText(closing.toLocaleString('vi-VN'));

  // In: nội dung, chiều nợ, ký tự HTML trong ghi chú được thoát
  const print = async (check: (html: string) => void) => {
    const [w] = await Promise.all([page.context().waitForEvent('page'), click(d, 'In')]);
    await w.waitForLoadState();
    check(await w.content());
    await w.close();
  };
  await print((html) => {
    for (const t of ['BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ', code, 'Bên A còn nợ Bên B', 'BẢN NHÁP', '&lt;b&gt;phản hồi&lt;/b&gt;']) expect(html).toContain(t);
  });
  const [file] = await Promise.all([page.waitForEvent('download'), click(d, 'Xuất Excel')]);
  expect(file.suggestedFilename()).toContain(code);

  await click(d, 'Đánh dấu đã gửi');
  const ok = page.locator('.ant-popconfirm:visible, .ant-modal-confirm:visible').last();
  await expect(ok).toContainText('Hệ thống không tự gửi');
  await ok.locator('.ant-btn-primary').click();
  await expectToast(page, 'Đã đánh dấu đã gửi');
  await print((html) => expect(html).not.toContain('BẢN NHÁP'));

  await click(d, 'Báo chênh lệch');
  const m = dialog(page, /chênh lệch/);
  await m.locator('.ant-input-number-input').fill(String(closing - 20000));
  await expect(m).toContainText('-20.000');
  await m.locator('.miho-crud-footer .ant-btn').last().click();
  await expectToast(page, 'Đã ghi nhận chênh lệch');
  await expect(d).toContainText('Đối tác báo chênh lệch -20.000');

  await chooseFile(page, d.locator('.miho-attachments-panel').getByRole('button', { name: /Tải file đính kèm/ }), pngFile('ban-ky.png'));
  await expect(d.locator('.miho-attachments-panel').getByText('ban-ky.png')).toBeVisible();

  await click(d, 'Đối tác xác nhận');
  await dialog(page, /xác nhận/).locator('.miho-crud-footer .ant-btn').last().click();
  await expectToast(page, 'Đã ghi nhận đối tác xác nhận');
  await expect(d.locator('.ant-modal-title')).toContainText('Đã xác nhận');
  await closeAllDialogs(page);
  await expect(row(page, code)).toContainText('Đã xác nhận');
});
