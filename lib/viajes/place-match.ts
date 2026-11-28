/** Pure place-matching helpers (no network) — Fase 2 reducida. */

export const PLACE_KINDS = [
  "landmark",
  "museum",
  "park",
  "viewpoint",
  "religious",
  "neighborhood",
  "market",
  "restaurant",
  "cafe",
  "bar",
  "hotel",
  "shop",
  "experience",
  "transport",
  "other",
] as const;

export type PlaceKind = (typeof PLACE_KINDS)[number];

export type PlaceRef = {
  name: string | null;
  kind: PlaceKind;
  wikiTitle: string | null;
  cityEn: string;
};

const COMMONS_KINDS = new Set<PlaceKind>([
  "landmark",
  "museum",
  "park",
  "viewpoint",
  "religious",
  "neighborhood",
  "market",
]);

const PLACEHOLDER_ONLY_KINDS = new Set<PlaceKind>([
  "restaurant",
  "cafe",
  "bar",
  "hotel",
  "shop",
  "experience",
  "other",
]);

export const EVENT_TITLE_RE =
  /(session|sesi[oó]n|summit|cumbre|conference|congress|meeting|asamblea|assembly|plenary|plenaria|ceremony|ceremonia|protest|election|elecciones)/i;

const CITY_STOP = new Set([
  "new",
  "york",
  "city",
  "nyc",
  "paris",
  "london",
  "rome",
  "roma",
  "tokyo",
  "madrid",
  "barcelona",
  "male",
  "maldives",
]);

export function normText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function titleWithoutParen(title: string): string {
  return title.replace(/\s*\([^)]*\)\s*$/g, "").trim();
}

export function nameTokens(name: string, cityEn = ""): string[] {
  const cityTok = new Set(
    normText(cityEn)
      .split(/\s+/)
      .filter((t) => t.length > 1),
  );
  return normText(name)
    .split(/\s+/)
    .filter(
      (t) =>
        t.length > 1 &&
        !CITY_STOP.has(t) &&
        !cityTok.has(t) &&
        !/^(the|el|la|los|las|de|del|des|du|di|da|a|an|en|at|por|para|and|y|of)$/.test(
          t,
        ),
    );
}

/**
 * Step-2 name match: title (sans trailing paren) equals name, or contains
 * all name tokens. A single leftover token (e.g. core "en Daniel" → "daniel")
 * only matches if the full normalized name equals that token — so legacy
 * "en Daniel" does not claim the page "Daniel (restaurant)".
 */
export function nameMatchesPlace(pageTitle: string, name: string): boolean {
  const cleanName = normText(name);
  if (!cleanName) return false;
  const page = normText(titleWithoutParen(pageTitle));
  if (page === cleanName) return true;
  const tokens = nameTokens(name);
  if (tokens.length === 0) return false;
  if (tokens.length === 1) {
    return page === tokens[0] && cleanName === tokens[0];
  }
  return tokens.every((t) => page.includes(t));
}

export function descriptionMentionsCity(
  description: string | undefined,
  cityEn: string,
): boolean {
  if (!description || !cityEn) return false;
  const d = normText(description);
  const c = normText(cityEn);
  if (d.includes(c)) return true;
  const toks = c.split(/\s+/).filter((t) => t.length > 2 && !CITY_STOP.has(t));
  // "New York City" → require "york" or full phrase variants
  if (c.includes("new york") && (d.includes("new york") || d.includes("nyc"))) {
    return true;
  }
  if (c.includes("paris") && d.includes("paris")) return true;
  return toks.length > 0 && toks.every((t) => d.includes(t));
}

export function haversineKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const R = 6371;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function coordsWithinKm(
  place: { lat: number; lon: number } | null | undefined,
  city: { lat: number; lon: number } | null | undefined,
  maxKm = 30,
): boolean {
  if (!place || !city) return false;
  return haversineKm(place, city) <= maxKm;
}

/** Commons: title must contain ALL name tokens (not city tokens). */
export function commonsNameMatch(
  fileTitle: string,
  name: string,
  cityEn: string,
): boolean {
  if (EVENT_TITLE_RE.test(fileTitle)) return false;
  const tokens = nameTokens(name, cityEn);
  if (tokens.length === 0) return false;
  const blob = normText(fileTitle.replace(/^File:/i, ""));
  return tokens.every((t) => blob.includes(t));
}

export function isEventCommonsTitle(title: string): boolean {
  return EVENT_TITLE_RE.test(title);
}

export function commonsAllowedForKind(kind: PlaceKind): boolean {
  return COMMONS_KINDS.has(kind);
}

export function isPlaceholderOnlyKind(kind: PlaceKind): boolean {
  return PLACEHOLDER_ONLY_KINDS.has(kind) || kind === "transport";
}

export function parsePlaceRef(raw: unknown): PlaceRef | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const cityEn = typeof o.cityEn === "string" ? o.cityEn.trim() : "";
  if (!cityEn) return null;
  const kindRaw = typeof o.kind === "string" ? o.kind.trim().toLowerCase() : "";
  const kind = (PLACE_KINDS as readonly string[]).includes(kindRaw)
    ? (kindRaw as PlaceKind)
    : "other";
  const name =
    o.name === null || o.name === undefined
      ? null
      : typeof o.name === "string"
        ? o.name.trim() || null
        : null;
  const wikiTitle =
    o.wikiTitle === null || o.wikiTitle === undefined
      ? null
      : typeof o.wikiTitle === "string"
        ? o.wikiTitle.trim() || null
        : null;
  return { name, kind, wikiTitle, cityEn };
}
