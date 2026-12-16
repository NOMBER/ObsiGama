// Prints `globalThis.__ogIcons = {...}` with the Lucide SVGs the hub uses (Obsidian ships Lucide; the harness
// needs a copy). Pass the lucide-static icons directory; without it the icons stay empty.
import { existsSync, readFileSync } from "node:fs";
const dir = process.argv[2];
let names = ["home", "library", "store", "users", "bell", "user", "gamepad-2", "log-in", "panel-left-close", "panel-left-open",
  "arrow-left", "refresh-cw", "chevron-down", "play", "power", "download", "star", "eye", "eye-off", "search", "search-x",
  "layout-grid", "list", "info", "alert-triangle", "hard-drive", "clock", "trophy", "cloud-off", "plus", "help-circle",
  "user-plus", "user-x", "lock", "repeat", "award", "bell-off", "server-off", "wifi-off", "lock", "sparkles", "image", "bar-chart-3", "shield", "medal", "zap", "calendar", "flag", "hourglass", "filter", "tag", "user-check",
  "newspaper", "package", "file-text", "megaphone", "message-square", "badge-check", "check"];
const out = {};
// every icon name the hub passes to setIcon (string literals in src/) is included as well
import { readdirSync } from "node:fs";
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith(".ts") ? [`${d}/${e.name}`] : []);
for (const f of walk(new URL("../../src", import.meta.url).pathname)) {
  for (const m of readFileSync(f, "utf8").matchAll(/"([a-z][a-z0-9]*(?:-[a-z0-9]+)*)"/g)) if (!names.includes(m[1])) names.push(m[1]);
}
for (const n of names) {
  const alias = { home: "house", "help-circle": "circle-help", "alert-triangle": "triangle-alert", "bar-chart-3": "chart-column" }[n] ?? n;
  for (const f of [n, alias]) {
    const p = dir ? `${dir}/${f}.svg` : "";
    if (p && existsSync(p)) { out[n] = readFileSync(p, "utf8").replace(/<!--[\s\S]*?-->/g, "").trim(); break; }
  }
}
process.stdout.write(`globalThis.__ogIcons = ${JSON.stringify(out)};\n`);
