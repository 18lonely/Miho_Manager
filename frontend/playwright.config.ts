import { defineConfig, devices } from '@playwright/test';

/**
 * Kiểm thử giao diện end-to-end (kịch bản: docs/KICH_BAN_KIEM_THU_E2E.md).
 * Chạy trên stack riêng `miho-e2e` (deploy/docker-compose.e2e.yml, cổng 8090), KHÔNG chạy trên dữ liệu thật:
 * test ghi sổ chứng từ, đóng / mở kỳ, khoá người dùng.
 *
 * Các file spec phụ thuộc nhau theo thứ tự nghiệp vụ (01 → 14) nên chạy tuần tự, 1 worker.
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:8090';

export default defineConfig({
  testDir: './e2e/specs',
  outputDir: './e2e/.results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: './e2e/.report', open: 'never' }]],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    // Trace do fixture tự ghi theo từng test (phiên đăng nhập dùng chung cả worker), xem e2e/fixtures.ts
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
});
