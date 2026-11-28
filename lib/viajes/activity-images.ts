import type { ItineraryPlan } from "./itinerary-schema";
import type { GuideImage } from "./types";
import { isOpenverseEnabled, wikimediaHeaders } from "./http-ua";
import { validateImageUrl } from "./validate-image";
import {
  commonsAllowedForKind,
  commonsNameMatch,
  coordsWithinKm,
  descriptionMentionsCity,
  isEventCommonsTitle,
  isPlaceholderOnlyKind,
  nameMatchesPlace,
  type PlaceKind,
  type PlaceRef,
} from "./place-match";

export type ActivityImageKey = string; // `${city}::${activity}`

const IMAGE_BUDGET_MS = 25_000;
const CARD_MIN_W = 640;
const HERO_MIN_W = 1280;
const THUMB_REQUEST_W = 960;

const BAD_ASSET =
  /map|locator|flag|coat.?of.?arms|diagram|modis|satellite|\.svg|\.djvu|page\d+-|banner|black.?and.?white|blanco.?y.?negro|b&w|sepia|engraving|woodcut|etching|lithograph|postcard|manuscript|painting of|\bpainting\b|oil.?on.?canvas|\b(sisley|monet|manet|renoir|van.?gogh|cezanne|pissarro)\b|mural|conquista|soldiers?|military|parade|banda militar|tropa|ej[eé]rcito|army|troops|19th|18th|17th|xixe|xviiie?|xvii\b|siglo\s*(x+|i+v?|\d)|(?:^|[^\d])(1[5-9]\d{2})(?:[^\d]|$)|a[nñ]o\s*1[789]\d{2}|circa?\s*1[789]\d{2}|inauguraci[oó]n|vintage|old.?photo|fotografi[aá]\s*hist|historical.?photo|newspaper|scan_|book.?cover|infographic|emblem|seal of|crest of|disambiguation|desambiguaci|subte|estaci[oó]n de|metro de|plantilla:|template:|category:|anexo:|lista de|list of|cartel|election|electoral|poster|portrait|retrato|fashion.?week|runway|poema|poem of|score\.|sheet.?music|fotomontagg|photomontage|fantasm|kendall.?jackson|farm.?to.?table|napa valley/i;

function keyFor(city: string, activity: string): ActivityImageKey {
  return `${city.trim()}::${activity.trim()}`.toLowerCase();
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim();
}

function normalizeCommonsFileName(raw: string): string {
  return raw
    .replace(/^File:/i, "")
    .trim()
    .replace(/^\d+px-/i, "");
}

function fileKeyOf(name?: string, url?: string): string {
  if (name) {
    const n = normalizeCommonsFileName(name);
    if (n) return `File:${n}`;
  }
  if (!url) return "";
  try {
    const path = new URL(url).pathname;
    const m = path.match(/\/([^/]+\.(jpe?g|png|webp))$/i);
    if (m) return `File:${normalizeCommonsFileName(decodeURIComponent(m[1]))}`;
  } catch {
    /* ignore */
  }
  return url.split("?")[0];
}

/** Legacy fallback only (no place). */
function landmarkCore(activity: string): string {
  return activity
    .replace(
      /\b(visita(s)?|r[aá]pida|tour|cena|desayuno|almuerzo|paseo|compras|shopping|show|entrada|privada|privado|incluido|traslado(s)?|regreso|vuelo(s)?|aeropuerto|excursi[oó]n|caminata|ascenso|degustaci[oó]n|inmersi[oó]n|y)\b/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

function usableThumb(src?: string, title = ""): string | null {
  if (!src) return null;
  if (BAD_ASSET.test(src) || BAD_ASSET.test(title)) return null;
  if (/\.svg($|\?)/i.test(src)) return null;
  if (/api\.openverse\.org\/.+\/thumb\/?/i.test(src)) return null;
  return src;
}

async function fetchJson<T>(
  url: string,
  signal?: AbortSignal,
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: wikimediaHeaders(),
      signal: signal ?? AbortSignal.timeout(8000),
    });
    if (res.status === 429) {
      const ra = Number(res.headers.get("Retry-After") || "1");
      await new Promise((r) => setTimeout(r, Math.min(4000, ra * 1000)));
      return null;
    }
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("json")) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

type Coords = { lat: number; lon: number };

type WikiPage = {
  title: string;
  missing?: boolean;
  description?: string;
  pageprops?: { disambiguation?: string };
  coordinates?: { lat: number; lon: number; primary?: string }[];
  thumbnail?: { source?: string; width?: number; height?: number };
  original?: { source?: string; width?: number; height?: number };
  pageimage?: string;
};

function isDisambiguation(page: WikiPage): boolean {
  return page.pageprops?.disambiguation != null;
}

function pageCoords(page: WikiPage): Coords | null {
  const c = page.coordinates?.[0];
  if (c == null || !Number.isFinite(c.lat) || !Number.isFinite(c.lon)) {
    return null;
  }
  return { lat: c.lat, lon: c.lon };
}

function placeLocationOk(
  page: WikiPage,
  cityEn: string,
  cityCoords: Coords | null,
): boolean {
  const pc = pageCoords(page);
  if (pc && cityCoords && coordsWithinKm(pc, cityCoords, 30)) return true;
  if (!pc && descriptionMentionsCity(page.description, cityEn)) return true;
  return false;
}

async function batchWikiPages(
  titles: string[],
  signal?: AbortSignal,
): Promise<Map<string, WikiPage>> {
  const out = new Map<string, WikiPage>();
  const unique = [
    ...new Set(titles.map((t) => t.trim()).filter((t) => t.length > 1)),
  ];
  for (let i = 0; i < unique.length; i += 40) {
    if (signal?.aborted) break;
    const chunk = unique.slice(i, i + 40);
    const api = new URL("https://en.wikipedia.org/w/api.php");
    api.searchParams.set("action", "query");
    api.searchParams.set("format", "json");
    api.searchParams.set("formatversion", "2");
    api.searchParams.set("redirects", "1");
    api.searchParams.set(
      "prop",
      "pageimages|pageprops|coordinates|description",
    );
    api.searchParams.set("piprop", "thumbnail|name|original");
    api.searchParams.set("pithumbsize", String(THUMB_REQUEST_W));
    api.searchParams.set("ppprop", "disambiguation");
    api.searchParams.set("colimit", "1");
    api.searchParams.set("titles", chunk.join("|"));
    api.searchParams.set("origin", "*");
    const data = await fetchJson<{
      query?: {
        redirects?: { from: string; to: string }[];
        normalized?: { from: string; to: string }[];
        pages?: WikiPage[];
      };
    }>(api.toString(), signal);
    if (!data?.query?.pages) continue;

    const alias = new Map<string, string>();
    for (const n of data.query.normalized || []) alias.set(norm(n.from), n.to);
    for (const r of data.query.redirects || []) alias.set(norm(r.from), r.to);

    const byTitle = new Map<string, WikiPage>();
    for (const page of data.query.pages) {
      if (!page?.title || page.missing) continue;
      byTitle.set(norm(page.title), page);
    }
    for (const asked of chunk) {
      const resolved = alias.get(norm(asked)) || asked;
      const page = byTitle.get(norm(resolved));
      if (page) {
        out.set(norm(asked), page);
        out.set(norm(resolved), page);
        out.set(norm(page.title), page);
      }
    }
  }
  return out;
}

async function cityCoordinates(
  cityEn: string,
  signal?: AbortSignal,
): Promise<Coords | null> {
  const api = new URL("https://en.wikipedia.org/w/api.php");
  api.searchParams.set("action", "query");
  api.searchParams.set("format", "json");
  api.searchParams.set("formatversion", "2");
  api.searchParams.set("redirects", "1");
  api.searchParams.set("prop", "coordinates");
  api.searchParams.set("titles", cityEn);
  api.searchParams.set("origin", "*");
  const data = await fetchJson<{
    query?: { pages?: WikiPage[] };
  }>(api.toString(), signal);
  const page = data?.query?.pages?.[0];
  if (!page || page.missing) return null;
  return pageCoords(page);
}

async function wikiSearchTitles(
  query: string,
  lang: "en" | "es",
  signal?: AbortSignal,
): Promise<string[]> {
  const api = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  api.searchParams.set("action", "query");
  api.searchParams.set("format", "json");
  api.searchParams.set("list", "search");
  api.searchParams.set("srsearch", query);
  api.searchParams.set("srlimit", "3");
  api.searchParams.set("origin", "*");
  const data = await fetchJson<{
    query?: { search?: { title?: string }[] };
  }>(api.toString(), signal);
  return (data?.query?.search || [])
    .map((s) => s.title)
    .filter((t): t is string => !!t);
}

async function commonsByName(
  name: string,
  cityEn: string,
  usedFiles: Set<string>,
  signal?: AbortSignal,
): Promise<GuideImage | null> {
  const api = new URL("https://commons.wikimedia.org/w/api.php");
  api.searchParams.set("action", "query");
  api.searchParams.set("format", "json");
  api.searchParams.set("generator", "search");
  api.searchParams.set(
    "gsrsearch",
    `"${name}" ${cityEn} -map -plan -pdf -svg -diagram -flag -banner`,
  );
  api.searchParams.set("gsrnamespace", "6");
  api.searchParams.set("gsrlimit", "10");
  api.searchParams.set("prop", "imageinfo");
  api.searchParams.set("iiprop", "url|mime|size");
  api.searchParams.set("iiurlwidth", String(THUMB_REQUEST_W));
  api.searchParams.set("origin", "*");
  const data = await fetchJson<{
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          imageinfo?: {
            url?: string;
            thumburl?: string;
            thumbwidth?: number;
            thumbheight?: number;
            mime?: string;
          }[];
        }
      >;
    };
  }>(api.toString(), signal);

  for (const page of Object.values(data?.query?.pages ?? {})) {
    if (signal?.aborted) return null;
    const title = page.title || "";
    if (BAD_ASSET.test(title) || isEventCommonsTitle(title)) continue;
    if (!commonsNameMatch(title, name, cityEn)) continue;
    const fk = fileKeyOf(title);
    if (fk && usedFiles.has(fk)) continue;
    const info = page.imageinfo?.[0];
    if (!info?.mime?.startsWith("image/") || info.mime.includes("svg")) continue;
    const url = usableThumb(info.thumburl || info.url, title);
    if (!url) continue;
    const w = info.thumbwidth;
    if (w != null && w < CARD_MIN_W) continue;
    const ok = await validateImageUrl(url, {
      minWidth: CARD_MIN_W,
      knownWidth: w,
      knownHeight: info.thumbheight,
      signal,
    });
    if (!ok) continue;
    if (fk) usedFiles.add(fk);
    return {
      url: ok.url,
      title: title.replace(/^File:/i, ""),
      attribution: "Wikimedia Commons",
      query: `${cityEn}::${name}`,
      fileKey: fk,
      width: ok.width ?? w,
      height: ok.height ?? info.thumbheight,
      label: "place",
    };
  }
  return null;
}

async function acceptWikiPage(
  page: WikiPage,
  place: PlaceRef,
  cityCoords: Coords | null,
  usedFiles: Set<string>,
  signal?: AbortSignal,
): Promise<GuideImage | null> {
  if (isDisambiguation(page)) return null;
  if (BAD_ASSET.test(page.title)) return null;
  if (!place.name || !nameMatchesPlace(page.title, place.name)) return null;
  if (!placeLocationOk(page, place.cityEn, cityCoords)) return null;

  const url = usableThumb(
    page.thumbnail?.source || page.original?.source,
    page.title,
  );
  if (!url) return null;
  const w = page.thumbnail?.width || page.original?.width;
  if (w != null && w < CARD_MIN_W) return null;
  const fk = fileKeyOf(page.pageimage || page.title, url);
  if (fk && usedFiles.has(fk)) return null;

  const ok = await validateImageUrl(url, {
    minWidth: CARD_MIN_W,
    knownWidth: w,
    knownHeight: page.thumbnail?.height || page.original?.height,
    signal,
  });
  if (!ok) return null;
  if (fk) usedFiles.add(fk);
  return {
    url: ok.url,
    title: page.title,
    attribution: "Wikipedia",
    query: `${place.cityEn}::${place.name}`,
    fileKey: fk,
    width: ok.width ?? w,
    height: ok.height ?? page.thumbnail?.height,
    label: "place",
  };
}

type Job = {
  city: string;
  activity: string;
  key: ActivityImageKey;
  place: PlaceRef | null;
};

export type ActivityImageResult = {
  byActivity: Map<ActivityImageKey, GuideImage>;
  cityFallbacks: GuideImage[];
  heroCityImage: GuideImage | null;
  ms: number;
  resolved: number;
  placeholders: number;
};

/**
 * Resolve activity/stay images via place entities (Fase 2 reducida).
 * 25s budget · File: uniqueness · validated URLs · no soft-reuse.
 */
export async function fetchActivityImageMap(
  plan: ItineraryPlan,
): Promise<ActivityImageResult> {
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), IMAGE_BUDGET_MS);
  const signal = ac.signal;

  const jobs: Job[] = [];
  const seenJob = new Set<string>();
  const pushJob = (
    city: string,
    name: string,
    place: PlaceRef | null | undefined,
  ) => {
    const c = city.trim() || "destino";
    const n = name.trim();
    if (!n) return;
    const k = keyFor(c, n);
    if (seenJob.has(k)) return;
    seenJob.add(k);
    jobs.push({ city: c, activity: n, key: k, place: place || null });
  };
  for (const stay of plan.stays || []) {
    pushJob(stay.city || "", stay.name || "", stay.place);
  }
  for (const day of plan.days || []) {
    for (const a of day.activities || []) {
      pushJob(day.city || "", a.name || "", a.place);
    }
  }
  const capped = jobs.slice(0, 56);

  const cityEns = [
    ...new Set(
      capped
        .map((j) => j.place?.cityEn?.trim())
        .filter((c): c is string => !!c),
    ),
  ].slice(0, 8);

  const cityCoords = new Map<string, Coords | null>();
  await Promise.all(
    cityEns.map(async (c) => {
      cityCoords.set(c, await cityCoordinates(c, signal));
    }),
  );

  const wikiTitles = [
    ...new Set(
      capped
        .map((j) => j.place?.wikiTitle?.trim())
        .filter((t): t is string => !!t),
    ),
  ];
  let wikiPages = new Map<string, WikiPage>();
  try {
    wikiPages = await batchWikiPages(wikiTitles, signal);
  } catch {
    /* budget */
  }

  const byActivity = new Map<ActivityImageKey, GuideImage>();
  const usedFiles = new Set<string>();

  async function resolveWithPlace(job: Job, place: PlaceRef) {
    if (signal.aborted) return;
    if (place.kind === "transport") return; // placeholder only
    if (!place.name && isPlaceholderOnlyKind(place.kind)) return;

    const coords = cityCoords.get(place.cityEn) ?? null;

    // Step 1: wikiTitle
    if (place.wikiTitle) {
      const page = wikiPages.get(norm(place.wikiTitle));
      if (page) {
        const img = await acceptWikiPage(
          page,
          place,
          coords,
          usedFiles,
          signal,
        );
        if (img) {
          byActivity.set(job.key, img);
          return;
        }
      }
    }

    // Step 2: search by name (skip if no concrete name → placeholder)
    if (!place.name) return;

    const searchQ = `"${place.name}" ${place.cityEn}`;
    const foundTitles = [
      ...(await wikiSearchTitles(searchQ, "en", signal)),
      ...(await wikiSearchTitles(`${place.name} ${place.cityEn}`, "es", signal)),
    ];
    if (foundTitles.length) {
      const more = await batchWikiPages(foundTitles, signal);
      for (const t of foundTitles) {
        const page = more.get(norm(t));
        if (!page) continue;
        const img = await acceptWikiPage(
          page,
          place,
          coords,
          usedFiles,
          signal,
        );
        if (img) {
          byActivity.set(job.key, img);
          return;
        }
      }
    }

    // Step 3: Commons only for landmark-like kinds
    if (commonsAllowedForKind(place.kind) && place.name) {
      const img = await commonsByName(
        place.name,
        place.cityEn,
        usedFiles,
        signal,
      );
      if (img) {
        byActivity.set(job.key, {
          ...img,
          query: `${job.city}::${job.activity}`,
        });
        return;
      }
    }
    // Step 4: placeholder (leave unset)
  }

  /** Legacy path: no place — Wikipedia only, acceptance rules, NO Commons. */
  async function resolveLegacy(job: Job) {
    if (signal.aborted) return;
    const core = landmarkCore(job.activity) || job.activity;
    if (core.length < 3) return;
    const cityEnGuess = job.city;
    const coords =
      cityCoords.get(cityEnGuess) ??
      (await cityCoordinates(cityEnGuess, signal));
    if (!cityCoords.has(cityEnGuess)) cityCoords.set(cityEnGuess, coords);

    const titles = await wikiSearchTitles(
      `"${core}" ${job.city}`,
      "en",
      signal,
    );
    const moreEs = await wikiSearchTitles(`${core} ${job.city}`, "es", signal);
    const pages = await batchWikiPages([...titles, ...moreEs], signal);
    const fakePlace: PlaceRef = {
      name: core,
      kind: "other",
      wikiTitle: null,
      cityEn: job.city,
    };
    for (const t of [...titles, ...moreEs]) {
      const page = pages.get(norm(t));
      if (!page) continue;
      const img = await acceptWikiPage(
        page,
        fakePlace,
        coords,
        usedFiles,
        signal,
      );
      if (img) {
        byActivity.set(job.key, img);
        return;
      }
    }
  }

  for (let i = 0; i < capped.length; i += 4) {
    if (signal.aborted) break;
    const slice = capped.slice(i, i + 4);
    await Promise.all(
      slice.map(async (job) => {
        if (job.place) await resolveWithPlace(job, job.place);
        else await resolveLegacy(job);
      }),
    );
  }

  // City hero (≥1280) — unchanged
  let heroCityImage: GuideImage | null = null;
  const cityFallbacks: GuideImage[] = [];
  const cities = [
    ...new Set(
      (plan.days || []).map((d) => (d.city || "").trim()).filter(Boolean),
    ),
  ].slice(0, 4);

  for (const city of cities) {
    if (signal.aborted) break;
    const pages = await batchWikiPages([city], signal);
    const page = pages.get(norm(city));
    if (page && !isDisambiguation(page)) {
      const url = usableThumb(
        page.original?.source || page.thumbnail?.source,
        page.title,
      );
      const w = page.original?.width || page.thumbnail?.width;
      if (url && (w == null || w >= HERO_MIN_W)) {
        const fk = fileKeyOf(page.pageimage || page.title, url);
        if (!fk || !usedFiles.has(fk)) {
          const ok = await validateImageUrl(url, {
            minWidth: HERO_MIN_W,
            knownWidth: w,
            signal,
          });
          if (ok) {
            if (fk) usedFiles.add(fk);
            const img: GuideImage = {
              url: ok.url,
              title: page.title,
              attribution: "Wikipedia",
              query: `${city}::hero`,
              fileKey: fk,
              width: ok.width ?? w,
              height: ok.height ?? page.thumbnail?.height,
              label: "place",
            };
            if (!heroCityImage) heroCityImage = img;
            cityFallbacks.push(img);
          }
        }
      }
    }
  }

  // Keep Openverse helper reachable but unused (flag default off)
  void isOpenverseEnabled;

  clearTimeout(timer);
  const resolved = byActivity.size;
  const placeholders = Math.max(0, capped.length - resolved);
  return {
    byActivity,
    cityFallbacks,
    heroCityImage,
    ms: Date.now() - t0,
    resolved,
    placeholders,
  };
}

export function lookupActivityImage(
  map: Map<ActivityImageKey, GuideImage>,
  city: string,
  activity: string,
): GuideImage | null {
  return map.get(keyFor(city, activity)) || null;
}

// Re-export match helpers for tests
export {
  commonsNameMatch,
  isEventCommonsTitle,
  nameMatchesPlace,
  type PlaceKind,
  type PlaceRef,
} from "./place-match";
