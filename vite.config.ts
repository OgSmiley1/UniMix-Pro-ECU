import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json';

export default defineConfig({
  // The Android app serves the page from /assets/web/, so paths must be relative.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: {
    port: 5000,
    host: '0.0.0.0',
    allowedHosts: true,
  },
  plugins: [react()],
  publicDir: 'public',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});
