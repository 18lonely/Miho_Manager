import { request } from '@playwright/test';
import { ADMIN_INITIAL_PASSWORD, ADMIN_PASSWORD, BASE_URL, readState, writeState } from './env';

/**
 * - Chặn chạy nhầm vào stack chính (cổng 8080) trừ khi đặt E2E_ALLOW_ANY_TARGET=1.
 * - Lần đầu trên stack mới: đăng nhập admin bằng mật khẩu ban đầu và đổi sang ADMIN_PASSWORD.
 * - Nâng ngưỡng rate limit (đăng nhập, upload) vì bộ test đăng nhập và tải file nhiều lần.
 * - Sinh hậu tố chạy (run id) cho mã dữ liệu test.
 */
export default async function globalSetup() {
  const url = new URL(BASE_URL);
  if (url.port === '8080' || (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1')) {
    if (process.env.E2E_ALLOW_ANY_TARGET !== '1') {
      throw new Error(
        `Từ chối chạy E2E vào ${BASE_URL}: bộ test ghi sổ chứng từ và đóng kỳ. `
        + 'Dùng stack miho-e2e (cổng 8090) hoặc đặt E2E_ALLOW_ANY_TARGET=1 nếu chắc chắn.',
      );
    }
  }

  const api = await request.newContext({ baseURL: BASE_URL });
  const health = await api.get('/api/v1/health');
  if (!health.ok()) throw new Error(`API chưa sẵn sàng ở ${BASE_URL} (HTTP ${health.status()})`);

  const login = async (password: string) =>
    api.post('/api/v1/auth/login', { data: { username: 'admin', password } });

  let res = await login(ADMIN_PASSWORD);
  if (!res.ok()) {
    res = await login(ADMIN_INITIAL_PASSWORD);
    if (!res.ok()) throw new Error(`Không đăng nhập được admin (HTTP ${res.status()}): ${await res.text()}`);
    const token = (await res.json()).access_token as string;
    const ch = await api.post('/api/v1/auth/change-password', {
      headers: { Authorization: `Bearer ${token}` },
      data: { current_password: ADMIN_INITIAL_PASSWORD, new_password: ADMIN_PASSWORD },
    });
    if (!ch.ok()) throw new Error(`Không đổi được mật khẩu admin: ${await ch.text()}`);
    res = await login(ADMIN_PASSWORD);
  }
  const token = (await res.json()).access_token as string;
  const auth = { Authorization: `Bearer ${token}` };

  const rate = await api.put('/api/v1/settings/rate_limit', {
    headers: auth,
    data: {
      ip_per_min: 5000, user_per_min: 3000, login_per_15min: 500, upload_per_min: 200,
      export_per_min: 100, lockout_after_failures: 5, lockout_minutes: 15,
    },
  });
  if (!rate.ok()) throw new Error(`Không đặt được rate limit: ${await rate.text()}`);

  // E2E_RUN=<hậu tố của lượt trước> để chạy lại một phần (vd `-g`) trên dữ liệu lượt đó, giữ cả dữ liệu đã trao giữa các spec.
  const reuse = process.env.E2E_RUN;
  let prev: ReturnType<typeof readState> | undefined;
  try { prev = readState(); } catch { prev = undefined; }
  const run = reuse ?? Date.now().toString(36).slice(-4).toUpperCase();
  // Mức "chênh lệch cần kiểm tra" của Đối chiếu sổ lúc bắt đầu: stack dùng lại nhiều lượt có thể còn chênh lệch do lượt cũ
  // chạy dở; spec 11 chỉ kiểm tra lượt này không tạo thêm chênh lệch.
  const recon = await (await api.get('/api/v1/reports/reconciliation', { headers: auth })).json();
  const data = reuse && prev?.run === reuse ? prev.data : {};
  data.reconBase = JSON.stringify(reconMap(recon));
  writeState({ run, data });
  await api.dispose();
}

/** key → "chênh lệch cần kiểm tra" của mọi dòng trong báo cáo Đối chiếu sổ. */
export function reconMap(node: unknown, out: Record<string, number> = {}): Record<string, number> {
  if (Array.isArray(node)) node.forEach((n) => reconMap(n, out));
  else if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (typeof o.key === 'string' && o.unexplained !== undefined) out[o.key] = Number(o.unexplained);
    Object.values(o).forEach((v) => { if (v && typeof v === 'object') reconMap(v, out); });
  }
  return out;
}
