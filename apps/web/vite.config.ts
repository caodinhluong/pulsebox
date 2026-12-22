import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.WEB_PORT || 5173),
    proxy: {
      '/v1': 'http://localhost:4000',
      '/health': 'http://localhost:4000',
      '/sdk': 'http://localhost:4000',
      '/docs': 'http://localhost:4000',
      '/openapi.json': 'http://localhost:4000',
    },
  },
});
