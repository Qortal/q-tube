import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dev server sends the node's API paths to the local Qortal Core, so `npm run dev` shows real
// Q-Tube data (read-only; see src/qt/dev/shim.ts). Builds use relative paths for QDN.
const core = process.env.QORTAL_CORE || 'http://127.0.0.1:12391';
const proxied = ['/arbitrary', '/names', '/transactions', '/addresses'];

export default defineConfig({
  plugins: [react()],
  base: '',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    proxy: Object.fromEntries(proxied.map((p) => [p, { target: core, changeOrigin: true }])),
  },
});
