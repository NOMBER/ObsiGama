// Hub navigation as plain data: which section is open, its parameters, and the back stack. Pure, unit-tested.

export type Section = "home" | "news" | "library" | "catalog" | "friends" | "profile" | "notifications" | "game" | "auth";
export type GameTab = "about" | "updates" | "achievements" | "leaderboards" | "reviews";

export interface Route {
  section: Section;
  /** profile: another player's nickname; null = me */
  profileName?: string | null;
  /** game page */
  gameId?: string | null;
  gameTab?: GameTab;
}

export const HOME: Route = { section: "home" };

/** Sections in the left navigation, top to bottom. */
export const NAV_SECTIONS: readonly Section[] = ["home", "news", "library", "catalog", "friends", "notifications", "profile"];

/** Pages that exist only for a signed-in account (they show the sign-in form otherwise). */
export function needsAccount(r: Route): boolean {
  return r.section === "friends" || r.section === "notifications" || (r.section === "profile" && !r.profileName);
}

/** Which nav item is highlighted for a route. */
export function navSectionOf(r: Route): Section | null {
  if (r.section === "game") return "catalog";
  if (r.section === "profile" && r.profileName) return "friends";
  if (r.section === "auth") return null;
  return r.section;
}

export function sameRoute(a: Route, b: Route): boolean {
  return a.section === b.section && (a.profileName ?? null) === (b.profileName ?? null)
    && (a.gameId ?? null) === (b.gameId ?? null) && (a.gameTab ?? "about") === (b.gameTab ?? "about");
}

/**
 * After a sign-out / sign-in / account or server switch nothing of the previous account stays on screen:
 * account pages and other players' profiles (their visibility depends on who looks) go back to Home.
 * A game page and the catalog are public and stay.
 */
export function routeAfterAccountChange(r: Route, signedIn: boolean): Route {
  if (r.section === "library" || r.section === "friends" || r.section === "notifications" || r.section === "profile") return HOME;
  if (r.section === "auth" && signedIn) return HOME;
  if (r.section === "game") return { section: "game", gameId: r.gameId ?? null, gameTab: "about" };
  return r;
}

export class Router {
  private stack: Route[] = [];
  current: Route = HOME;

  go(next: Route): void {
    if (sameRoute(next, this.current)) { this.current = next; return; }
    this.stack.push(this.current);
    if (this.stack.length > 30) this.stack.shift();
    this.current = next;
  }

  /** Replace without a history entry (sub-tabs, account change). */
  replace(next: Route): void {
    this.current = next;
  }

  canGoBack(): boolean { return this.stack.length > 0; }

  back(): Route {
    this.current = this.stack.pop() ?? HOME;
    return this.current;
  }

  /** Account change: the back stack may hold the previous account's pages; it is dropped. */
  reset(next: Route): void {
    this.stack = [];
    this.current = next;
  }
}

/** Width of the hub pane → layout: full nav, icon rail, or a top bar for narrow panes / phones. */
export type LayoutSize = "wide" | "medium" | "compact";

export function layoutFor(width: number): LayoutSize {
  if (width > 0 && width < 560) return "compact";
  if (width > 0 && width < 860) return "medium";
  return "wide";
}

/** Roving focus in a list of nav items: arrow keys, Home and End. Returns the new index or null. */
export function navKeyTarget(key: string, index: number, count: number, horizontal: boolean): number | null {
  if (count <= 0) return null;
  const next = horizontal ? "ArrowRight" : "ArrowDown";
  const prev = horizontal ? "ArrowLeft" : "ArrowUp";
  if (key === next) return (index + 1) % count;
  if (key === prev) return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
