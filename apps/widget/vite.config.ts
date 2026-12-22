import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'PulseBox',
      formats: ['iife', 'es'],
      fileName: (format) => (format === 'iife' ? 'pulsebox.iife.js' : 'pulsebox.es.js'),
    },
    rollupOptions: {
      output: {
        exports: 'named',
      },
    },
    minify: 'esbuild',
    target: 'es2020',
    sourcemap: false,
    emptyOutDir: true,
  },
});
