import { describe, expect, it } from "vitest";
import { trustedImageUrl } from "../src/image-trust";

const SRV = "https://abc.supabase.co";
const ok = `${SRV}/storage/v1/object/public/avatars/00000000-0000-0000-0000-00000000000a/avatar.webp`;

describe("trusted images", () => {
  it("loads WebP files from the server's own public storage", () => {
    expect(trustedImageUrl(ok, SRV)).toBe(ok);
    expect(trustedImageUrl(ok + "?v=1733000000000", SRV)).toBe(ok + "?v=1733000000000");
    expect(trustedImageUrl(`${SRV}/storage/v1/object/public/game-icons/hellvault.webp`, SRV)).toBeTruthy();
  });
  it("loads bundled data images", () => {
    expect(trustedImageUrl("data:image/webp;base64,UklGRg==", SRV)).toBe("data:image/webp;base64,UklGRg==");
    expect(trustedImageUrl("data:image/svg+xml;base64,PHN2Zz4=", SRV)).toBe(null);
    expect(trustedImageUrl("data:text/html,<script>", SRV)).toBe(null);
  });
  it("refuses tracking pixels, other hosts and odd paths", () => {
    for (const bad of [
      "https://tracker.example/pixel.gif",
      ok.replace("abc.supabase.co", "evil.supabase.co"),
      ok.replace("https:", "http:"),
      ok + "?track=1",
      ok + "#x",
      `${SRV}/storage/v1/object/public/avatars/x/../../secret.webp`,
      `${SRV}/storage/v1/object/public/private/x.webp`,
      `${SRV}/storage/v1/object/public/avatars/x/avatar.png`,
      `${SRV}/storage/v1/object/sign/avatars/x/avatar.webp`,
      `https://user:pw@abc.supabase.co/storage/v1/object/public/avatars/x/avatar.webp`,
      "javascript:alert(1)",
      "not a url",
      "",
    ]) expect(trustedImageUrl(bad, SRV), bad).toBe(null);
    expect(trustedImageUrl(null, SRV)).toBe(null);
  });
});
