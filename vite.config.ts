import { defineConfig } from "vitest/config";

export default defineConfig({
  clearScreen: false,
  server: { port: 5183, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: ["es2022", "safari16.4"], chunkSizeWarningLimit: 2500 },
  worker: { format: "es" },
  test: { include: ["tests/unit/**/*.test.ts"], environment: "jsdom" },
});
