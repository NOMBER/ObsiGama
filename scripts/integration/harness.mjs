// Bundles a game's glue (src/obsigama/index.*) together with the SDK it vendors, with "obsidian" stubbed.
import { build } from "../../node_modules/esbuild/lib/main.js";
import { writeFileSync, mkdirSync } from "node:fs";

const BUILD = process.env.OG_BUILD ?? "/tmp/og-integ-build";
const obsidianStub = {
  name: "obsidian-stub",
  setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export class Notice{}; export class Setting{}; export class Plugin{};", loader: "js" }));
  },
};
export async function loadGame(entry, out) {
  mkdirSync(BUILD, { recursive: true });
  await build({ entryPoints: [entry], bundle: true, format: "cjs", platform: "node", outfile: out, plugins: [obsidianStub], logLevel: "error", loader: { ".json": "json" } });
  return import(out + "?t=" + Date.now());
}
