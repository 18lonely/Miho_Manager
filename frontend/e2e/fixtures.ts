import { test as base, expect, request, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, BASE_URL, readState, USER_PASSWORD } from './env';

/**
 * Refresh token xoay vòng mỗi lần dùng, dùng lại token cũ sẽ thu hồi mọi phiên của user
 * (routes/auth.rs). Vì vậy KHÔNG chia sẻ storageState giữa các test: mỗi worker đăng nhập UI một lần
 * và giữ nguyên một browser context cho mọi test của nó.
 */

export const CONTEXT_OPTIONS = {
  baseURL: BASE_URL,
  locale: 'vi-VN',
  timezoneId: 'Asia/Ho_Chi_Minh',
  viewport: { width: 1440, height: 900 },
};

/**
 * Ghi lại mọi thông báo (message) Ant Design xuất hiện trên trang, để expectToast chỉ khớp thông báo MỚI
 * (thông báo của thao tác trước còn hiện vài giây không được tính là kết quả của thao tác sau).
 */
export async function installToastRecorder(ctx: import('@playwright/test').BrowserContext) {
  await ctx.addInitScript(() => {
    const w = window as unknown as { __toasts: Element[]; __toastSeen: number };
    w.__toasts = [];
    w.__toastSeen = 0;
    new MutationObserver((ms) => {
      for (const m of ms) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return;
          const found = n.matches('.ant-message-notice') ? [n] : Array.from(n.querySelectorAll('.ant-message-notice'));
          w.__toasts.push(...found);
        });
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

export async function loginUi(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Tên đăng nhập').fill(username);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** Mở một phiên trình duyệt riêng cho user khác (người duyệt, user bị giới hạn quyền). Tự đổi mật khẩu nếu bị bắt buộc. */
export async function openSession(browser: Browser, username: string, password = USER_PASSWORD, newPassword?: string) {
  const ctx = await browser.newContext(CONTEXT_OPTIONS);
  await installToastRecorder(ctx);
  const page = await ctx.newPage();
  await loginUi(page, username, password);
  // Sau đăng nhập app vào "/" rồi RequireAuth mới chuyển sang /change-password: chờ một trong hai màn hiện hẳn
  await page.locator('nav[aria-label="Danh sách phân hệ"], nav[aria-label="Điều hướng chính"], input#current_password, .ant-form-item-label:has-text("Mật khẩu hiện tại")')
    .first().waitFor();
  if (new URL(page.url()).pathname === '/change-password') {
    if (!newPassword) throw new Error(`${username} bị bắt đổi mật khẩu nhưng không truyền mật khẩu mới`);
    await page.getByLabel('Mật khẩu hiện tại').fill(password);
    await page.getByLabel('Mật khẩu mới', { exact: true }).fill(newPassword);
    await page.getByLabel('Nhập lại mật khẩu mới').fill(newPassword);
    await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
    await page.waitForURL((u) => u.pathname !== '/change-password');
  }
  return { ctx, page };
}

/** Gọi API thẳng (đọc số liệu để đối chiếu, tìm id). Phiên API riêng, không đụng phiên trình duyệt. */
export class Api {
  constructor(private ctx: APIRequestContext, private token: string) {}

  static async login(username = 'admin', password = ADMIN_PASSWORD) {
    const ctx = await request.newContext({ baseURL: BASE_URL });
    const res = await ctx.post('/api/v1/auth/login', { data: { username, password } });
    if (!res.ok()) throw new Error(`API login ${username} lỗi: ${await res.text()}`);
    return new Api(ctx, (await res.json()).access_token);
  }

  private h() {
    return { Authorization: `Bearer ${this.token}` };
  }

  async get<T = any>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
    const res = await this.ctx.get(`/api/v1${path}`, { headers: this.h(), params });
    if (!res.ok()) throw new Error(`GET ${path} → ${res.status()}: ${await res.text()}`);
    return res.json();
  }

  async raw(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, data?: unknown) {
    return this.ctx.fetch(`/api/v1${path}`, { method, headers: this.h(), data });
  }

  /** Tải một file lên, trả về id (chưa gắn vào chứng từ nào). */
  async upload(file: { name: string; mimeType: string; buffer: Buffer }): Promise<number> {
    const res = await this.ctx.post('/api/v1/files', { headers: this.h(), multipart: { file } });
    if (!res.ok()) throw new Error(`Tải file lỗi: ${await res.text()}`);
    return (await res.json()).id;
  }

  async dispose() {
    await this.ctx.dispose();
  }
}

type WorkerFixtures = { session: Page; api: Api };
type TestFixtures = { run: string; watch: void };

export const test = base.extend<TestFixtures, WorkerFixtures>({
  session: [async ({ browser }, use) => {
    const ctx = await browser.newContext(CONTEXT_OPTIONS);
    await installToastRecorder(ctx);
    await ctx.tracing.start({ screenshots: true, snapshots: true, sources: true });
    const page = await ctx.newPage();
    await loginUi(page, 'admin', ADMIN_PASSWORD);
    await use(page);
    await ctx.tracing.stop();
    await ctx.close();
  }, { scope: 'worker' }],

  api: [async ({}, use) => {
    const api = await Api.login();
    await use(api);
    await api.dispose();
  }, { scope: 'worker' }],

  page: async ({ session }, use) => {
    await use(session);
  },

  run: async ({}, use) => {
    await use(readState().run);
  },

  /** Ghi trace theo từng test; lỗi JS trên trang và phản hồi 5xx của API làm test thất bại. */
  watch: [async ({ session }, use, testInfo) => {
    const problems: string[] = [];
    const onError = (e: Error) => problems.push(`Lỗi JS: ${e.message}`);
    const onResponse = (r: import('@playwright/test').Response) => {
      if (r.url().includes('/api/') && r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
    };
    session.on('pageerror', onError);
    session.on('response', onResponse);
    await session.context().tracing.startChunk({ title: testInfo.title });
    await use();
    session.off('pageerror', onError);
    session.off('response', onResponse);
    const failed = testInfo.status !== testInfo.expectedStatus;
    if (failed) {
      const path = testInfo.outputPath('trace.zip');
      await session.context().tracing.stopChunk({ path });
      await testInfo.attach('trace', { path, contentType: 'application/zip' });
      await testInfo.attach('screenshot', { body: await session.screenshot({ fullPage: true }), contentType: 'image/png' });
    } else {
      await session.context().tracing.stopChunk();
    }
    expect(problems, 'Trang không được có lỗi JS hay phản hồi API 5xx').toEqual([]);
  }, { auto: true }],
});

export { expect };
