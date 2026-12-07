import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// El frontend se compila a dist/web y lo sirve el backend en 127.0.0.1.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8888', '/callback': 'http://127.0.0.1:8888' },
  },
});
