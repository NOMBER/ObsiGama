import { describe, expect, it } from "vitest";
import { installUrl, resolveLaunchCommand, storePluginUri } from "../src/plugin-host";

describe("plugin install and launch helpers", () => {
  it("builds the community-plugin URI", () => {
    expect(storePluginUri("good-old-games")).toBe("obsidian://show-plugin?id=good-old-games");
    expect(storePluginUri("a b")).toBe("obsidian://show-plugin?id=a%20b");
  });

  it("uses the store when in_store, otherwise the GitHub repo", () => {
    expect(installUrl("vault-shards", true, "https://github.com/NOMBER/HELLVAULT")).toBe("obsidian://show-plugin?id=vault-shards");
    expect(installUrl("other", false, "https://github.com/NOMBER/X")).toBe("https://github.com/NOMBER/X");
    expect(installUrl("other", false, null)).toBe("obsidian://show-plugin?id=other");
  });

  it("resolves launch_command with or without the plugin prefix", () => {
    const ids = ["vault-shards:open", "vault-shards:export-codex"];
    expect(resolveLaunchCommand("vault-shards", "open", ids)).toBe("vault-shards:open");
    expect(resolveLaunchCommand("vault-shards", "vault-shards:open", ids)).toBe("vault-shards:open");
    expect(resolveLaunchCommand("vault-shards", "missing", ids)).toBe("vault-shards:open");
    expect(resolveLaunchCommand("good-old-games", "good-old-games:open-hub", ["good-old-games:open-hub", "good-old-games:play-snake"])).toBe("good-old-games:open-hub");
  });

  it("never runs another plugin's command or an arbitrary first command", () => {
    const ids = ["x:reset-progress", "x:delete-save", "other:open", "editor:delete-file", "x"];
    expect(resolveLaunchCommand("x", "other:open", ids)).toBe(null);
    expect(resolveLaunchCommand("x", "editor:delete-file", ids)).toBe(null);
    expect(resolveLaunchCommand("x", null, ids)).toBe(null);
    expect(resolveLaunchCommand("x", "x:", ids)).toBe(null);
    expect(resolveLaunchCommand("", "open", ["open"])).toBe(null);
    // a plugin id that is a prefix of another must not match it
    expect(resolveLaunchCommand("vault", null, ["vault-shards:open"])).toBe(null);
  });

  it("falls back only to well-known start commands, in order", () => {
    expect(resolveLaunchCommand("good-old-games", null, [
      "good-old-games:close-popup",
      "good-old-games:open-hub",
      "good-old-games:play-snake",
    ])).toBe("good-old-games:open-hub");
    expect(resolveLaunchCommand("x", null, ["x:start", "x:play"])).toBe("x:play");
    expect(resolveLaunchCommand("x", null, ["x:stats", "x:help"])).toBe(null);
    expect(resolveLaunchCommand("x", "x:nope", [])).toBe(null);
  });
});
