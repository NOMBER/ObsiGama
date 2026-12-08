import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  // "obsidian" on npm has types only; tests that do not mock it get the small stand-in (DOM tests need it)
  resolve: { alias: { obsidian: fileURLToPath(new URL("./test/helpers/fake-obsidian.ts", import.meta.url)) } },
  test: { include: ["test/**/*.test.ts", "packages/sdk/test/**/*.test.ts"], environment: "node" },
});
