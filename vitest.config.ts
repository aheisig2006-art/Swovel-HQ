import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      // Needs the Firebase emulators: npm run test:emulator. Files share one database, so they run in turn.
      { test: { name: 'emulator', include: ['tests/emulator/**/*.test.ts'], fileParallelism: false, testTimeout: 20_000, hookTimeout: 30_000 } },
    ],
  },
})
