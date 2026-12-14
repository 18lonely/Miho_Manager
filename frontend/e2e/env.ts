import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = join(here, '.run', 'state.json');

export const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:8090';
/** Mật khẩu admin do API tạo lần đầu (ADMIN_INITIAL_PASSWORD trong docker-compose.e2e.yml). */
export const ADMIN_INITIAL_PASSWORD = process.env.E2E_ADMIN_INITIAL_PASSWORD ?? 'E2e-Init-2026';
/** Mật khẩu admin sau khi global setup đổi (đạt mọi chính sách mật khẩu test đặt ra). */
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2e-Admin-2026!';
/** Mật khẩu ban đầu cho người dùng test tạo ra, và mật khẩu họ đổi sang. */
export const USER_INITIAL_PASSWORD = 'E2e-User-2026!';
export const USER_PASSWORD = 'E2e-User-2026!b';

export interface RunState {
  /** Hậu tố cho mọi mã do test tạo, để chạy lại nhiều lần trên cùng stack không trùng mã. */
  run: string;
  /** Giá trị trao giữa các file spec (id chứng từ, mã đơn…). */
  data: Record<string, string | number>;
}

export function writeState(s: RunState) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

export function readState(): RunState {
  if (!existsSync(STATE_FILE)) throw new Error('Chưa có e2e/.run/state.json: chạy qua `npx playwright test` để global setup tạo');
  return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as RunState;
}

/** Ghi một giá trị để spec sau dùng (ví dụ id đơn bán đã giao). */
export function remember(key: string, value: string | number) {
  const s = readState();
  s.data[key] = value;
  writeState(s);
}

export function recall(key: string): string {
  const v = readState().data[key];
  if (v === undefined) throw new Error(`Thiếu dữ liệu "${key}" từ spec trước: chạy cả bộ theo thứ tự`);
  return String(v);
}
