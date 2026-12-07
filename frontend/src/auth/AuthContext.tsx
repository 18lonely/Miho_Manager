import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, applySession, refreshSession, setSessionListener, type TokenRes, type UserInfo } from '@/api/client';

interface AuthState {
  user: UserInfo | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  can: (permission: string) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setSessionListener((res) => setUser(res?.user ?? null));
    // Khôi phục phiên từ cookie refresh khi tải lại trang.
    refreshSession().finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const r = await api.post<TokenRes>('/auth/login', { username, password });
    applySession(r.data);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      applySession(null);
    }
  }, []);

  const changePassword = useCallback(async (current: string, next: string) => {
    const r = await api.post<TokenRes>('/auth/change-password', { current_password: current, new_password: next });
    applySession(r.data);
  }, []);

  const can = useCallback(
    (permission: string) => !!user && (user.roles.includes('ADMIN') || user.permissions.includes(permission)),
    [user],
  );

  const value = useMemo(
    () => ({ user, loading, login, logout, changePassword, can }),
    [user, loading, login, logout, changePassword, can],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth phải nằm trong AuthProvider');
  return v;
}
