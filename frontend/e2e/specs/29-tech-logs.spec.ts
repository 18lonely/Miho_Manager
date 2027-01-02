import { Api, expect, test } from '../fixtures';
import { USER_PASSWORD } from '../env';
import { btn, open, pickFilter } from '../ui';

/** Nhật ký kỹ thuật: cảnh báo / lỗi của API kèm mã yêu cầu. Sự kiện thật dùng để thử: tải file EICAR bị chặn (WARN). */

test.describe.configure({ mode: 'serial' });

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
let requestId = '';

test('TC-TECH-01: cảnh báo được ghi kèm mã yêu cầu, đường dẫn, mã trả về; tìm, lọc, phân trang', async ({ api, request }) => {
  const name = `virus-${Date.now()}.png`;
  const token = (api as unknown as { token: string }).token;
  const res = await request.post('/api/v1/files?purpose=x', {
    headers: { Authorization: `Bearer ${token}` },
    multipart: { file: { name, mimeType: 'image/png', buffer: Buffer.from(EICAR) } },
  });
  expect(res.ok()).toBe(false);
  requestId = res.headers()['x-request-id'];
  expect(requestId).toBeTruthy();

  const find = async (params: Record<string, string | number>) => (await api.get('/monitor/tech', params)).items as any[];
  await expect.poll(async () => (await find({ q: requestId })).length, { timeout: 15_000 }).toBe(1);
  const [row] = await find({ q: requestId });
  expect(row).toMatchObject({ level: 'WARN', service: 'api', method: 'POST', path: '/api/v1/files', status_code: res.status(), request_id: requestId });
  expect(row.path, 'không lưu query string').not.toContain('?');
  expect(row.stack).toContain(name);
  expect(row.duration_ms).toBeGreaterThanOrEqual(0);

  expect((await find({ q: requestId, level: 'ERROR' })).length).toBe(0);
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  expect((await find({ q: requestId, from: day, to: day })).length).toBe(1);
  expect((await find({ q: requestId, to: '2026-01-01' })).length).toBe(0);
  const first = await api.get('/monitor/tech', { page_size: 1 });
  if (first.next_cursor) expect((await find({ page_size: 1, before: first.next_cursor }))[0].id).toBeLessThan(first.items[0].id);

  const stats = await api.get('/monitor/tech/stats');
  expect(stats.warnings_24h).toBeGreaterThan(0);
  expect(stats.recent.requests).toBeGreaterThan(0);
  expect(stats.recent.p95_ms).not.toBeNull();
});

test('TC-TECH-02: không có quyền thì bị chặn', async ({ run }) => {
  const kho = await Api.login(`e2e.kho.${run.toLowerCase()}`, USER_PASSWORD);
  for (const path of ['/monitor/tech', '/monitor/tech/stats']) expect((await kho.raw('GET', path)).status(), path).toBe(403);
  await kho.dispose();
});

test('TC-TECH-03: màn hình — số liệu, tìm theo mã yêu cầu, chi tiết, lọc mức, 390px', async ({ page }) => {
  await open(page, '/monitor/tech');
  for (const label of ['Lỗi 24 giờ', 'Cảnh báo 24 giờ', 'Request / phút', 'Thời gian xử lý p95', 'Bị giới hạn tần suất (429)']) {
    await expect(page.getByText(label, { exact: true }).first(), label).toBeVisible();
  }
  const rows = page.locator('.ant-table-row');
  await expect(rows.first()).toBeVisible();
  const search = page.getByPlaceholder('Mã yêu cầu, thông điệp, đường dẫn');
  await search.fill(requestId);
  await search.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Cảnh báo');
  await expect(rows.first()).toContainText('/api/v1/files');
  await rows.first().locator('.ant-table-row-expand-icon').click();
  const detail = page.locator('.ant-table-expanded-row').first();
  await expect(detail).toContainText(requestId);
  await expect(detail).toContainText('virus-');
  await page.screenshot({ path: 'e2e/.results/tech-desktop.png' });

  await pickFilter(page, 'Mức', 'Lỗi');
  await expect(page.getByText('Không có lỗi hay cảnh báo nào')).toBeVisible();
  await pickFilter(page, /^Lỗi$/, 'Cảnh báo');

  // Mở lại màn, bấm mã yêu cầu thì lọc theo mã đó
  await open(page, '/monitor/tech');
  await rows.filter({ hasText: '/api/v1/files' }).first().locator('.ant-table-row-expand-icon').click();
  const filtered = page.waitForResponse((r) => r.url().includes('/monitor/tech?') && !!new URL(r.url()).searchParams.get('q'));
  await page.locator('.ant-table-expanded-row').first().getByText(/^[0-9a-f-]{36}$/).first().click();
  const q = new URL((await filtered).url()).searchParams.get('q')!;
  await expect(search).toHaveValue(q);
  await expect(btn(page, 'Trước')).toBeDisabled();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('Lỗi 24 giờ', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'không tràn ngang').toBe(true);
  await page.screenshot({ path: 'e2e/.results/tech-mobile.png' });
  await page.setViewportSize({ width: 1440, height: 900 });
});
