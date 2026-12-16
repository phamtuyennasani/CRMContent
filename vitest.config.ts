import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./apps/crm/src', import.meta.url)) } },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    // Integration tests share one MySQL database and must not run in parallel.
    fileParallelism: false,
    // Lần đầu dựng schema trên MySQL của FlyEnv có thể vượt 10 giây.
    hookTimeout: 45_000,
    testTimeout: 20_000,
  },
})
