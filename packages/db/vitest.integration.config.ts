import { defineConfig } from "vitest/config";

// Runs against a local Supabase stack (`pnpm --filter @gym-track/db start`).
export default defineConfig({
  test: {
    include: ["test/**/*.int.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Tests share one database, so run files one at a time.
    fileParallelism: false,
  },
});
