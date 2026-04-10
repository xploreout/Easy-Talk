import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/qr': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
  },
});
