import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: false, // the test files share one database
    // GitHub's machine can stand still for a moment, so a test may wait longer for what it expects.
    expect: { poll: { timeout: 5000 } },
    testTimeout: 15_000,
  },
});
