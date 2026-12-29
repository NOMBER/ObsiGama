import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ App: class {}, Modal: class {}, Setting: class {}, requestUrl: () => { throw new Error("network used"); } }));

import { consentChoices, linkNeedsDialog, unassignedCount } from "../src/platform-api";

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

describe("IV-A.6: connecting is not importing", () => {
  it("connect: import checkbox off; unassigned ticked only on the device's first connection", () => {
    expect(consentChoices({ importable: { stats: 3, best: 1, achievements: 2 } })).toMatchObject({ importOnly: false, importable: 6, importDefault: false });
    expect(consentChoices({ unassigned: 2 })).toMatchObject({ unassigned: 2, assignDefault: true });
    // linked to another account before (account switch): nothing is added by default
    expect(consentChoices({ importLocal: true, unassigned: 2, importable: { stats: 1, best: 0, achievements: 0 } }))
      .toMatchObject({ otherAccount: true, importDefault: false, assignDefault: false });
  });
  it("'Add to @user' ticks the unassigned results; 'Import local progress' is its own dialog", () => {
    expect(consentChoices({ intent: "assign", importLocal: true, unassigned: 4 })).toMatchObject({ assignDefault: true, importDefault: false });
    expect(consentChoices({ intent: "import", importLocal: true, unassigned: 4, importable: { stats: 1, best: 1, achievements: 1 } }))
      .toMatchObject({ importOnly: true, importDefault: true, unassigned: 0, otherAccount: false });
    expect(linkNeedsDialog({ intent: "import" }, true)).toBe(true);
  });
  it("sanitises the importable counts", () => {
    expect(consentChoices({ importable: { stats: -5, best: Number.NaN, achievements: 1.9 } as any }).importable).toBe(1);
    expect(consentChoices({ importable: "x" as any }).importable).toBe(0);
  });
});
