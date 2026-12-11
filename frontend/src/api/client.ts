import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';

export interface UserInfo {
  id: number;
  username: string;
  full_name: string;
  avatar_url: string | null;
  must_change_password: boolean;
  roles: string[];
  permissions: string[];
  data_scope: 'All' | 'Warehouse' | 'Own';
  warehouse_ids: number[];
}

export interface TokenRes {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: UserInfo;
}

/** Lỗi API theo RFC 7807. */
export interface Problem {
  title: string;
  status: number;
  code: string;
  errors?: Record<string, string[]>;
}

// Access token chỉ giữ trong bộ nhớ; refresh token nằm trong cookie HttpOnly.
let accessToken: string | null = null;
let onSessionChange: ((res: TokenRes | null) => void) | null = null;

export function setSessionListener(fn: (res: TokenRes | null) => void) {
  onSessionChange = fn;
}

export function getAccessToken() {
  return accessToken;
}

export function applySession(res: TokenRes | null) {
  accessToken = res?.access_token ?? null;
  onSessionChange?.(res);
}

/** CSRF token (cookie `miho_csrf` do API đặt khi cấp phiên), gửi kèm khi làm mới phiên / đăng xuất. */
function csrfHeader(): Record<string, string> {
  const m = document.cookie.match(/(?:^|;\s*)miho_csrf=([^;]+)/);
  return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {};
}

export const api = axios.create({ baseURL: '/api/v1', withCredentials: true, timeout: 30000 });

// Idempotency-Key cho POST: cùng đường dẫn + cùng nội dung dùng lại một khoá cho tới khi thành công,
// nên bấm 2 lần hoặc gửi lại sau lỗi mạng / hết thời gian chờ không tạo trùng chứng từ (API trả lại kết quả lần đầu).
const idemKeys = new Map<string, string>();
type IdemConfig = InternalAxiosRequestConfig & { _idemSig?: string };

export function newKey() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

api.interceptors.request.use((config: IdemConfig) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  const url = config.url ?? '';
  if (url === '/auth/logout') Object.assign(config.headers, csrfHeader());
  // Đã có khoá (gửi lại sau 401 / lỗi RETRY, hoặc nơi gọi tự gắn) thì giữ nguyên: lúc gửi lại body đã thành chuỗi JSON
  // nên chữ ký tính lại sẽ khác và sinh khoá mới.
  if (config.method === 'post' && !url.startsWith('/auth/') && !(config.data instanceof FormData)
    && !config.headers['Idempotency-Key']) {
    const sig = `${url}?${JSON.stringify(config.params ?? null)}#${JSON.stringify(config.data ?? null)}`;
    let key = idemKeys.get(sig);
    if (!key) {
      key = newKey();
      idemKeys.set(sig, key);
    }
    config._idemSig = sig;
    config.headers['Idempotency-Key'] = key;
  }
  return config;
});

/** Thời gian chờ (ms) trước mỗi lần tự gửi lại khi gặp lỗi tạm thời 409 RETRY. */
const RETRY_DELAYS = [400, 1200];

let refreshing: Promise<TokenRes | null> | null = null;

/** Gọi /auth/refresh một lần dù nhiều request cùng nhận 401. */
export function refreshSession(): Promise<TokenRes | null> {
  if (!refreshing) {
    refreshing = axios
      .post<TokenRes>('/api/v1/auth/refresh', null, { withCredentials: true, headers: csrfHeader() })
      .then((r) => {
        applySession(r.data);
        return r.data;
      })
      .catch(() => {
        applySession(null);
        return null;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

api.interceptors.response.use(
  (r) => {
    const sig = (r.config as IdemConfig)._idemSig;
    if (sig) idemKeys.delete(sig);
    return r;
  },
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean; _retryCount?: number }) | undefined;
    const url = original?.url ?? '';
    if (error.response?.status === 401 && original && !original._retried && !url.startsWith('/auth/')) {
      original._retried = true;
      const res = await refreshSession();
      if (res) return api(original);
    }
    // Lỗi tạm thời (409 mã RETRY: deadlock, chờ khoá, yêu cầu cùng khoá đang xử lý): không có gì được ghi nên gửi lại
    // cùng Idempotency-Key. 409 khác (trùng dữ liệu, lệch version, sai trạng thái) gửi lại vẫn lỗi nên không thử.
    const n = original?._retryCount ?? 0;
    if (error.response?.status === 409 && (error.response.data as Problem | undefined)?.code === 'RETRY'
      && original && n < RETRY_DELAYS.length) {
      original._retryCount = n + 1;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[n] + Math.random() * 300));
      return api(original);
    }
    return Promise.reject(error);
  },
);

export function problemOf(err: unknown): Problem {
  const e = err as AxiosError<Problem>;
  if (e?.response?.data && typeof e.response.data === 'object' && 'title' in e.response.data) {
    return e.response.data;
  }
  if (e?.response?.status === 429) {
    return { title: 'Quá nhiều yêu cầu, vui lòng thử lại sau', status: 429, code: 'TOO_MANY_REQUESTS' };
  }
  return { title: 'Không kết nối được máy chủ', status: 0, code: 'NETWORK' };
}
