// Images bundled into main.js (no request at all). Game ids match the server catalog.
import logoEmblem from "../assets/logo-emblem.webp";
import iconMiniOldGames from "../assets/games/mini-old-games.webp";
import iconHellvault from "../assets/games/hellvault.webp";

export const LOGO = logoEmblem;

export const LOCAL_ICONS: Record<string, string> = {
  "mini-old-games": iconMiniOldGames,
  hellvault: iconHellvault,
};
