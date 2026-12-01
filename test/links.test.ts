import { describe, expect, it } from "vitest";
import { addLink, findLink, linkKey, parseLinkKey, removeLink } from "../src/links";
import type { LinkedGame } from "../src/settings";

describe("game links per server and account", () => {
  it("moves a 1.1 link of the same user to the new key", () => {
    const links: Record<string, LinkedGame> = { "vault-shards": { userId: "u1", name: "HELLVAULT", linkedAt: 1 } };
    expect(findLink(links, "srvA:u1", "u1", "vault-shards")).toEqual({ linked: true, migrated: true });
    expect(Object.keys(links)).toEqual([linkKey("srvA:u1", "vault-shards")]);
    expect(links["srvA:u1::vault-shards"]).toMatchObject({ userId: "u1", accountKey: "srvA:u1", gameId: "vault-shards", name: "HELLVAULT" });
    expect(findLink(links, "srvA:u1", "u1", "vault-shards")).toEqual({ linked: true, migrated: false });
  });

  it("never treats a link as valid for another account or another server", () => {
    const links: Record<string, LinkedGame> = { "vault-shards": { userId: "u1", name: "H", linkedAt: 1 } };
    expect(findLink(links, "srvA:u2", "u2", "vault-shards").linked).toBe(false);
    addLink(links, "srvA:u1", "u1", "good-old-games", "Mini", 2);
    expect(findLink(links, "srvB:u1", "u1", "good-old-games").linked).toBe(false);
    expect(findLink(links, "srvA:u1", "u1", "good-old-games").linked).toBe(true);
  });

  it("removes only the current account's link", () => {
    const links: Record<string, LinkedGame> = {};
    addLink(links, "srvA:u1", "u1", "g", "G", 1);
    addLink(links, "srvA:u2", "u2", "g", "G", 1);
    removeLink(links, "srvA:u1", "u1", "g");
    expect(Object.keys(links)).toEqual(["srvA:u2::g"]);
  });

  it("parses keys of both formats", () => {
    expect(parseLinkKey("abc:u1::vault-shards")).toEqual({ accountKey: "abc:u1", gameId: "vault-shards" });
    expect(parseLinkKey("vault-shards")).toEqual({ accountKey: null, gameId: "vault-shards" });
  });
});
