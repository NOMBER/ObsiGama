// Bundles a game's glue (src/obsigama/index.*) together with the SDK it vendors, with "obsidian" stubbed.
import { build } from "esbuild";
import { writeFileSync, mkdirSync } from "node:fs";

const obsidianStub = {
  name: "obsidian-stub",
  setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export class Notice{}; export class Setting{}; export class Plugin{};", loader: "js" }));
  },
};
export async function loadGame(entry, out) {
  mkdirSync(new URL("./build", import.meta.url).pathname, { recursive: true });
  await build({ entryPoints: [entry], bundle: true, format: "cjs", platform: "node", outfile: out, plugins: [obsidianStub], logLevel: "error", loader: { ".json": "json" } });
  return import(out + "?t=" + Date.now());
}
