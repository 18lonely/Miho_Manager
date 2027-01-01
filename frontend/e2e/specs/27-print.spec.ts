import { Api, expect, test } from '../fixtures';
import { USER_PASSWORD } from '../env';
import { btn, confirmPop, dialog, expectToast, open } from '../ui';
import { DOC_SPECS, renderDocument, type Layout, type PrintData } from '../../src/print/core';

/** Mẫu in xếp theo khối: dựng trang in, API mẫu, in chứng từ bằng mẫu mặc định / mẫu gốc. */

test.describe.configure({ mode: 'serial' });

const tag = Date.now().toString(36).slice(-5).toUpperCase();
const spec = (type: string) => DOC_SPECS.find((s) => s.type === type)!;
const company = { name: 'Công ty <Thử> & Con', tax_code: '0312345678', address: '1 Lê Lợi', phone: '0281234567', email: 'a@b.vn', logo_url: '/logo.png' };
const call = async (api: Api, method: 'POST' | 'PUT' | 'DELETE', path: string, data: unknown = {}) => {
  const res = await api.raw(method, `/print-templates${path}`, data);
  return { status: res.status(), body: await res.json() };
};

test('TC-PRT-01: mẫu gốc của mọi loại phiếu — API nhận, mọi biến / cột đều có dữ liệu mẫu, dựng được trang', async ({ api }) => {
  for (const s of DOC_SPECS) {
    const known = new Set(s.vars.map(([k]) => k));
    const used = [...JSON.stringify(s.layout).matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]);
    for (const k of used) expect(known.has(k), `${s.type}: biến {${k}} có trong danh sách`).toBe(true);
    for (const k of [...known, ...s.totals.map(([t]) => t)]) expect(s.sample.vars[k], `${s.type}: dữ liệu mẫu ${k}`).toBeDefined();
    for (const [k] of s.columns) expect(s.sample.lines[0][k], `${s.type}: cột ${k}`).toBeDefined();
    const html = renderDocument(s.layout, s.paper, s.sample, company, false);
    expect(html, s.type).not.toMatch(/\{[a-z_]+\}|undefined|null|NaN/);
    expect(html).toContain('Công ty &lt;Thử&gt; &amp; Con');
    expect(html).not.toContain('<script');

    const r = await call(api, 'POST', '', { doc_type: s.type, name: `E2E ${tag}`, paper_size: s.paper, layout: s.layout });
    expect(r.status, `${s.type} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
    expect(r.body.layout, `${s.type}: lưu rồi đọc lại không đổi`).toEqual(JSON.parse(JSON.stringify(s.layout)));
    expect((await call(api, 'DELETE', `/${r.body.id}`)).status).toBe(200);
  }
});

test('TC-PRT-02: dựng trang — thoát ký tự HTML, in đậm, ẩn khi trống, ẩn khối / cột, bỏ dòng tiền không có quyền xem', async ({ page }) => {
  const base = spec('SALES_ORDER');
  const data: PrintData = {
    title: 'X', vars: { ...base.sample.vars, khach_hang: '<img src=x onerror=alert(1)> **A** {ghi_chu}', mst_khach: '', ghi_chu: '', tong_tien: '' },
    lines: [{ ...base.sample.lines[0], ten_hang: '<b>Áo</b>', chi_tiet: 'Lô 1\nGhi chú' }],
  };
  const layout: Layout = JSON.parse(JSON.stringify(base.layout));
  for (const b of layout.blocks) {
    if (b.type === 'lines') b.columns = b.columns.map((c) => ({ ...c, visible: ['ten_hang', 'so_luong'].includes(c.key), label: c.key === 'so_luong' ? 'Số lượng mua' : c.label })).reverse();
    if (b.type === 'sign') b.visible = false;
  }
  await page.setContent(renderDocument(layout, 'A4', data, company, false));
  // Dữ liệu không thành thẻ HTML, `**` và `{}` trong dữ liệu giữ nguyên chữ
  await expect(page.locator('.fields')).toContainText('<img src=x onerror=alert(1)> **A** {ghi_chu}');
  await expect(page.locator('.fields b').first()).toBeVisible();
  await expect(page.locator('.lines tbody')).toContainText('<b>Áo</b>');
  expect(await page.locator('.lines th').allInnerTexts()).toEqual(['Số lượng mua', 'Tên hàng']);
  await expect(page.locator('.lines .s')).toContainText('Ghi chú');
  await expect(page.locator('body')).not.toContainText('MST');
  await expect(page.locator('body')).not.toContainText('Ghi chú:');
  await expect(page.locator('.totals')).not.toContainText('Tổng thanh toán');
  await expect(page.locator('.sign')).toHaveCount(0);
  await expect(page.locator('.company img')).toHaveAttribute('src', '/logo.png');
  await page.goto('/');
});

test('TC-PRT-03: bảng dài sang trang lặp tiêu đề cột; bill K80 đúng bề ngang và dài theo số dòng', async ({ page, browser }) => {
  const s = spec('SALES_ORDER');
  const many = { ...s.sample, lines: Array.from({ length: 120 }, (_, i) => ({ ...s.sample.lines[0], stt: String(i + 1) })) };
  const p = await (await browser.newContext()).newPage();
  const pages = async (html: string) => {
    await p.setContent(html);
    const pdf = (await p.pdf({ preferCSSPageSize: true })).toString('latin1');
    return { count: pdf.match(/\/Type\s*\/Page\b/g)!.length, box: pdf.match(/\/MediaBox\s*\[([^\]]+)\]/)![1].trim().split(/\s+/).map(Number) };
  };
  const long = await pages(renderDocument(s.layout, 'A4', many, company, false));
  expect(long.count).toBeGreaterThan(2);
  expect(Math.round(long.box[2])).toBe(595);
  expect((await pages(renderDocument(s.layout, 'A4', s.sample, company, false))).count).toBe(1);
  const note = spec('DELIVERY_NOTE');
  expect(Math.round((await pages(renderDocument(note.layout, note.paper, note.sample, company, false))).box[2]), 'A5 ngang').toBe(595);
  const bill = spec('SALES_BILL');
  await p.setContent(renderDocument(bill.layout, 'K80', bill.sample, company, false));
  const short = (await p.locator('body').boundingBox())!;
  await p.setContent(renderDocument(bill.layout, 'K80', { ...bill.sample, lines: many.lines.slice(0, 30) }, company, false));
  const tall = (await p.locator('body').boundingBox())!;
  expect(Math.round((short.width / 96) * 25.4)).toBe(74);
  expect(tall.height).toBeGreaterThan(short.height * 2);
  await p.context().close();
  await page.goto('/');
});

test('TC-PRT-04: API — dữ liệu sai, trùng tên, khoá phiên bản, một mẫu mặc định, xoá thì về mẫu gốc, quyền', async ({ api, run }) => {
  const s = spec('SALES_BILL');
  const body = { doc_type: s.type, name: `Bill ${tag}`, paper_size: 'K80', layout: s.layout };
  const broken = (change: (l: any) => void) => { const l = JSON.parse(JSON.stringify(s.layout)); change(l); return { ...body, layout: l }; };
  for (const [name, bad] of [
    ['loại phiếu', { ...body, doc_type: 'X' }], ['tên trống', { ...body, name: ' ' }], ['khổ giấy', { ...body, paper_size: 'A3' }], ['cỡ chữ', broken((l) => { l.font_size = 99; })],
    ['khối lạ', broken((l) => { l.blocks[0].type = 'html'; })], ['trường lạ', broken((l) => { l.blocks[0].html = '<script>'; })], ['không khối', broken((l) => { l.blocks = []; })],
  ] as const) expect((await call(api, 'POST', '', bad)).status, name).toBe(400);

  const a = (await call(api, 'POST', '', body)).body;
  expect((await call(api, 'POST', '', body)).status, 'trùng tên').toBe(400);
  const b = (await call(api, 'POST', '', { ...body, name: `Bill 2 ${tag}` })).body;
  const active = async () => api.get('/print-templates/active', { doc_type: s.type });
  const before = await active();
  const both = await Promise.all([a, b].map((x) => call(api, 'POST', `/${x.id}/default`)));
  expect(both.every((x) => [200, 409].includes(x.status))).toBe(true);
  const mine = (await api.get('/print-templates')).items.filter((x: any) => x.doc_type === s.type && x.is_default);
  expect(mine).toHaveLength(1);
  await call(api, 'POST', `/${a.id}/default`);
  expect((await active()).id).toBe(a.id);
  expect((await call(api, 'PUT', `/${a.id}`, { ...body, version: a.version + 7 })).status).toBe(409);
  const fresh = (await api.get('/print-templates')).items.find((x: any) => x.id === a.id);
  const edited = await call(api, 'PUT', `/${a.id}`, { ...body, name: `Bill sửa ${tag}`, version: fresh.version });
  expect([edited.status, edited.body.name, edited.body.is_default]).toEqual([200, `Bill sửa ${tag}`, true]);

  // Ai đăng nhập cũng lấy được mẫu để in, nhưng không xem / sửa được danh sách mẫu
  const staff = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  expect((await staff.get('/print-templates/active', { doc_type: s.type })).id).toBe(a.id);
  expect((await staff.raw('GET', '/print-templates')).status()).toBe(403);
  expect((await staff.raw('POST', '/print-templates', body)).status()).toBe(403);
  expect((await staff.raw('POST', '/print-templates/reset-default', { doc_type: s.type })).status()).toBe(403);
  await staff.dispose();

  expect((await call(api, 'DELETE', `/${a.id}`)).status).toBe(200);
  expect(await active()).toBeNull();
  await call(api, 'DELETE', `/${b.id}`);
  if (before) await call(api, 'POST', `/${before.id}/default`);
});

test('TC-PRT-05: nút In dùng mẫu mặc định, bỏ mặc định thì dùng mẫu gốc', async ({ page, api }) => {
  const s = spec('SALES_ORDER');
  const layout: Layout = JSON.parse(JSON.stringify(s.layout));
  for (const b of layout.blocks) if (b.id === 'title' && b.type === 'text') b.text = `ĐƠN HÀNG RIÊNG ${tag}`;
  const t = (await call(api, 'POST', '', { doc_type: s.type, name: `In ${tag}`, paper_size: 'A4', layout })).body;
  const so = (await api.get('/sales-orders')).items[0];
  const print = async () => {
    await open(page, `/sales/orders?open=${so.id}`);
    const d = dialog(page, new RegExp(so.code));
    const item = page.getByRole('menuitem', { name: 'Đơn hàng (A4)' });
    // Menu mở khi rê chuột: rê lúc popup còn phóng to thì nút chạy khỏi chuột, bấm lúc menu còn trượt thì menu tự đóng
    await expect(page.locator('.ant-modal').filter({ hasText: so.code })).not.toHaveClass(/ant-zoom/);
    await btn(d, 'In').hover();
    await expect(page.locator('.ant-dropdown').filter({ has: item })).not.toHaveClass(/ant-slide-up/);
    const popup = page.waitForEvent('popup');
    await item.click();
    const w = await popup;
    await expect(w.locator('body')).toContainText(so.code);
    const text = await w.locator('body').innerText();
    await w.close();
    return text;
  };
  expect((await call(api, 'POST', `/${t.id}/default`)).status).toBe(200);
  expect(await print()).toContain(`ĐƠN HÀNG RIÊNG ${tag}`);
  expect((await call(api, 'POST', '/reset-default', { doc_type: s.type })).status).toBe(200);
  const original = await print();
  expect(original).toContain('ĐƠN BÁN HÀNG');
  expect(original).not.toContain(tag);
  await call(api, 'DELETE', `/${t.id}`);
});

test('TC-PRT-06: màn thiết kế — sao chép mẫu gốc, sửa chữ, chèn dữ liệu, ẩn cột, kéo khối, hoàn tác, lưu, đặt mặc định, xoá', async ({ page, api }) => {
  await open(page, '/admin/print-templates');
  const group = page.getByRole('region', { name: 'Phiếu giao hàng', exact: true });
  await expect(group).toContainText('Đang dùng khi in');
  await group.getByRole('button', { name: 'Sao chép thành mẫu mới' }).click();
  const copy = dialog(page, 'Sao chép thành mẫu mới');
  const name = `Giao hàng ${tag}`;
  await copy.getByLabel('Tên mẫu mới').fill(name);
  await btn(copy, 'Tạo và soạn mẫu').click();

  const d = dialog(page, /Soạn mẫu in/);
  const paper = d.frameLocator('iframe[title="Xem trước mẫu in"]');
  await expect(paper.locator('body')).toContainText('PHIẾU GIAO HÀNG');
  const block = (label: string) => d.locator('.miho-pt-block').filter({ has: page.locator('.miho-pt-block-name', { hasText: label }) }).first();
  const expand = async (label: string) => {
    const t = block(label).locator('.miho-pt-block-trigger');
    if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click();
  };

  // Sửa chữ rồi chèn dữ liệu đúng vị trí con trỏ; biến lạ được cảnh báo
  await expand('Tiêu đề');
  const text = block('Tiêu đề').getByLabel('Nội dung');
  await text.fill('GIAO  NGAY');
  await text.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
  await text.press('Shift');
  await block('Tiêu đề').getByRole('button', { name: 'Chèn dữ liệu' }).click();
  await page.getByLabel('Tìm trường dữ liệu').fill('so don');
  await page.locator('.miho-pt-var-item').first().click();
  await expect(text).toHaveValue('GIAO {so_phieu} NGAY');
  await expect(paper.locator('body')).toContainText('GIAO DH270100001 NGAY');
  await text.fill('GIAO {khong_co}');
  await expect(block('Tiêu đề')).toContainText('{khong_co}');
  await expect(block('Tiêu đề').getByRole('alert')).toBeVisible();
  await btn(d, 'Hoàn tác').click();
  await expect(text).toHaveValue('GIAO {so_phieu} NGAY');
  await btn(d, 'Làm lại').click();
  await expect(text).toHaveValue('GIAO {khong_co}');
  await btn(d, 'Hoàn tác').click();

  // Ẩn cột SKU, đổi tên cột
  await expand('Bảng hàng');
  await expect(paper.locator('.lines th')).toHaveCount(5);
  await block('Bảng hàng').getByLabel('Hiện cột SKU').click();
  await block('Bảng hàng').getByLabel('Tên cột so_luong').fill('Số lượng giao');
  await expect(paper.locator('.lines th')).toHaveText(['#', 'Tên hàng', 'ĐVT', 'Số lượng giao']);

  // Ẩn khối, đưa khối lên bằng nút, kéo khối bằng chuột
  await block('Chữ ký').getByRole('switch').first().click();
  await expect(paper.locator('.sign')).toHaveCount(0);
  await block('Bảng hàng').locator('.miho-pt-block-trigger').click();
  const order = () => d.locator('.miho-pt-block-name').allInnerTexts();
  const before = await order();
  await d.getByRole('button', { name: 'Đưa khối Ghi chú lên' }).click();
  const i = before.indexOf('Ghi chú');
  const moved = [...before.slice(0, i - 1), 'Ghi chú', before[i - 1], ...before.slice(i + 1)];
  expect(await order()).toEqual(moved);
  const handle = (await d.getByRole('button', { name: 'Kéo để đổi thứ tự khối Thu hộ (COD)' }).boundingBox())!;
  const target = (await block('Tiêu đề').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 4, target.y + target.height / 2, { steps: 25 });
  await page.mouse.move(handle.x + 4, target.y - 6, { steps: 8 });
  await page.mouse.up();
  const dragged = await order();
  expect(dragged.indexOf('Thu hộ (COD)')).toBeLessThan(dragged.indexOf('Tiêu đề'));
  await expect.poll(async () => (await paper.locator('body').innerText()).indexOf('Thu hộ')).toBeLessThan((await paper.locator('body').innerText()).indexOf('GIAO DH'));

  // Xem bằng chứng từ thật
  const so = (await api.get('/sales-orders')).items[0];
  await d.locator('.ant-segmented-item').filter({ hasText: 'Chứng từ gần nhất' }).click();
  await expect(paper.locator('body')).toContainText(`GIAO ${so.code} NGAY`);

  // Đóng khi chưa lưu phải hỏi lại; lưu, đặt mặc định
  await btn(d, 'Lưu').click();
  await expectToast(page, 'Đã lưu mẫu in');
  const saved = (await api.get('/print-templates')).items.find((x: any) => x.name === name);
  expect(saved.layout.blocks.map((b: any) => b.name)).toEqual(dragged);
  expect(saved.layout.blocks.find((b: any) => b.id === 'lines').columns.find((c: any) => c.key === 'sku').visible).toBe(false);
  await d.locator('.ant-modal-close, .ant-drawer-close').first().click();
  const line = group.locator('.miho-pt-row').filter({ hasText: name });
  await line.getByRole('button', { name: 'Dùng mẫu này' }).click();
  await expect(line).toContainText('Đang dùng khi in');
  expect((await api.get('/print-templates/active', { doc_type: 'DELIVERY_NOTE' })).id).toBe(saved.id);
  await line.getByRole('button', { name: 'Xoá' }).click();
  await confirmPop(page, 'Xoá');
  await expectToast(page, 'Đã xoá mẫu in');
  expect(await api.get('/print-templates/active', { doc_type: 'DELIVERY_NOTE' })).toBeNull();

  // Mẫu gốc chỉ xem
  await group.getByRole('button', { name: 'Xem' }).click();
  const original = dialog(page, /Mẫu gốc \(chỉ xem\)/);
  await expect(original.frameLocator('iframe').locator('body')).toContainText('PHIẾU GIAO HÀNG');
  await expect(btn(original, 'Lưu')).toHaveCount(0);
});
