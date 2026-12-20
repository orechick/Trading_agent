import { defineConfig } from "vitest/config";
export default defineConfig({ test: { testTimeout: 120000, include: ["test/**/*.test.ts"], fileParallelism: false } });
