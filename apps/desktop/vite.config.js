import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(__dirname, 'renderer'),
  base: './',
  server: {
    // 5174 (not Vite's default 5173) so Claudio's dev server can run alongside
    // other Vite apps (e.g. the ielts-dashboard) without an EADDRINUSE clash.
    port: 5174,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, 'dist-renderer'),
    emptyOutDir: true,
  },
  plugins: [react()],
});
