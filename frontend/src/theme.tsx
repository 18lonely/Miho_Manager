import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ConfigProvider, theme } from 'antd';
import viVN from 'antd/locale/vi_VN';

export type ThemeMode = 'light' | 'dark';

const KEY = 'miho_theme';

const ThemeContext = createContext<{ mode: ThemeMode; toggle: () => void }>({ mode: 'light', toggle: () => {} });

/** Lấy lựa chọn đã lưu trên trình duyệt; chưa chọn thì theo cài đặt hệ điều hành. */
function initialMode(): ThemeMode {
  const saved = localStorage.getItem(KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Đặt nền trang và color-scheme (thanh cuộn, ô nhập của trình duyệt) theo giao diện. */
function BodyBackground({ mode }: { mode: ThemeMode }) {
  const { token } = theme.useToken();
  useEffect(() => {
    document.documentElement.style.colorScheme = mode;
    document.body.style.background = token.colorBgLayout;
  }, [mode, token.colorBgLayout]);
  return null;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  const toggle = () =>
    setMode((m) => {
      const next = m === 'dark' ? 'light' : 'dark';
      localStorage.setItem(KEY, next);
      return next;
    });

  return (
    <ThemeContext.Provider value={{ mode, toggle }}>
      <ConfigProvider
        locale={viVN}
        theme={{ algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm, token: { borderRadius: 6 } }}
      >
        <BodyBackground mode={mode} />
        {children}
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}

export const useThemeMode = () => useContext(ThemeContext);
