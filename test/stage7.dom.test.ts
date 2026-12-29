// @vitest-environment jsdom
// Stage IV-A.7: achievement group collapse (1.1), no duplicate tooltips (1.2), Library game settings button (1.3),
// and hub cache invalidation when a game submits new runs (2.2).
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { setLanguage } from "../src/i18n";
import { resetNewsUi } from "../src/ui/screens/news";
import { GameSyncRegistry } from "../src/platform-api";
import type { GameSyncInfo } from "@obsigama/sdk";
import type { Profile } from "../src/backend";

installObsidianDom(window);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(): Promise<void> { for (let i = 0; i < 12; i++) await tick(); }
const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const iso = (min: number) => new Date(Date.UTC(2026, 10, 20, 0, min)).toISOString();
const A = { id: U(1), username: "Alice" };
const HV = { ...game("hellvault", "HELLVAULT"), plugin_id: "vault-shards" };
const MOG = { ...game("mini-old-games", "Mini Old Games"), plugin_id: "good-old-games" };
const PLAIN = { ...game("plain", "Plain Game"), plugin_id: "plain-plugin" };
const catalog = [HV, MOG, PLAIN];
const profileOf = (extra: Partial<Profile> = {}): Profile => ({
  id: A.id, username: "Alice", display_name: null, avatar_url: null, created_at: iso(0), privacy: "public", relation: "self", restricted: false,
  counts: { runs: 3, games: 2, achievements: 12, friends: 0 }, games: [], recent_achievements: [], activity: [], badges: [], friends: [], ...extra,
});
async function open(sc: Scenario, setup?: (f: ReturnType<typeof makeFakePlugin>) => void) {
  const f = makeFakePlugin(sc);
  setup?.(f);
  const view = new HubView({ app: f.app } as never, f.plugin);
  document.body.empty();
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  await settle();
  return { ...f, view, el: view.contentEl, go: async (r: object) => { (view as unknown as { go(r: object): void }).go(r); await settle(); } };
}
beforeEach(() => { setLanguage("en"); resetNewsUi(); });

describe("IV-A.7 1.1: Achievement group collapse", () => {
  it("expands and collapses independently, keeps Open game page, survives rerender, and CSS hides [hidden]", async () => {
    const css = fs.readFileSync(path.join(process.cwd(), "styles.css"), "utf8");
    expect(css).toMatch(/\.og-feed\[hidden\][^{]*\{[^}]*display:\s*none\s*!important/);

    const achs = [
      ...Array.from({ length: 6 }, (_, i) => ({ game_id: "hellvault", ach_id: `h${i}`, name: `HV ${i}`, icon: "⚔️", unlocked_at: iso(i) })),
      ...Array.from({ length: 6 }, (_, i) => ({ game_id: "mini-old-games", ach_id: `m${i}`, name: `MOG ${i}`, icon: "🕹️", unlocked_at: iso(10 + i) })),
    ];
    const h = await open({
      user: A, catalog,
      profiles: {
        alice: profileOf({
          counts: { runs: 5, games: 2, achievements: 12, friends: 0 },
          games: [
            { game_id: "hellvault", name: "HELLVAULT", icon_url: null, runs: 2, playtime_ms: 60_000, last_played_at: iso(1), achievements: 6, achievements_total: 21, stats: {}, best: {} },
            { game_id: "mini-old-games", name: "Mini Old Games", icon_url: null, runs: 3, playtime_ms: 60_000, last_played_at: iso(2), achievements: 6, achievements_total: 67, stats: {}, best: {} },
          ],
          recent_achievements: achs.slice(0, 6),
        }),
      },
      userAchievements: { [A.id]: achs },
    });
    await h.go({ section: "profile", profileName: "Alice" });
    const det = h.el.querySelector("details.og-more-list") as HTMLDetailsElement;
    expect(det).toBeTruthy();
    det.open = true;
    det.dispatchEvent(new Event("toggle"));
    await settle();

    const hvGrp = h.el.querySelector('.og-ach-group[data-game="hellvault"]') as HTMLElement;
    const mogGrp = h.el.querySelector('.og-ach-group[data-game="mini-old-games"]') as HTMLElement;
    const hvTog = hvGrp.querySelector(".og-ach-group-toggle") as HTMLButtonElement;
    const mogTog = mogGrp.querySelector(".og-ach-group-toggle") as HTMLButtonElement;
    const hvList = hvGrp.querySelector(".og-ach-feed") as HTMLElement;
    const mogList = mogGrp.querySelector(".og-ach-feed") as HTMLElement;

    // Initially collapsed
    expect(hvTog.getAttribute("aria-expanded")).toBe("false");
    expect(hvList.hidden).toBe(true);
    expect(hvList.classList.contains("og-hidden")).toBe(true);

    // Expand HV only -> MOG stays collapsed
    hvTog.click();
    expect(hvTog.getAttribute("aria-expanded")).toBe("true");
    expect(hvList.hidden).toBe(false);
    expect(hvList.classList.contains("og-hidden")).toBe(false);
    expect(hvList.querySelectorAll(".og-ach-row").length).toBe(6);
    expect(mogTog.getAttribute("aria-expanded")).toBe("false");
    expect(mogList.hidden).toBe(true);

    // Click HV again -> MUST collapse!
    hvTog.click();
    expect(hvTog.getAttribute("aria-expanded")).toBe("false");
    expect(hvList.hidden).toBe(true);
    expect(hvList.classList.contains("og-hidden")).toBe(true);

    // Expand MOG, then rerender profile -> details and MOG stay open
    mogTog.click();
    expect(mogTog.getAttribute("aria-expanded")).toBe("true");
    h.view.refresh();
    await settle();
    const det2 = h.el.querySelector("details.og-more-list") as HTMLDetailsElement;
    expect(det2.open).toBe(true);
    const mogGrp2 = h.el.querySelector('.og-ach-group[data-game="mini-old-games"]') as HTMLElement;
    expect(mogGrp2.querySelector(".og-ach-group-toggle")?.getAttribute("aria-expanded")).toBe("true");
    expect((mogGrp2.querySelector(".og-ach-feed") as HTMLElement).hidden).toBe(false);

    // Open game page button navigates without toggling
    const openBtn = h.el.querySelector('.og-ach-group[data-game="hellvault"] .og-ach-group-open') as HTMLButtonElement;
    openBtn.click();
    await settle();
    expect(h.el.textContent).toContain("HELLVAULT");
  });
});

describe("IV-A.7 1.2: No duplicate tooltips", () => {
  it("no button in Library, Profile, or Game screen has both title and aria-label", async () => {
    const h = await open({
      user: A, catalog, installed: ["vault-shards", "good-old-games"], enabled: ["vault-shards", "good-old-games"],
      profiles: { alice: profileOf() },
    });
    for (const r of [
      { section: "library" },
      { section: "profile", profileName: "Alice" },
      { section: "game", gameId: "hellvault", gameTab: "about" },
    ]) {
      await h.go(r);
      const buttons = [...h.el.querySelectorAll("button")];
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) {
        if (b.hasAttribute("aria-label")) {
          expect(b.hasAttribute("title"), `button "${b.getAttribute("aria-label")}" has both aria-label and title`).toBe(false);
        }
      }
      const fav = h.el.querySelector("button.og-fav");
      if (fav) {
        expect(fav.getAttribute("aria-label")).toBeTruthy();
        expect(fav.hasAttribute("title")).toBe(false);
      }
    }
  });
});

describe("IV-A.7 1.3: Game settings gear button in Library", () => {
  it("shows gear button for installed enabled games (HELLVAULT & MOG), opens settings tab, handles missing/disabled/no-tab", async () => {
    const opened: string[] = [];
    const h = await open(
      { user: A, catalog, installed: ["vault-shards", "good-old-games", "plain-plugin"], enabled: ["vault-shards", "good-old-games"], profiles: { alice: profileOf() } },
      (f) => {
        (f.app as Record<string, unknown>).setting = {
          pluginTabs: [{ id: "vault-shards" }, { id: "good-old-games" }],
          open: vi.fn(),
          openTabById: vi.fn((id: string) => opened.push(id)),
        };
      },
    );
    await h.go({ section: "library" });
    const gears = [...h.el.querySelectorAll("button.og-game-settings")] as HTMLButtonElement[];
    // Only installed + enabled games get the gear button (vault-shards and good-old-games; plain-plugin is disabled)
    expect(gears.length).toBe(2);
    expect(gears[0].getAttribute("aria-label")).toContain("HELLVAULT");
    gears[0].click();
    gears[1].click();
    expect(opened).toEqual(["vault-shards", "good-old-games"]);

    // Test missing / disabled / no-tab handling via openGameSettings directly
    const ctx = (h.view as unknown as { ctx: { openGameSettings(id: string): void } }).ctx;
    ctx.openGameSettings("not-installed-plugin");
    ctx.openGameSettings("plain-plugin"); // installed but disabled
    // Simulate installed & enabled plugin without a settings tab
    ((h.app as unknown as { setting: { pluginTabs: { id: string }[] } }).setting.pluginTabs) = [{ id: "vault-shards" }];
    ctx.openGameSettings("good-old-games");
    // None of those three should have called openTabById
    expect(opened).toEqual(["vault-shards", "good-old-games"]);
  });
});

describe("IV-A.7 2.2: Hub cache invalidation on game sync", () => {
  it("onGameSynced invalidates profile cache so updated run counts appear immediately", async () => {
    let runs = 0;
    const h = await open({
      user: A, catalog, installed: ["vault-shards"], enabled: ["vault-shards"],
      profiles: { alice: profileOf({ counts: { runs: 0, games: 1, achievements: 0, friends: 0 } }) },
    }, (f) => {
      const origProfile = f.backend.profile.bind(f.backend);
      f.backend.profile = vi.fn(async (u: string) => {
        const p = await origProfile(u);
        return p ? { ...p, counts: { ...p.counts, runs } } : p;
      });
    });
    await h.go({ section: "profile", profileName: "Alice" });
    const runsVal = () => [...h.el.querySelectorAll(".og-stat")].find((n) => n.textContent?.includes("Runs"))?.querySelector(".og-stat-value")?.textContent;
    expect(runsVal()).toBe("0");

    // Game finishes a run and syncs to server
    runs = 1;
    h.view.onGameSynced();
    await settle();
    expect(runsVal()).toBe("1");
  });

  it("Sync now button invalidates profile cache before rerender", async () => {
    let runs = 0;
    const reg = new GameSyncRegistry();
    const info: GameSyncInfo = { state: "pending", pending: 1, unassigned: 0, lastSyncAt: null, lastError: null };
    reg.register({
      gameId: "hellvault", pluginId: "vault-shards", sdkVersion: "0.2.4",
      status: () => info,
      syncNow: vi.fn(async () => { runs = 2; return { ...info, state: "synced", pending: 0 }; }),
      onStatus: () => () => {},
    });
    const h = await open({
      user: A, catalog, installed: ["vault-shards"], enabled: ["vault-shards"],
      profiles: { alice: profileOf({ games: [{ game_id: "hellvault", name: "HELLVAULT", icon_url: null, runs: 0, playtime_ms: 0, last_played_at: null, achievements: 0, achievements_total: 21, stats: {}, best: {} }] }) },
    }, (f) => {
      (f.plugin.api as unknown as { gameSync: GameSyncRegistry }).gameSync = reg;
      const origProfile = f.backend.profile.bind(f.backend);
      f.backend.profile = vi.fn(async (u: string) => {
        const p = await origProfile(u);
        if (!p) return p;
        return { ...p, counts: { ...p.counts, runs }, games: p.games.map((g) => ({ ...g, runs })) };
      });
    });
    await h.go({ section: "library" });
    const btn = h.el.querySelector(".og-sync button") as HTMLButtonElement;
    btn.click();
    await settle();
    expect(h.el.textContent).toContain("2 runs");
  });
});
