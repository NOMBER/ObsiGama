// The account menu behind the nickname in the hub header, and what the hub shows after an account change.
import { t } from "./i18n";
import { en } from "./i18n/en";

export type AccountAction = "profile" | "switch" | "sign-out";

export interface AccountMenuItem {
  id: AccountAction | "who";
  title: string;
  icon?: string;
  /** a label, not a button */
  disabled?: boolean;
  /** red "destructive-looking" item */
  warning?: boolean;
  /** a separator goes before this item */
  separatorBefore?: boolean;
}

export function accountMenu(username: string | null): AccountMenuItem[] {
  return [
    { id: "who", title: username ? t("account.signedInAs", { name: username }) : t("account.signedIn"), disabled: true },
    { id: "profile", title: t("account.profile"), icon: "user" },
    { id: "switch", title: t("account.switch"), icon: "users", separatorBefore: true },
    { id: "sign-out", title: t("account.signOut"), icon: "log-out", warning: true },
  ];
}

/** English text (tests); the hub shows signedOutNotice() in the current language. */
export const SIGNED_OUT_NOTICE = en["account.signedOut"];

export function signedOutNotice(): string {
  return t("account.signedOut");
}

/** Pages that belong to an account (or show account-specific state) never stay open for another account. */
export function tabAfterAccountChange<T extends string>(tab: T, signedIn: boolean): T | "catalog" {
  if (tab === "library" || tab === "friends" || tab === "profile") return "catalog";
  if (signedIn && tab === "auth") return "catalog";
  return tab;
}
