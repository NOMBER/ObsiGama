// Labels for stats a game's manifest leaves unnamed, taken only from that manifest's own texts (IV-A.6 D): a 0/1 flag
// stat that exactly one achievement is unlocked by gets that achievement's name (e.g. HELLVAULT `got_laser` is the
// flag of "Связанный" — "Найдите Граф-лазер."). Generated from examples/*/obsigama-manifest.json; a test checks that
// this table still matches them. Nothing here is invented.
export const MANIFEST_FLAG_LABELS: Record<string, Record<string, string>> = {
  "hellvault": {
    "dedup": "Дедупликация",
    "k_boss": "Пустота заполнена",
    "got_shotgun": "[[Двойные скобки]]",
    "got_laser": "Связанный",
    "nodmg_shard": "Без единой правки",
    "low_hp": "На волоске",
    "speed": "Быстрый поиск",
    "flawless": "Без резервных копий"
  }
};
