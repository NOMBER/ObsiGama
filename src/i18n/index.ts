// Centralized UI strings (en, ru) with automatic language selection. Pure (no Obsidian import, so every module
// and test can use it); the caller passes Obsidian's getLanguage() to setLanguage().
// Every visible hub string lives in en.ts / ru.ts; components call t("key", { param }) instead of inlining text.
import { en, type MessageKey } from "./en";
import { ru } from "./ru";

export type { MessageKey } from "./en";
export type Lang = "en" | "ru";
export type LangSetting = "auto" | Lang;

const DICTS: Record<Lang, Record<MessageKey, string>> = { en, ru };

/** Obsidian's UI language → one we have. Anything else falls back to English. */
export function detectLang(obsidianLang: string | null | undefined): Lang {
  const l = (obsidianLang ?? "").toLowerCase();
  if (l === "ru" || l.startsWith("ru-")) return "ru";
  return "en";
}

export function resolveLang(setting: string | undefined, obsidianLang?: string | null): Lang {
  if (setting === "en" || setting === "ru") return setting;
  return detectLang(obsidianLang);
}

let current: Lang = "en";

/** `obsidianLang`: Obsidian's getLanguage() (used when the setting is "auto"). */
export function setLanguage(setting: string | undefined, obsidianLang?: string | null): Lang {
  current = resolveLang(setting, obsidianLang);
  return current;
}

export function currentLang(): Lang { return current; }

export type Params = Record<string, string | number>;

function fill(s: string, params?: Params): string {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** A string in the current language ({name} placeholders filled from params). */
export function t(key: MessageKey, params?: Params, lang: Lang = current): string {
  return fill(DICTS[lang][key] ?? en[key] ?? key, params);
}

const RULES: Record<Lang, Intl.PluralRules> = { en: new Intl.PluralRules("en"), ru: new Intl.PluralRules("ru") };
/** Order of the "|"-separated forms in a plural message, per language. */
const FORMS: Record<Lang, Intl.LDMLPluralRule[]> = { en: ["one", "other"], ru: ["one", "few", "many"] };

/** A plural message: en "one|other", ru "one|few|many"; {n} is the count. */
export function tn(key: MessageKey, n: number, params?: Params, lang: Lang = current): string {
  const forms = (DICTS[lang][key] ?? en[key]).split("|");
  const cat = RULES[lang].select(n);
  let i = FORMS[lang].indexOf(cat);
  if (i < 0) i = forms.length - 1;
  return fill(forms[Math.min(i, forms.length - 1)], { n, ...params });
}

/** BCP 47 tag for Intl formatting (dates, numbers). */
export function locale(lang: Lang = current): string {
  return lang === "ru" ? "ru-RU" : "en-US";
}
