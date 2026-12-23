import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@pulsebox/shared': resolve(import.meta.dirname, 'packages/shared/src/index.ts'),
    },
  },
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: ['tests/e2e/**', 'node_modules/**'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: [
        'packages/shared/src/**/*.ts',
        'apps/api/src/lib/**/*.ts',
        'apps/api/src/routes/**/*.ts',
        'apps/worker/src/**/*.ts',
        'apps/widget/src/**/*.ts',
      ],
      exclude: [
        '**/*.d.ts',
        '**/index.ts',
        '**/openapi.ts',
        'apps/worker/src/ai/gemini.ts',
        'apps/worker/src/ai/openai.ts',
        'apps/worker/src/ai/types.ts',
      ],
    },
  },
});
