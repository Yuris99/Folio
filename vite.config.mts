import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  envDir: './frontend-env',
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api/v1': {
        target: loadEnv(mode, './frontend-env', 'FOLIO_').FOLIO_API_TARGET || 'http://127.0.0.1:4173',
        changeOrigin: false,
        secure: true
      }
    }
  }
}));
