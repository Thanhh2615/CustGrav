import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/runtime/test/**/*.test.ts', 'packages/kernel/test/**/*.test.ts'],
    setupFiles: ['packages/runtime/test/setup-state-home.ts'],
  },
});
