// Tests run the hub outside esbuild, which inlines .webp as a data: URL (esbuild.config.mjs). Mirror that here so
// bundled game icons pass the image trust gate exactly as in the plugin.
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

export function webpDataUrl(): Plugin {
  return {
    name: "og-webp-dataurl",
    enforce: "pre",
    load(id) {
      const file = id.split("?")[0];
      if (!file.endsWith(".webp")) return null;
      return `export default "data:image/webp;base64,${readFileSync(file).toString("base64")}";`;
    },
  };
}
