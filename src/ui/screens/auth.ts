// Sign in / create account: the Stage I form state (src/auth-form.ts) and Backend.signIn / signUp. No second auth
// system: this screen only draws the existing form. The password lives only while it is typed.
import { PLATFORM_NAME } from "../../brand";
import { AuthForm, confirmEmailText } from "../../auth-form";
import { t } from "../../i18n";
import { banner, button, segmented } from "../components";
import type { HubCtx } from "../context";

export function renderAuth(el: HTMLElement, ctx: HubCtx, f: AuthForm): void {
  const box = el.createDiv({ cls: "og-card og-auth" });
  box.createEl("h1", { cls: "og-auth-title", text: t("auth.title", { brand: PLATFORM_NAME }) });
  box.createDiv({ cls: "og-muted", text: t("auth.why") });
  if (f.pendingConfirm) banner(box, "info", confirmEmailText(f.pendingConfirm));
  const modes = box.createDiv();
  const form = box.createEl("form", { cls: "og-form", attr: { novalidate: "" } });
  const draw = () => {
    modes.empty();
    segmented(modes, t("auth.title", { brand: PLATFORM_NAME }), [
      { value: "signin", label: t("auth.signIn") }, { value: "signup", label: t("auth.create") },
    ], f.mode, (m) => { f.setMode(m); draw(); }, "og-tabs");
    form.empty();
    const field = (label: string) => form.createEl("label", { cls: "og-field" }).createSpan({ cls: "og-label", text: label }).parentElement!;
    const email = field(t("auth.email")).createEl("input", { type: "email", cls: "og-input", attr: { autocomplete: "username", required: "" } });
    email.value = f.email;
    email.addEventListener("input", () => { f.email = email.value; });
    let user: HTMLInputElement | null = null;
    if (f.mode === "signup") {
      user = field(t("auth.nickname")).createEl("input", { type: "text", cls: "og-input", attr: { autocomplete: "off", placeholder: t("auth.nickRule") } });
      user.value = f.username;
      user.addEventListener("input", () => { f.username = user!.value; });
    }
    const pass = field(t("auth.password")).createEl("input", {
      type: "password", cls: "og-input",
      attr: { autocomplete: f.mode === "signup" ? "new-password" : "current-password", placeholder: t("auth.passwordRule") },
    });
    pass.value = f.password;
    pass.addEventListener("input", () => { f.password = pass.value; });
    const msg = form.createDiv({ cls: f.ok ? "og-ok" : "og-muted", attr: { "aria-live": "polite" } });
    if (f.msg) msg.setText(f.msg);
    const run = async (fn: () => Promise<void>) => {
      f.ok = false;
      msg.className = "og-muted";
      msg.setText("…");
      try { await fn(); } catch (e) { f.failed((e as Error)?.message ?? String(e)); msg.setText(f.msg); }
    };
    const submit = f.mode === "signin"
      ? () => run(async () => {
        await ctx.backend.signIn(email.value.trim(), pass.value);
        f.clearSecret(); // the status change that follows resets the whole form; this covers a slow one
        pass.value = "";
      })
      : () => run(async () => {
        const u = user!.value.trim();
        if (!/^[A-Za-z0-9_]{3,20}$/.test(u)) throw new Error(t("auth.nickRule"));
        const addr = email.value.trim();
        const r = await ctx.backend.signUp(addr, pass.value, u);
        f.signedUp(r, addr);
        // "confirm-email": nobody is signed in; draw the form again with the notice and without the password
        if (r === "confirm-email") ctx.rerender();
      });
    form.onsubmit = (ev) => { ev.preventDefault(); void submit(); };
    const row = form.createDiv({ cls: "og-row-inline" });
    const go = button(row, { text: f.mode === "signin" ? t("auth.signIn") : t("auth.create"), cta: true });
    go.setAttribute("type", "submit");
  };
  draw();
}
