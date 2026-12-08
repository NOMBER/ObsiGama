// The account menu behind the nickname in the hub header, and what the hub shows after an account change.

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
    { id: "who", title: username ? `Signed in as @${username}` : "Signed in", disabled: true },
    { id: "profile", title: "My profile", icon: "user" },
    { id: "switch", title: "Switch account (sign out, then sign in)", icon: "users", separatorBefore: true },
    { id: "sign-out", title: "Sign out", icon: "log-out", warning: true },
  ];
}

export const SIGNED_OUT_NOTICE =
  "Signed out. Your games and their saves are untouched; results you play now stay on this device until you sign in.";

/** Pages that belong to an account (or show account-specific state) never stay open for another account. */
export function tabAfterAccountChange<T extends string>(tab: T, signedIn: boolean): T | "catalog" {
  if (tab === "library" || tab === "friends" || tab === "profile") return "catalog";
  if (signedIn && tab === "auth") return "catalog";
  return tab;
}
