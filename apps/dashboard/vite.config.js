import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Port: WIMD_DASHBOARD_PORT (default 5173; some Windows machines reserve 5082-5181, so use e.g. 5300 and add it to CORS_ORIGINS).
// The dev server proxies /api to the backend so the session cookie (Path=/api, SameSite=Strict) is same-origin.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: Number(process.env.WIMD_DASHBOARD_PORT ?? 5173), strictPort: true, proxy: { '/api': { target: process.env.WIMD_API ?? 'http://127.0.0.1:4000', changeOrigin: false, ws: true } } },
});
