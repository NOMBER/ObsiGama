import { describe, expect, it } from "vitest";
import { HOME, layoutFor, navKeyTarget, navSectionOf, needsAccount, routeAfterAccountChange, Router } from "../src/ui/route";

describe("hub routes", () => {
  it("account pages need an account; other players' profiles and games do not", () => {
    expect(needsAccount({ section: "friends" })).toBe(true);
    expect(needsAccount({ section: "notifications" })).toBe(true);
    expect(needsAccount({ section: "profile" })).toBe(true);
    expect(needsAccount({ section: "profile", profileName: "ada" })).toBe(false);
    expect(needsAccount({ section: "library" })).toBe(false);
    expect(needsAccount({ section: "game", gameId: "x" })).toBe(false);
  });

  it("an account change never leaves the previous account's pages open", () => {
    for (const s of ["library", "friends", "notifications", "profile"] as const) {
      expect(routeAfterAccountChange({ section: s }, true)).toEqual(HOME);
      expect(routeAfterAccountChange({ section: s, profileName: "ada" }, false)).toEqual(HOME);
    }
    expect(routeAfterAccountChange({ section: "auth" }, true)).toEqual(HOME);
    expect(routeAfterAccountChange({ section: "auth" }, false)).toEqual({ section: "auth" });
    expect(routeAfterAccountChange({ section: "game", gameId: "g", gameTab: "reviews" }, true)).toEqual({ section: "game", gameId: "g", gameTab: "about" });
    expect(routeAfterAccountChange({ section: "catalog" }, false)).toEqual({ section: "catalog" });
  });

  it("highlights the right nav item", () => {
    expect(navSectionOf({ section: "game", gameId: "g" })).toBe("catalog");
    expect(navSectionOf({ section: "profile", profileName: "ada" })).toBe("friends");
    expect(navSectionOf({ section: "profile" })).toBe("profile");
    expect(navSectionOf({ section: "auth" })).toBeNull();
  });

  it("Router keeps a back stack and drops it on an account change", () => {
    const r = new Router();
    r.go({ section: "library" });
    r.go({ section: "game", gameId: "a" });
    r.go({ section: "game", gameId: "a" }); // same route: no new entry
    expect(r.canGoBack()).toBe(true);
    expect(r.back()).toEqual({ section: "library" });
    expect(r.back()).toEqual(HOME);
    expect(r.back()).toEqual(HOME);
    r.go({ section: "friends" });
    r.reset(HOME);
    expect(r.canGoBack()).toBe(false);
  });

  it("chooses the layout from the pane width", () => {
    expect(layoutFor(1200)).toBe("wide");
    expect(layoutFor(700)).toBe("medium");
    expect(layoutFor(400)).toBe("compact");
    expect(layoutFor(0)).toBe("wide"); // not measured yet
  });

  it("moves focus through the navigation with arrows, Home and End", () => {
    expect(navKeyTarget("ArrowDown", 0, 6, false)).toBe(1);
    expect(navKeyTarget("ArrowUp", 0, 6, false)).toBe(5);
    expect(navKeyTarget("ArrowRight", 5, 6, true)).toBe(0);
    expect(navKeyTarget("ArrowDown", 2, 6, true)).toBeNull();
    expect(navKeyTarget("Home", 3, 6, false)).toBe(0);
    expect(navKeyTarget("End", 3, 6, false)).toBe(5);
    expect(navKeyTarget("a", 3, 6, false)).toBeNull();
  });
});
