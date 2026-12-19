import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The dev server proxies /api to the backend so the session cookie (Path=/api, SameSite=Strict) is same-origin.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy: { '/api': { target: process.env.WIMD_API ?? 'http://127.0.0.1:4000', changeOrigin: false } } },
});
