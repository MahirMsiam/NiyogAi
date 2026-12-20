import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/modules/**/{domain,application}/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.int.test.ts', '**/index.ts'],
      thresholds: { lines: 80, branches: 70 },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'eval/**/*.test.ts', 'tests/unit/**/*.test.ts'],
          exclude: ['**/*.int.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: [
            'src/**/*.int.test.ts',
            'tests/**/*.int.test.ts',
            'seed/**/*.int.test.ts',
            'eval/**/*.int.test.ts',
          ],
          testTimeout: 120_000,
          hookTimeout: 180_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
