import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MANIFEST_FLAG_LABELS } from "../src/ui/known-stat-labels";
import { statEntries } from "../src/ui/stat-view";

describe("D: stat labels come only from the games' own manifests", () => {
  it("the flag table matches examples/*/obsigama-manifest.json (no invented text)", () => {
    const derived: Record<string, Record<string, string>> = {};
    for (const g of ["hellvault", "mini-old-games"]) {
      const m = JSON.parse(readFileSync(`examples/${g}/obsigama-manifest.json`, "utf8"));
      for (const s of m.stats) {
        if (s.name) continue;
        const a = (m.achievements ?? []).filter((x: { rule?: { stat?: string } }) => x.rule?.stat === s.id);
        if (a.length === 1) (derived[m.gameId] ??= {})[s.id] = a[0].name;
      }
    }
    expect(MANIFEST_FLAG_LABELS).toEqual(derived);
  });
  it("'Got laser' / 'Nodmg shard' get HELLVAULT's own names; server names still win; other games keep the readable key", () => {
    const e = statEntries(null, { got_laser: 1, nodmg_shard: 0, kills: 5 }, undefined, {}, "hellvault");
    expect(e.find((x) => x.key === "got_laser")!.label).toBe("Связанный");
    expect(e.find((x) => x.key === "nodmg_shard")!.label).toBe("Без единой правки");
    expect(statEntries(null, { got_laser: 1 }, new Map([["got_laser", "Laser"]]), {}, "hellvault")[0].label).toBe("Laser");
    expect(statEntries(null, { got_laser: 1 }, undefined, {}, "other")[0].label).toBe("Got laser");
  });
});
