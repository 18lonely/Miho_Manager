import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { IconContext } from '@phosphor-icons/react';
import { ConfigProvider, theme } from 'antd';
import viVN from 'antd/locale/vi_VN';

export type ThemeMode = 'light' | 'dark';

const KEY = 'miho_theme';

const ThemeContext = createContext<{ mode: ThemeMode; toggle: () => void; isMobile: boolean; isTablet: boolean }>({
  mode: 'light',
  toggle: () => {},
  isMobile: false,
  isTablet: false,
});

/** Lấy lựa chọn đã lưu trên trình duyệt; chưa chọn thì theo cài đặt hệ điều hành. */
function initialMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Bỏ qua nếu trình duyệt chặn storage
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

const LIGHT_TOKENS = {
  colorPrimary: '#e11d48',
  colorSuccess: '#059669',
  colorWarning: '#ea580c',
  colorInfo: '#2563eb',
  colorError: '#dc2626',
  colorBgLayout: '#fff8fa',
  colorBgContainer: '#ffffff',
  colorBgElevated: '#ffffff',
  colorBorder: '#e8c2d2',
  colorBorderSecondary: '#f3dce5',
  colorText: '#1f1319',
  colorTextSecondary: '#644a56',
  colorTextTertiary: '#8c6d7b',
};

const DARK_TOKENS = {
  colorPrimary: '#fb7185',
  colorSuccess: '#34d399',
  colorWarning: '#fb923c',
  colorInfo: '#60a5fa',
  colorError: '#f87171',
  colorBgLayout: '#120d11',
  colorBgContainer: '#1c141a',
  colorBgElevated: '#261b23',
  colorBorder: '#52394c',
  colorBorderSecondary: '#382734',
  colorText: '#fceff4',
  colorTextSecondary: '#c9b2be',
  colorTextTertiary: '#9c8290',
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  const isMobile = useMediaQuery('(max-width: 767px)');
  const isTablet = useMediaQuery('(min-width: 768px) and (max-width: 1023px)');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', mode);
    document.documentElement.style.colorScheme = mode;
  }, [mode]);

  const toggle = useCallback(() => {
    setMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      document.documentElement.style.colorScheme = next;
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Bỏ qua nếu trình duyệt chặn storage
      }
      return next;
    });
  }, []);

  const antdTheme = useMemo(
    () => ({
      algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: {
        ...(mode === 'dark' ? DARK_TOKENS : LIGHT_TOKENS),
        fontFamily: "'Roboto', -apple-system, BlinkMacSystemFont, sans-serif",
        borderRadius: 8,
        borderRadiusLG: 12,
        borderRadiusSM: 4,
        controlHeight: isMobile ? 44 : 36,
      },
      components: {
        Button: {
          fontWeight: 500,
          controlHeight: isMobile ? 44 : 36,
        },
        Table: {
          headerBg: mode === 'dark' ? '#211820' : '#fef9fb',
          headerColor: mode === 'dark' ? '#9c8290' : '#8c6d7b',
          borderColor: mode === 'dark' ? '#2c1f29' : '#f6e7ee',
          rowHoverBg: mode === 'dark' ? 'rgba(251, 113, 133, 0.08)' : '#fff2f7',
          rowSelectedBg: mode === 'dark' ? 'rgba(251, 113, 133, 0.16)' : '#ffe4ec',
          rowSelectedHoverBg: mode === 'dark' ? 'rgba(251, 113, 133, 0.22)' : '#fce7f3',
        },
        Card: {
          borderRadiusLG: 16,
        },
        Modal: {
          borderRadiusLG: 20,
        },
        Segmented: {
          trackBg: mode === 'dark' ? '#261b23' : '#fdf2f6',
          trackPadding: 4,
          itemColor: mode === 'dark' ? '#c9b2be' : '#644a56',
          itemHoverBg: mode === 'dark' ? 'rgba(251, 113, 133, 0.12)' : 'rgba(252, 231, 243, 0.72)',
          itemHoverColor: mode === 'dark' ? '#fceff4' : '#1f1319',
          itemSelectedBg: mode === 'dark' ? '#241921' : '#ffffff',
          itemSelectedColor: mode === 'dark' ? '#fb7185' : '#e11d48',
          borderRadius: 12,
          borderRadiusSM: 8,
          borderRadiusXS: 8,
        },
        DatePicker: {
          cellHoverBg: mode === 'dark' ? 'rgba(251, 113, 133, 0.14)' : '#fce7f3',
          cellActiveWithRangeBg: mode === 'dark' ? 'rgba(251, 113, 133, 0.18)' : '#ffe4ec',
          borderRadius: 8,
          borderRadiusSM: 8,
          borderRadiusLG: 12,
        },
      },
    }),
    [mode, isMobile],
  );

  const ctxValue = useMemo(
    () => ({ mode, toggle, isMobile, isTablet }),
    [mode, toggle, isMobile, isTablet],
  );

  const iconCtxValue = useMemo(
    () => ({ size: 16, weight: 'regular' as const }),
    [],
  );

  return (
    <ThemeContext.Provider value={ctxValue}>
      <IconContext.Provider value={iconCtxValue}>
        <ConfigProvider locale={viVN} theme={antdTheme}>
          {children}
        </ConfigProvider>
      </IconContext.Provider>
    </ThemeContext.Provider>
  );
}

export const useThemeMode = () => useContext(ThemeContext);
export const useIsMobile = () => useContext(ThemeContext).isMobile;
export const useIsTablet = () => useContext(ThemeContext).isTablet;
