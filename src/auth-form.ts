// State of the hub's sign-in / create-account form, kept out of the view so its rules can be tested:
// - nothing typed for one account survives into the next one (email, nickname, password are dropped on every
//   account change and when the hub closes);
// - the password is dropped after every sign-up / sign-in attempt that is finished, and when the form is left;
// - a sign-up that needs email confirmation never looks like a sign-in.

export type AuthMode = "signin" | "signup";
export type SignUpResult = "signed-in" | "confirm-email";

export class AuthForm {
  mode: AuthMode = "signin";
  email = "";
  password = "";
  username = "";
  msg = "";
  ok = false;
  /** The address a confirmation email was sent to, until the player signs in (or the account changes). */
  pendingConfirm: string | null = null;
  private key: string | null = null;

  setMode(m: AuthMode): void {
    this.mode = m;
    this.msg = "";
    this.ok = false;
  }

  /** The password lives only while the player is typing it. */
  clearSecret(): void {
    this.password = "";
  }

  /** Everything: used after sign-out, an account switch and when the hub closes. */
  reset(): void {
    this.mode = "signin";
    this.email = "";
    this.password = "";
    this.username = "";
    this.msg = "";
    this.ok = false;
    this.pendingConfirm = null;
  }

  /** Call with the current account key on every status change. True (and a full reset) when the account changed. */
  sync(accountKey: string | null | undefined): boolean {
    const next = accountKey ?? null;
    if (next === this.key) return false;
    this.key = next;
    this.reset();
    return true;
  }

  failed(message: string): void {
    this.msg = message;
    this.ok = false;
  }

  /** The outcome of backend.signUp(). "signed-in": the status change that follows resets the form. */
  signedUp(result: SignUpResult, email: string): void {
    this.clearSecret();
    if (result === "confirm-email") {
      this.mode = "signin";
      this.username = "";
      this.email = email;
      this.pendingConfirm = email;
      this.msg = "";
      this.ok = false;
    } else {
      this.reset();
    }
  }
}

export function confirmEmailText(email: string): string {
  return `Almost there: confirm your email. We sent a link to ${email}. You are not signed in yet: open the link, then sign in here with your email and password.`;
}
