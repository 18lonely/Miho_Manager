import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntApp } from 'antd';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from '@/auth/AuthContext';
import { MotionProvider } from '@/motion/MotionProvider';
import '@/styles/tokens.css';
import '@/styles/global.css';
import '@/styles/antd-overrides.css';
import '@/styles/table.css';
import '@/styles/popup.css';
import '@/styles/forms.css';
import '@/styles/navigation.css';
import '@/styles/utilities.css';
import '@/styles/islands.css';
import App from './App';
import { ThemeProvider } from './theme';

dayjs.locale('vi');

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionProvider>
      <ThemeProvider>
        <AntApp>
          <QueryClientProvider client={queryClient}>
            <BrowserRouter>
              <AuthProvider>
                <App />
              </AuthProvider>
            </BrowserRouter>
          </QueryClientProvider>
        </AntApp>
      </ThemeProvider>
    </MotionProvider>
  </React.StrictMode>,
);
