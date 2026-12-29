// @vitest-environment jsdom
// Mini Old Games icon replacement (t66u). The bundled icon is the single source for the game's art: gameArt()
// (src/ui/components.ts) picks LOCAL_ICONS by the canonical game id, before any server icon_url. It is inlined into
// main.js as a data: URL, so no image cache (Obsidian / Electron) and no stored catalog icon_url can keep the old one.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { gameArt } from "../src/ui/components";
import { LOCAL_ICONS } from "../src/ui/assets";
import { trustedImageUrl } from "../src/image-trust";
import { setLanguage } from "../src/i18n";
import type { Profile, ProfileGame } from "../src/backend";

installObsidianDom(window);

const file = (p: string) => readFileSync(resolve(process.cwd(), p));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const dataUrl = (p: string) => "data:image/webp;base64," + file(p).toString("base64");
const NEW_MOG = "src/assets/games/mini-old-games.webp";
const NEW_MOG_SHA = "6142ab5486f060ddc43f28ce80259494bafaecba97ec73e52bdf29f02fbb9f21"; // the illustration the owner provided
const OLD_MOG_SHA = "3d53fbd0475b4934cb0c45fa974881e48232eb4f71f3266e29307b24ecc73782"; // green gamepad, before t66u
const HELLVAULT_SHA = "a8e5f73bff65e66075a0219f4e451a131aaccaf962bb50192373f1fe59e648d6";
// the icon_url stored in production (public storage), used only when no bundled icon exists for the id
const SERVER_MOG = "https://eravzmmusvdtsqsxplij.supabase.co/storage/v1/object/public/game-icons/games/mini-old-games.webp";

const catalog = [
  game("mini-old-games", "Mini Old Games", { plugin_id: "good-old-games", icon_url: SERVER_MOG }),
  game("hellvault", "HELLVAULT", { plugin_id: "vault-shards" }),
  game("star-notes", "Star Notes"),
];
const pg = (id: string, name: string): ProfileGame => ({ game_id: id, name, icon_url: id === "mini-old-games" ? SERVER_MOG : null, runs: 3, playtime_ms: 60_000, last_played_at: null, achievements: 1, achievements_total: 4, stats: null, best: null });
const me: Profile = {
  id: "u1", username: "Alice", display_name: null, avatar_url: null, created_at: "2026-11-01T00:00:00Z", privacy: "public", relation: "self", restricted: false,
  counts: { runs: 3, games: 2, achievements: 1, friends: 0 }, games: [pg("mini-old-games", "Mini Old Games"), pg("hellvault", "HELLVAULT")], recent_achievements: [], activity: [], badges: [], friends: [],
};

async function open(sc: Scenario) {
  const f = makeFakePlugin(sc);
  const view = new HubView({ app: f.app } as never, f.plugin);
  document.body.empty();
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
  await settle();
  return { ...f, view, el: view.contentEl, go: async (r: object) => { (view as unknown as { go(r: object): void }).go(r); await settle(); } };
}
const srcs = (root: ParentNode, sel: string) => [...root.querySelectorAll<HTMLImageElement>(sel)].map((i) => i.getAttribute("src"));
/** game art in a card that names the game */
function artOf(root: ParentNode, name: string, artSel: string): string[] {
  const out: string[] = [];
  for (const art of root.querySelectorAll<HTMLElement>(artSel)) {
    let card: HTMLElement | null = art.parentElement;
    while (card && card !== root && !(card.textContent ?? "").includes(name)) card = card.parentElement;
    if (card && card !== root && (card.textContent ?? "").includes(name)) out.push(art.getAttribute("src") ?? `placeholder:${art.textContent}`);
  }
  return out;
}

beforeEach(() => setLanguage("en"));

describe("which icon belongs to which game", () => {
  it("the bundled Mini Old Games icon is the new illustration, by content fingerprint; HELLVAULT unchanged", () => {
    expect(sha(file(NEW_MOG))).toBe(NEW_MOG_SHA);
    expect(sha(file(NEW_MOG))).not.toBe(OLD_MOG_SHA);
    expect(sha(file("src/assets/games/hellvault.webp"))).toBe(HELLVAULT_SHA);
    expect(LOCAL_ICONS["mini-old-games"]).toBe(dataUrl(NEW_MOG));
    expect(LOCAL_ICONS.hellvault).toBe(dataUrl("src/assets/games/hellvault.webp"));
    expect(Object.keys(LOCAL_ICONS).sort()).toEqual(["hellvault", "mini-old-games"]);
  });

  it("the key is the canonical game id (mini-old-games), not the plugin id or the display name", () => {
    expect(LOCAL_ICONS["good-old-games"]).toBeUndefined();
    expect(LOCAL_ICONS["Mini Old Games"]).toBeUndefined();
    const p = document.body.createDiv();
    const gate = (u: string | null | undefined) => u ?? null;
    // a game with another id but the display name "Mini Old Games" does not get the bundled icon
    const other = gameArt(p, { id: "other-game", name: "Mini Old Games", icon_url: null }, "x", gate);
    expect(other.classList.contains("og-placeholder")).toBe(true);
  });

  it("the bundled icon is a data: image the trust gate allows (no request, works offline), and wins over the server icon_url", () => {
    expect(LOCAL_ICONS["mini-old-games"]).toMatch(/^data:image\/webp;base64,/);
    expect(trustedImageUrl(LOCAL_ICONS["mini-old-games"], "https://eravzmmusvdtsqsxplij.supabase.co")).toBe(LOCAL_ICONS["mini-old-games"]);
    const p = document.body.createDiv();
    const img = gameArt(p, { id: "mini-old-games", name: "Mini Old Games", icon_url: SERVER_MOG }, "og-tile-img", (u) => u ?? null) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(dataUrl(NEW_MOG));
  });

  it("a broken image is replaced by the letter placeholder", () => {
    const p = document.body.createDiv();
    const img = gameArt(p, { id: "mini-old-games", name: "Mini Old Games", icon_url: null }, "og-tile-img", (u) => u ?? null);
    img.dispatchEvent(new Event("error"));
    expect(p.querySelector("img")).toBeNull();
    expect(p.querySelector(".og-placeholder")!.textContent).toBe("MO");
  });

  it("survives a restart: the icon is part of the built main.js (the plugin file Obsidian loads), exactly once", () => {
    // `npm run build` writes main.js (CI builds before the tests); skip only when there is no build yet
    if (!existsSync(resolve(process.cwd(), "main.js"))) return;
    const bundle = readFileSync(resolve(process.cwd(), "main.js"), "utf8");
    const b64 = file(NEW_MOG).toString("base64");
    expect(bundle.split(b64).length - 1).toBe(1);
  });
});

describe("the same new icon in every section", () => {
  const NEW = () => dataUrl(NEW_MOG);
  const HV = () => dataUrl("src/assets/games/hellvault.webp");
  const base: Scenario = { user: { id: "u1", username: "Alice" }, catalog, libraryIds: ["mini-old-games", "hellvault"], installed: ["good-old-games", "vault-shards"], profiles: { alice: me },
    reviews: [{ user_id: "u2", game_id: "mini-old-games", recommend: true, body: "Nice", created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:00:00Z", username: "Bob", display_name: null, avatar_url: null }] };

  it("Library grid and list, Catalog, Home", async () => {
    const h = await open(base);
    for (const section of ["library", "catalog", "home"]) {
      await h.go({ section });
      const arts = srcs(h.el, "img.og-tile-img, img.og-row-img, img.og-cat-img, img.og-quick-img");
      expect(arts, section).toContain(NEW());
      expect(arts, section).not.toContain(SERVER_MOG);
    }
  });

  it("Profile: game cards and showcase; Game page header; News cards", async () => {
    const h = await open(base);
    await h.go({ section: "profile" });
    expect(srcs(h.el, "img.og-pgame-art")).toContain(NEW());
    expect(srcs(h.el, "img.og-showcase-art")).toContain(NEW());
    await h.go({ section: "game", gameId: "mini-old-games" });
    expect(srcs(h.el, "img.og-game-art")).toEqual([NEW()]);
    await h.go({ section: "game", gameId: "hellvault" });
    expect(srcs(h.el, "img.og-game-art")).toEqual([HV()]);
    await h.go({ section: "news" });
    const news = artOf(h.el, "Mini Old Games", "img.og-feed-art");
    expect(news.length).toBeGreaterThan(0);
    expect(new Set(news)).toEqual(new Set([NEW()]));
  });

  it("offline and after a fresh start (new view instance) the bundled icon is still used", async () => {
    for (const online of [true, false]) {
      const h = await open({ ...base, online });
      await h.go({ section: "library" });
      expect(srcs(h.el, "img.og-tile-img, img.og-row-img"), `online=${online}`).toContain(NEW());
    }
  });
});
