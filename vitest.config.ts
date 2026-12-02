import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // bin.ts is a one-line process shim; it is exercised by the spawn-based e2e test,
      // which v8 coverage cannot see because it runs in a child process.
      exclude: ["src/bin.ts"],
      reporter: ["text", "html"],
      thresholds: { perFile: true, lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
});
