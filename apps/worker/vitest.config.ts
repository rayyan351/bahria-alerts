import { defineConfig } from "vitest/config";

// Every test here boots an in-memory Postgres (PGlite) and runs all migrations, which takes a few
// seconds on a laptop, more when all packages test in parallel. The default 5 s limit is too tight.
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
