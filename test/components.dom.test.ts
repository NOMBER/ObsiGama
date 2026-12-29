// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { installObsidianDom } from "./helpers/obsidian-dom";
import { button, gameArt, hueOf, initials, picture, progressBar, searchField, segmented } from "../src/ui/components";

installObsidianDom(window);
const gate = (u: string | null | undefined) => (u && u.startsWith("https://trusted/") ? u : null);

describe("components", () => {
  it("icon-only buttons have an accessible name", () => {
    const b = button(document.body.createDiv(), { icon: "star", label: "Add to favorites" });
    expect(b.getAttribute("aria-label")).toBe("Add to favorites");
    expect(b.getAttribute("type")).toBe("button");
    expect(b.classList.contains("og-icon-btn")).toBe(true);
  });

  it("an async click handler that fails does not throw out of the event", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const b = button(document.body.createDiv(), { text: "x", onClick: async () => { throw new Error("boom"); } });
    b.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("images: untrusted or missing → placeholder; a broken image is replaced by one", () => {
    const p = document.body.createDiv();
    const ph = picture(p, "https://evil/x.png", "Star Notes", "og-row-img", gate, "star-notes");
    expect(ph.tagName).toBe("DIV");
    expect(ph.textContent).toBe("SN");
    expect(ph.className).toContain(`og-hue-${hueOf("star-notes")}`);
    const img = picture(p, "https://trusted/a.webp", "Alpha", "og-row-img", gate) as HTMLImageElement;
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("loading")).toBe("lazy");
    img.dispatchEvent(new Event("error"));
    expect(p.querySelector("img")).toBeNull();
    expect(p.querySelectorAll(".og-placeholder")).toHaveLength(2);
    expect(gameArt(p, { id: "x", name: "x", icon_url: null }, "c", gate).classList.contains("og-placeholder")).toBe(true);
  });

  it("initials and hues are stable", () => {
    expect(initials("Mini Old Games")).toBe("MO");
    expect(initials("HELLVAULT")).toBe("HE");
    expect(initials("")).toBe("?");
    expect(hueOf("abc")).toBe(hueOf("abc"));
    expect(hueOf("abc")).toBeGreaterThanOrEqual(0);
    expect(hueOf("abc")).toBeLessThan(8);
  });

  it("segmented control: radios with aria-checked, arrow keys select the next option", () => {
    const seen: string[] = [];
    const g = segmented(document.body.createDiv(), "Filter", [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }], "a", (v) => seen.push(v));
    const btns = [...g.querySelectorAll<HTMLButtonElement>("button")];
    expect(g.getAttribute("role")).toBe("radiogroup");
    expect(btns.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(btns.map((b) => b.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);
    btns[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(seen).toEqual(["c"]);
    btns[2].click();
    expect(seen).toEqual(["c", "c"]);
  });

  it("search: Escape clears, Enter fires at once", () => {
    const seen: string[] = [];
    const input = searchField(document.body.createDiv(), { value: "abc", placeholder: "p", label: "Search", onInput: (q) => seen.push(q) });
    expect(input.getAttribute("aria-label")).toBe("Search");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(input.value).toBe("");
    input.value = "x";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(seen).toEqual(["", "x"]);
  });

  it("progress bar exposes its value to assistive tech", () => {
    const p = progressBar(document.body.createDiv(), 3, 12)!;
    expect(p.getAttribute("role")).toBe("progressbar");
    expect(p.getAttribute("aria-valuenow")).toBe("3");
    expect(p.getAttribute("aria-valuemax")).toBe("12");
    expect(progressBar(document.body.createDiv(), 0, 0)).toBeNull();
  });
});
