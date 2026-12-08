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

export const api = axios.create({ baseURL: '/api/v1', withCredentials: true, timeout: 30000 });

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

let refreshing: Promise<TokenRes | null> | null = null;

/** Gọi /auth/refresh một lần dù nhiều request cùng nhận 401. */
export function refreshSession(): Promise<TokenRes | null> {
  if (!refreshing) {
    refreshing = axios
      .post<TokenRes>('/api/v1/auth/refresh', null, { withCredentials: true })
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
  (r) => r,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    const url = original?.url ?? '';
    if (error.response?.status === 401 && original && !original._retried && !url.startsWith('/auth/')) {
      original._retried = true;
      const res = await refreshSession();
      if (res) return api(original);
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
