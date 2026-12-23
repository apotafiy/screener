import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Dev-only config: serves src/ as a normal web page. The extension build keeps
// using vite.config.ts.
export default defineConfig({
  root: resolve(__dirname, 'src'),
  publicDir: resolve(__dirname, 'public'),
  esbuild: { jsx: 'automatic' },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
});
