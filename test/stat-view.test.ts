// QA pass: per-game statistics. Names from the manifest when known, raw keys otherwise, nothing dropped or invented.
import { describe, expect, it } from "vitest";
import { formatStat, splitStats, statEntries } from "../src/ui/stat-view";

describe("statEntries", () => {
  const stats = { "snake.best": 84, "snake.runs": 40, notes: "", playtime_ms: 3_600_000, runs: 5, "an_extremely_long_statistic_name": 1, "tetris.best": 12040, x1: 1, x2: 2, x3: 3, x4: 4, x5: 5, x6: 6 };
  const names = new Map([["snake.best", "Snake: best score"], ["snake.runs", "Snake: games played"]]);

  it("keeps every stat (the old card showed only 6), best scores first", () => {
    const e = statEntries({ best_floor: 9 }, stats, names, { runs: 5, playtime_ms: 3_600_000 });
    // runs / playtime_ms are dropped only because the card shows them already with the same value
    expect(e.map((x) => x.key).sort()).toEqual(Object.keys(stats).filter((k) => k !== "runs" && k !== "playtime_ms").concat("best_floor").sort());
    expect(e[0].key).toBe("best_floor");
    expect(e.slice(1, 3).map((x) => x.key)).toEqual(["snake.best", "tetris.best"]);
  });

  it("labels: manifest names, else a readable raw key; a different runs value is kept", () => {
    const e = statEntries(null, { ...stats, runs: 7 }, names, { runs: 5 });
    expect(e.find((x) => x.key === "snake.best")!.label).toBe("Snake: best score");
    expect(e.find((x) => x.key === "an_extremely_long_statistic_name")!.label).toBe("An extremely long statistic name");
    expect(e.find((x) => x.key === "runs")!.value).toBe("7");
  });

  it("values are formatted, not invented: empty → —, *_ms → duration, numbers grouped", () => {
    expect(formatStat("notes", "")).toEqual({ value: "—", empty: true });
    expect(formatStat("x", null)).toEqual({ value: "—", empty: true });
    expect(formatStat("best_time_ms", 90_000).value).not.toBe("90000");
    expect(formatStat("tetris.best", 12040).value).toMatch(/12.040/);
    expect(formatStat("name", "Ada").value).toBe("Ada");
  });

  it("splitStats: the first non-empty entries go to the grid, the rest (empty included) to More", () => {
    const e = statEntries(null, { a: "", b: 1, c: 2, d: 3, e: 4, f: 5 }, undefined);
    const { key, rest } = splitStats(e, 4);
    expect(key.map((x) => x.key)).toEqual(["b", "c", "d", "e"]);
    expect(rest.map((x) => x.key).sort()).toEqual(["a", "f"]);
    expect(key.length + rest.length).toBe(e.length);
  });
});
