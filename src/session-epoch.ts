// A counter that changes whenever the server, the client or the signed-in user changes. Pure, unit-tested.
// Every read captures it before the request and checks it after the await: an answer that belongs to an older
// session (previous account or server) is dropped instead of reaching the new session's state or screen.

export class StaleSessionError extends Error {
  constructor() { super("The account or server changed while this was loading."); this.name = "StaleSessionError"; }
}

export function isStale(e: unknown): boolean {
  return e instanceof StaleSessionError || (e as { name?: unknown } | null)?.name === "StaleSessionError";
}

export class SessionEpoch {
  private n = 0;

  get current(): number { return this.n; }

  bump(): void { this.n++; }

  /** Awaits `p`; throws StaleSessionError if the session changed meanwhile. */
  async guard<T>(p: PromiseLike<T>): Promise<T> {
    const at = this.n;
    const v = await p;
    if (at !== this.n) throw new StaleSessionError();
    return v;
  }
}
