import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Khi dev: `npm run dev` (cổng 5173) và proxy /api sang Nginx của docker compose (MIHO_WEB_URL, mặc định http://localhost:8080).
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, proxy: { '/api': process.env.MIHO_WEB_URL ?? 'http://localhost:8080' } },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-antd': ['antd', '@ant-design/icons'],
          'vendor-query': ['@tanstack/react-query', 'axios', 'dayjs'],
          'vendor-motion': ['motion'],
          'vendor-charts': ['echarts'],
        },
      },
    },
  },
});
