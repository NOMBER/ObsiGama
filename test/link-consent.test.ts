import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ App: class {}, Modal: class {}, Setting: class {}, requestUrl: () => { throw new Error("network used"); } }));

import { linkNeedsDialog, unassignedCount } from "../src/platform-api";

describe("consent dialog rule", () => {
  it("a game already allowed for this account with nothing new is not asked again", () => {
    expect(linkNeedsDialog({}, true)).toBe(false);
  });
  it("asks when not allowed yet, when importing another account's progress, or when unassigned results would be added", () => {
    expect(linkNeedsDialog({}, false)).toBe(true);
    expect(linkNeedsDialog({ importLocal: true }, true)).toBe(true);
    expect(linkNeedsDialog({ unassigned: 3 }, true)).toBe(true);
  });
  it("sanitises the count a game sends", () => {
    expect(unassignedCount({ unassigned: -1 })).toBe(0);
    expect(unassignedCount({ unassigned: Number.NaN })).toBe(0);
    expect(unassignedCount({ unassigned: 2.7 })).toBe(2);
    expect(linkNeedsDialog({ unassigned: 0 }, true)).toBe(false);
  });
});
