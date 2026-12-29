// The hub's auth form and account menu: nothing of one account survives into the next; email confirmation is not a sign-in.
import { describe, expect, it } from "vitest";
import { AuthForm, confirmEmailText } from "../src/auth-form";
import { accountMenu, SIGNED_OUT_NOTICE, tabAfterAccountChange } from "../src/account-menu";
import { randomBytes } from "node:crypto";
// Test-only value typed into the form, generated per run: no password literal in the repository (GitGuardian incident 42890899).
const TYPED_PW = randomBytes(12).toString("hex");

function typed(f: AuthForm): AuthForm {
  f.setMode("signup");
  f.email = "alice@x.test";
  f.username = "alice";
  f.password = TYPED_PW;
  f.msg = "Invalid login credentials";
  return f;
}
const empty = (f: AuthForm) => expect([f.email, f.password, f.username, f.msg, f.mode, f.ok, f.pendingConfirm]).toEqual(["", "", "", "", "signin", false, null]);

describe("AuthForm: nothing typed for one account is kept for the next", () => {
  it("sign-out (account → none) wipes email, nickname, message and the password", () => {
    const f = new AuthForm();
    f.sync("srv:alice");
    typed(f);
    expect(f.sync(null)).toBe(true);
    empty(f);
  });

  it("A → B directly, and A → none → B, each reset the form", () => {
    const f = new AuthForm();
    f.sync("srv:a");
    typed(f);
    expect(f.sync("srv:b")).toBe(true);
    empty(f);
    typed(f);
    f.sync(null); empty(f);
    typed(f);
    f.sync("srv:b"); empty(f);
  });

  it("the same account (other status fields changed) keeps what the player is typing", () => {
    const f = new AuthForm();
    f.sync(null);
    f.email = "x@y.test";
    f.password = "typing";
    expect(f.sync(null)).toBe(false);
    expect(f.password).toBe("typing");
  });

  it("the password is dropped when the form is left, after a sign-up, and when the hub closes", () => {
    const f = typed(new AuthForm());
    f.clearSecret();
    expect(f.password).toBe("");
    expect(f.email).toBe("alice@x.test"); // the rest may stay while the player is still on the form
    typed(f).signedUp("confirm-email", "alice@x.test");
    expect(f.password).toBe("");
    typed(f).reset();
    empty(f);
  });
});

describe("AuthForm: sign-up that needs email confirmation", () => {
  it("is not a sign-in: the form goes back to sign-in with the email kept, no password, and a pending notice", () => {
    const f = typed(new AuthForm());
    f.signedUp("confirm-email", "alice@x.test");
    expect(f).toMatchObject({ mode: "signin", email: "alice@x.test", password: "", username: "", pendingConfirm: "alice@x.test" });
    expect(confirmEmailText("alice@x.test")).toMatch(/not signed in yet/);
    expect(confirmEmailText("alice@x.test")).toContain("alice@x.test");
  });

  it("the notice goes away once the account changes (signed in)", () => {
    const f = new AuthForm();
    f.sync(null);
    f.signedUp("confirm-email", "a@x.test");
    f.sync("srv:a");
    expect(f.pendingConfirm).toBeNull();
  });

  it("a sign-up that signed in resets the form", () => {
    const f = typed(new AuthForm());
    f.signedUp("signed-in", "alice@x.test");
    empty(f);
  });

  it("an error keeps the form for another try but never shows as success", () => {
    const f = typed(new AuthForm());
    f.failed("This email is already registered. Sign in instead.");
    expect(f).toMatchObject({ ok: false, msg: "This email is already registered. Sign in instead." });
  });
});

describe("account menu", () => {
  it("offers Sign out and Switch account, names the account, and has the sign-out entry styled as a warning", () => {
    const m = accountMenu("alice");
    expect(m.map((i) => i.id)).toEqual(["who", "profile", "switch", "sign-out"]);
    expect(m[0]).toMatchObject({ title: "Signed in as @alice", disabled: true });
    expect(m.find((i) => i.id === "sign-out")).toMatchObject({ title: "Sign out", warning: true });
    expect(m.find((i) => i.id === "switch")?.separatorBefore).toBe(true);
  });

  it("the sign-out notice says saves and games stay and results wait on the device", () => {
    expect(SIGNED_OUT_NOTICE).toMatch(/untouched/);
    expect(SIGNED_OUT_NOTICE).toMatch(/stay on this device/);
  });

  it("pages that belong to an account never stay open for another one", () => {
    for (const t of ["library", "friends", "profile"]) expect(tabAfterAccountChange(t, false)).toBe("catalog");
    expect(tabAfterAccountChange("auth", true)).toBe("catalog");
    expect(tabAfterAccountChange("auth", false)).toBe("auth");
    expect(tabAfterAccountChange("catalog", true)).toBe("catalog");
    expect(tabAfterAccountChange("game", false)).toBe("game");
  });
});
