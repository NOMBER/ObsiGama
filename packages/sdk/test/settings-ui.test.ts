import { describe, expect, it } from "vitest";
import { statusText } from "../src/settings-ui";
import type { SyncStatus } from "../src/client";

const base: SyncStatus = { state: "synced", pending: 0, unassigned: 0, lastSyncAt: null, lastError: null, platformName: "ObsiGama", username: "neo" };

describe("status text", () => {
  it("mentions results that belong to no account", () => {
    expect(statusText({ ...base, unassigned: 3 })).toBe("Synced · as @neo · 3 not assigned to an account");
    expect(statusText({ ...base, unassigned: 3 }, "ru")).toContain("без аккаунта: 3");
    expect(statusText(base)).toBe("Synced · as @neo");
  });
});
