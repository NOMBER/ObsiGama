import { describe, expect, it } from "vitest";
import { detectLang, locale, resolveLang, setLanguage, t, tn } from "../src/i18n";
import { en } from "../src/i18n/en";
import { ru } from "../src/i18n/ru";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n dictionaries", () => {
  it("ru has exactly the keys of en, none empty", () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(ru)) expect(v, k).not.toBe("");
  });

  it("every translation keeps the same placeholders", () => {
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      const enP = [...new Set(placeholders(en[k]))];
      const ruP = [...new Set(placeholders(ru[k]))];
      expect(ruP, k).toEqual(enP);
    }
  });

  it("plural messages have 2 forms in en and 3 in ru", () => {
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      if (!en[k].includes("|")) continue;
      expect(en[k].split("|"), k).toHaveLength(2);
      expect(ru[k].split("|"), k).toHaveLength(3);
    }
  });
});

describe("language selection", () => {
  it("follows Obsidian's language unless the player picked one", () => {
    expect(detectLang("ru")).toBe("ru");
    expect(detectLang("ru-RU")).toBe("ru");
    expect(detectLang("de")).toBe("en");
    expect(detectLang(undefined)).toBe("en");
    expect(resolveLang("auto", "ru")).toBe("ru");
    expect(resolveLang("en", "ru")).toBe("en");
    expect(resolveLang("ru", "en")).toBe("ru");
    expect(resolveLang("xx", "fr")).toBe("en");
  });

  it("fills placeholders and picks plural forms", () => {
    expect(t("account.signedInAs", { name: "alice" }, "en")).toBe("Signed in as @alice");
    expect(t("account.signedInAs", { name: "alice" }, "ru")).toBe("Вы вошли как @alice");
    expect(tn("lib.shown", 1, undefined, "en")).toBe("1 game");
    expect(tn("lib.shown", 5, undefined, "en")).toBe("5 games");
    expect(tn("lib.shown", 1, undefined, "ru")).toBe("1 игра");
    expect(tn("lib.shown", 3, undefined, "ru")).toBe("3 игры");
    expect(tn("lib.shown", 5, undefined, "ru")).toBe("5 игр");
    expect(tn("lib.shown", 21, undefined, "ru")).toBe("21 игра");
    expect(tn("lib.shown", 111, undefined, "ru")).toBe("111 игр");
  });

  it("setLanguage switches the default language of t()", () => {
    setLanguage("ru");
    expect(t("nav.library")).toBe("Библиотека");
    expect(locale()).toBe("ru-RU");
    setLanguage("auto", "en");
    expect(t("nav.library")).toBe("Library");
  });
});
