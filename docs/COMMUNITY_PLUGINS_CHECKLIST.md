# Obsidian Community Plugins Readiness Checklist (ObsiGama 2.0.0)

> **Status:** Ready to prepare submission PR to `obsidianmd/obsidian-releases` (do **not** submit automatically; owner submits after reviewing the public GitHub Release `2.0.0`).

## Verified items

| Check | Status | Details |
|---|---|---|
| `manifest.json` `id` | Pass | `"obsigama"` — lowercase, stable, matches existing community guidelines (note: `name` is `"GAMA Hub"` because directory rules disallow display names starting with "Ob" or containing "Obsi"). |
| `manifest.json` `name` | Pass | `"GAMA Hub"` — no "Obsidian" / "Obsi" prefix. |
| `manifest.json` `version` | Pass | `"2.0.0"` — matches GitHub Release tag `2.0.0` (bare semver, no `v` prefix) and `versions.json["2.0.0"] = "1.8.7"`. |
| `manifest.json` `minAppVersion` | Pass | `"1.8.7"` — consistent across `manifest.json` and `versions.json`. |
| `manifest.json` `description` | Pass | Concise (< 250 chars), ends with a period, discloses that an online account is required. |
| `manifest.json` `author` / `authorUrl` / `fundingUrl` / `isDesktopOnly` | Pass | Present and valid (`isDesktopOnly: false`). |
| `LICENSE` | Pass | GNU AGPL-3.0 in repo root; MIT for `packages/sdk`. |
| `README.md` | Pass | Explains what ObsiGama is, installation, connecting games, accounts/sync/local vs account progress, voluntary import, offline behavior, upgrading, compatibility, and limitations. |
| Release assets | Pass | GitHub Release `2.0.0` attaches bare `main.js`, `manifest.json`, `styles.css` (required by Obsidian updater) plus optional convenience ZIP and SHA-256 checksums. |
| Network / Account / Privacy disclosures | Pass | Online account requirement disclosed in `manifest.json` and `README.md`; remote Supabase service and session token storage documented in `docs/TOKEN_STORAGE.md` and `docs/SECURITY.md`; game sync is opt-in per game with explicit consent dialog. |
| ESLint (`eslint-plugin-obsidianmd`) | Pass | `npm run lint` passes with 0 errors. |
| Repository visibility | Pass | `NOMBER/ObsiGama` is `PUBLIC`. |

## Actions required by owner to submit (when ready)

1. Verify the published `2.0.0` GitHub Release in a real Obsidian desktop window (and mobile if desired).
2. Confirm `README.md` explicitly includes a short **Privacy & Network Disclosure** summary (Supabase endpoint, what data is sent on opt-in, link to `docs/TOKEN_STORAGE.md`) — already linked and clear.
3. Fork `obsidianmd/obsidian-releases`, add the entry for `obsigama` (`GAMA Hub`) to `community-plugins.json` (or verify it if already listed), and open a PR following the official submission template.
4. Respond to the automated `obsidian-releases` validation bot if it flags any wording or manifest detail (for example, `id` containing `"obsi"` — keep `id: "obsigama"` unchanged since game plugins discover the hub by plugin ID; explain this in the PR if asked).
