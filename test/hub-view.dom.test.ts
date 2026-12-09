// @vitest-environment jsdom
// The real HubView rendered in jsdom with a fake plugin: empty library, 500+ games, offline, account switch,
// missing images, network errors, keyboard navigation and request counts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { game, makeFakePlugin, type Scenario } from "./helpers/fake-hub";
import { HubView } from "../src/views/hub-view";
import { setLanguage } from "../src/i18n";
import { libraryUi } from "../src/ui/screens/library";
import { PAGE } from "../src/ui/screens/library";
import type { Profile } from "../src/backend";

installObsidianDom(window);

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle(): Promise<void> { for (let i = 0; i < 6; i++) await tick(); }

const catalog = [
  game("mini-old-games", "Mini Old Games", { plugin_id: "good-old-games" }),
  game("hellvault", "HELLVAULT", { plugin_id: "vault-shards" }),
  game("star-notes", "Star Notes", { icon_url: "https://evil.example/tracker.png" }),
];
const profileOf = (id: string, username: string, games: Profile["games"] = []): Profile => ({
  id, username, display_name: null, avatar_url: null, created_at: new Date(0).toISOString(), privacy: "public",
  relation: "self", restricted: false, counts: { runs: 0, games: games!.length, achievements: 0, friends: 0 }, games,
  recent_achievements: [], activity: [], badges: [], friends: [],
});
const A = { id: "ua", username: "Alice" }, B = { id: "ub", username: "Bob" };

async function open(sc: Scenario) {
  const f = makeFakePlugin(sc);
  const view = new HubView({ app: f.app } as never, f.plugin);
  document.body.empty();
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  await settle();
  return { ...f, view, el: view.contentEl, go: async (r: object) => { (view as unknown as { go(r: object): void }).go(r); await settle(); } };
}

const text = (el: HTMLElement) => el.textContent ?? "";

beforeEach(() => { setLanguage("en"); libraryUi.search = ""; });

describe("HubView 2.0", () => {
  it("renders the shell with a labelled left navigation and the dashboard", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") }, installed: ["good-old-games"], enabled: ["good-old-games"] });
    const nav = h.el.querySelector("nav.og-nav")!;
    expect(nav.getAttribute("aria-label")).toBe("ObsiGama navigation");
    const items = [...nav.querySelectorAll<HTMLButtonElement>(".og-nav-item")];
    expect(items.map((b) => b.getAttribute("data-section"))).toEqual(["home", "news", "library", "catalog", "friends", "notifications", "profile"]);
    expect(items[0].getAttribute("aria-current")).toBe("page");
    expect(text(h.el)).toContain("@Alice");
    expect(text(h.el)).toContain("Jump back in");
    expect(h.el.querySelector(".og-quick .mod-cta")?.textContent).toBe("Play");
  });

  it("keyboard: arrow keys move focus through the navigation (roving tabindex)", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") } });
    const items = [...h.el.querySelectorAll<HTMLButtonElement>(".og-nav-item")];
    items[0].focus();
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    expect(items[1].getAttribute("tabindex")).toBe("0");
    expect(items[0].getAttribute("tabindex")).toBe("-1");
    items[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(items[6]);
  });

  it("empty library for a new account shows clear empty states", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") } });
    expect(text(h.el)).toContain("No games yet");
    await h.go({ section: "library" });
    expect(text(h.el)).toContain("Your library is empty");
  });

  it("500+ games: renders one page of tiles with 'Show more', search narrows without new requests", async () => {
    const big = Array.from({ length: 520 }, (_, i) => game(`g${i}`, `Game ${String(i).padStart(3, "0")}`));
    const h = await open({ user: A, catalog: big, profiles: { alice: profileOf("ua", "Alice") }, installed: big.map((g) => g.plugin_id), enabled: big.map((g) => g.plugin_id) });
    await h.go({ section: "library" });
    expect(h.el.querySelectorAll(".og-tile")).toHaveLength(PAGE);
    expect(text(h.el)).toContain("520 games");
    const more = h.el.querySelector<HTMLButtonElement>(".og-more")!;
    expect(more.textContent).toContain(String(520 - PAGE));
    more.click();
    expect(h.el.querySelectorAll(".og-tile")).toHaveLength(PAGE * 2);
    const before = h.calls.length;
    const input = h.el.querySelector<HTMLInputElement>(".og-search-input")!;
    input.value = "game 51";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(h.el.querySelectorAll(".og-tile")).toHaveLength(10); // "Game 510" … "Game 519"
    expect(document.body.contains(input)).toBe(true); // typing never re-renders the field
    expect(h.calls.length).toBe(before);
  });

  it("Grid / List toggle and filters", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") }, installed: ["good-old-games", "vault-shards"], enabled: ["good-old-games"] });
    await h.go({ section: "library" });
    const list = h.el.querySelectorAll<HTMLButtonElement>(".og-view-toggle .og-seg")[1];
    list.click();
    await settle();
    expect(h.el.querySelector(".og-list")).not.toBeNull();
    expect(h.prefs.device.libraryView).toBe("list");
    const enable = [...h.el.querySelectorAll<HTMLButtonElement>(".og-row .og-btn")].find((b) => b.textContent === "Enable");
    expect(enable).toBeDefined();
  });

  it("offline (switch off): no request at all, the installed games still play", async () => {
    const h = await open({ online: false, user: A, catalog, profiles: { alice: profileOf("ua", "Alice") }, installed: ["good-old-games"], enabled: ["good-old-games"] });
    await h.go({ section: "library" });
    await h.go({ section: "catalog" });
    await h.go({ section: "home" });
    expect(h.calls).toEqual([]);
    expect(text(h.el)).toContain("is offline");
    expect(text(h.el)).toContain("Mini Old Games"); // bundled catalog
    expect(h.el.querySelector(".og-quick .mod-cta")?.textContent).toBe("Play");
  });

  it("network error: the catalog falls back to the offline copy with a Retry", async () => {
    const h = await open({ user: A, catalog, networkError: "Failed to fetch", installed: ["vault-shards"], enabled: ["vault-shards"] });
    await h.go({ section: "catalog" });
    expect(text(h.el)).toContain("Offline: showing the built-in game list");
    expect([...h.el.querySelectorAll("button")].some((b) => b.textContent === "Retry")).toBe(true);
    expect(text(h.el)).toContain("HELLVAULT");
  });

  it("missing or untrusted images become letter placeholders (no third-party request)", async () => {
    const h = await open({ user: null, catalog });
    await h.go({ section: "catalog" });
    const html = h.el.innerHTML;
    expect(html).not.toContain("evil.example");
    const ph = [...h.el.querySelectorAll(".og-placeholder")].map((e) => e.textContent);
    expect(ph).toContain("SN");
  });

  it("account switch: favourites, hidden games, search and pages of A never show for B", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice"), bob: profileOf("ub", "Bob") }, installed: ["good-old-games", "vault-shards"], enabled: ["good-old-games", "vault-shards"] });
    await h.go({ section: "library" });
    const star = [...h.el.querySelectorAll<HTMLButtonElement>(".og-fav")][0];
    star.click();
    await settle();
    const hide = [...h.el.querySelectorAll<HTMLButtonElement>(".og-hide")][1];
    hide.click();
    await settle();
    libraryUi.search = "mini";
    expect(h.prefs.scope("srv1:ua").favorites).toHaveLength(1);
    expect(h.prefs.scope("srv1:ua").hidden).toHaveLength(1);
    h.backend.switchTo(B);
    await settle();
    expect(text(h.el.querySelector(".og-page-title") as HTMLElement)).toBe("Home"); // library of A closed
    expect(libraryUi.search).toBe("");
    await h.go({ section: "library" });
    expect(h.el.querySelectorAll(".og-fav.is-on")).toHaveLength(0);
    expect(h.el.querySelectorAll(".og-tile")).toHaveLength(2); // nothing hidden for B
    expect(h.prefs.scope("srv1:ub").favorites).toEqual([]);
    h.backend.switchTo(A);
    await settle();
    await h.go({ section: "library" });
    expect(h.el.querySelectorAll(".og-fav.is-on")).toHaveLength(1);
    expect(h.el.querySelectorAll(".og-tile")).toHaveLength(1);
  });

  it("a slow answer for A is never drawn after switching to B", async () => {
    const h = await open({ user: A, catalog, delayMs: 30, profiles: { alice: { ...profileOf("ua", "Alice"), display_name: "ALICE-SECRET" }, bob: profileOf("ub", "Bob") } });
    (h.view as unknown as { go(r: object): void }).go({ section: "profile" });
    await tick(5);
    h.backend.switchTo(B);
    await tick(120);
    await settle();
    expect(text(h.el)).not.toContain("ALICE-SECRET");
  });

  it("sign out from the account menu uses backend.signOut() and wipes the account's page", async () => {
    const { Menu } = await import("./helpers/fake-obsidian");
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") } });
    await h.go({ section: "profile" });
    h.el.querySelector<HTMLButtonElement>(".og-account-btn")!.click();
    const signOut = Menu.last!.items.find((i) => i.title === "Sign out")!;
    expect(signOut.warning).toBe(true);
    signOut.click!();
    await settle();
    expect(h.calls).toContain("signOut");
    expect(h.el.querySelector(".og-account-btn")).toBeNull();
    expect(text(h.el.querySelector(".og-page-title") as HTMLElement)).toBe("Home");
  });

  it("requests: Home loads the catalog and the own profile once; hidden sections load nothing", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") } });
    await h.go({ section: "library" });
    await h.go({ section: "home" });
    const counts = h.calls.reduce<Record<string, number>>((m, c) => ({ ...m, [c]: (m[c] ?? 0) + 1 }), {});
    expect(counts.catalog).toBe(1);
    expect(counts["profile:alice"]).toBe(1);
    expect(counts.friends).toBeUndefined();
    expect(counts.libraryIds).toBeUndefined();
    expect(counts.notificationSummary).toBe(1);
  });

  it("Russian: the whole shell follows the language", async () => {
    const h = await open({ user: A, catalog, profiles: { alice: profileOf("ua", "Alice") }, settings: { language: "ru" } });
    const labels = [...h.el.querySelectorAll(".og-nav-label")].map((e) => e.textContent);
    expect(labels).toContain("Библиотека");
    expect(text(h.el)).toContain("Пока нет игр");
  });

  it("themes: dark by default, light and native from settings", async () => {
    let h = await open({ user: null, catalog });
    expect(h.el.classList.contains("og-theme-dark")).toBe(true);
    h = await open({ user: null, catalog, settings: { theme: "light" } });
    expect(h.el.classList.contains("og-theme-light")).toBe(true);
    expect(h.el.classList.contains("og-theme-dark")).toBe(false);
    h = await open({ user: null, catalog, settings: { theme: "native" } });
    expect(h.el.classList.contains("og-theme-native")).toBe(true);
  });

  it("signed out: account pages show the existing sign-in form, the password is not kept", async () => {
    const h = await open({ user: null, catalog });
    await h.go({ section: "friends" });
    const pass = h.el.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(pass).not.toBeNull();
    pass.value = "hunter2";
    pass.dispatchEvent(new Event("input"));
    await h.go({ section: "catalog" });
    await h.go({ section: "auth" });
    expect(h.el.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("");
  });
});
