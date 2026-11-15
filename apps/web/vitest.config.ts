import { defineConfig } from "vitest/config";

// Tests boot an in-memory Postgres (PGlite) with all migrations: give them room.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
