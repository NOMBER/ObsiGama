import { describe, expect, it } from "vitest";
import { RIBBON_ICON } from "../src/brand";
import { RIBBON_ICON_ID, RIBBON_ICON_SVG } from "../src/ribbon-icon";

describe("ribbon icon", () => {
  it("is the registered obsigama-ribbon, not a generic Lucide icon", () => {
    expect(RIBBON_ICON).toBe("obsigama-ribbon");
    expect(RIBBON_ICON_ID).toBe(RIBBON_ICON);
  });
  it("is one color (currentColor only), no <svg> wrapper, no scripts or external references, fits 0..100", () => {
    expect(RIBBON_ICON_SVG).not.toMatch(/<svg|<script|href|url\(|on[a-z]+=/i);
    const colors = [...RIBBON_ICON_SVG.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]).filter((c) => c !== "none");
    expect(new Set(colors)).toEqual(new Set(["currentColor"]));
    for (const n of RIBBON_ICON_SVG.match(/-?\d+(\.\d+)?/g)!.map(Number)) expect(n >= 0 && n <= 100).toBe(true);
  });
});
