import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/worker/test/**/*.test.ts'],
    // Integration tests share one MySQL database and must not run in parallel.
    fileParallelism: false,
    testTimeout: 20_000,
  },
})
