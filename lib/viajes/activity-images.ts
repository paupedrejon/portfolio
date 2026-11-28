import type { ItineraryPlan } from "./itinerary-schema";
import type { GuideImage } from "./types";
import { isOpenverseEnabled, wikimediaHeaders } from "./http-ua";
import { validateImageUrl } from "./validate-image";

export type ActivityImageKey = string; // `${city}::${activity}`

const IMAGE_BUDGET_MS = 25_000;
const CARD_MIN_W = 640;
const HERO_MIN_W = 1280;
const THUMB_REQUEST_W = 960;

/** Junk that must never appear on travel cards / hero. */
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
    // Wikimedia thumbnails: 960px-Foo.jpg → Foo.jpg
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
  // Never use Openverse Wikimedia proxy thumbs
  if (/api\.openverse\.org\/.+\/thumb\/?/i.test(src)) return null;
  return src;
}

/** Keep for now — geo check arrives in Phase 2. */
function conflictsWithCity(title: string, city: string): boolean {
  const cityN = norm(city);
  const blob = norm(title);
  if (!cityN || !blob) return false;
  if (blob.includes(cityN)) return false;
  const cityTok = cityN
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 3 && !/^(norte|sur|atol|atolon|island|isla)$/.test(t));
  if (cityTok.some((t) => blob.includes(t))) return false;
  return /launceston|tasmania|australia|sydney|melbourne|tokyo|kyoto|osaka|london|paris|new york|nyc|roma|rome|berlin|bangkok|dubai|singapore|toronto|vancouver|california|napa|sonoma|cairo|moscow|beijing|chile|valdivia|santiago de chile|argentina|buenos aires|brazil|brasil|rio de janeiro|mexico|cdmx|peru|lima|colombia|bogot[aá]|\bcali\b|ecuador|bolivia|uruguay|venezuela|iceland|reykjavik|morocco|marrakech|india|mumbai|delhi|vietnam|hanoi|indonesia|bali|philippines|manila/i.test(
    blob,
  );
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

type PageThumb = {
  title: string;
  url: string;
  fileKey: string;
  width?: number;
  height?: number;
};

function titleCandidates(activity: string, city: string): string[] {
  const raw = activity.trim();
  const core = landmarkCore(raw);
  const words = core.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  const add = (...xs: string[]) => {
    for (const x of xs) {
      const t = x.trim();
      if (t.length > 2) out.push(t);
    }
  };
  add(core, raw, words.slice(0, 5).join(" "), words.slice(0, 4).join(" "));
  if (city) {
    add(`${core} (${city})`, `${words.slice(0, 4).join(" ")} (${city})`, city);
  }
  if (/museo del prado|\bprado\b/i.test(raw)) add("Museo del Prado");
  if (/thyssen/i.test(raw)) add("Museo Thyssen-Bornemisza");
  if (/d['']orsay|orsay/i.test(raw)) add("Musée d'Orsay");
  if (/louvre/i.test(raw)) add("Louvre");
  if (/eiffel/i.test(raw)) add("Eiffel Tower");
  if (/notre.?dame/i.test(raw)) add("Notre-Dame de Paris");
  if (/sacr[eé].?c[oœ]ur|sacre.?coeur/i.test(raw)) add("Sacré-Cœur");
  if (/tuileries/i.test(raw)) add("Jardin des Tuileries");
  if (/marais/i.test(raw)) add("Le Marais");
  if (/montmartre/i.test(raw)) add("Montmartre");
  if (/saint.?germain/i.test(raw)) add("Saint-Germain-des-Prés");
  if (/galeries lafayette/i.test(raw)) add("Galeries Lafayette");
  if (/shard/i.test(raw)) add("The Shard");
  if (/westminster/i.test(raw)) add("Westminster Abbey");
  if (/sagrada/i.test(raw)) add("Sagrada Família");
  if (/four seasons/i.test(raw)) add(`Four Seasons Hotel ${city}`);
  return [...new Set(out)];
}

function scoreCandidate(
  candidate: string,
  pageTitle: string,
  activity: string,
  city: string,
): number {
  if (BAD_ASSET.test(pageTitle)) return -100;
  if (conflictsWithCity(pageTitle, city)) return -50;
  const t = norm(pageTitle);
  const a = norm(activity);
  const cand = norm(candidate);
  let score = 0;
  if (t === cand) score += 20;
  else if (t.includes(cand) || cand.includes(t)) score += 12;
  const tokens = a.split(/[^a-z0-9]+/).filter((x) => x.length > 3);
  let hits = 0;
  for (const tok of tokens) {
    if (t.includes(tok)) {
      hits += 1;
      score += tok.length > 5 ? 5 : 2;
    }
  }
  if (hits === 0 && tokens.length > 0) score -= 8;
  const c = norm(city);
  if (c && (t === c || t === `ciudad de ${c}`)) score -= 15;
  return score;
}

async function batchPageImages(
  titles: string[],
  lang: "es" | "en",
  signal?: AbortSignal,
): Promise<Map<string, PageThumb>> {
  const out = new Map<string, PageThumb>();
  const unique = [
    ...new Set(titles.map((t) => t.trim()).filter((t) => t.length > 2)),
  ];
  for (let i = 0; i < unique.length; i += 20) {
    if (signal?.aborted) break;
    const chunk = unique.slice(i, i + 20);
    const api = new URL(`https://${lang}.wikipedia.org/w/api.php`);
    api.searchParams.set("action", "query");
    api.searchParams.set("format", "json");
    api.searchParams.set("formatversion", "2");
    api.searchParams.set("prop", "pageimages");
    api.searchParams.set("piprop", "thumbnail|name|original");
    api.searchParams.set("pithumbsize", String(THUMB_REQUEST_W));
    api.searchParams.set("redirects", "1");
    api.searchParams.set("titles", chunk.join("|"));
    api.searchParams.set("origin", "*");
    const data = await fetchJson<{
      query?: {
        redirects?: { from: string; to: string }[];
        normalized?: { from: string; to: string }[];
        pages?: {
          title?: string;
          missing?: boolean;
          thumbnail?: { source?: string; width?: number; height?: number };
          original?: { source?: string; width?: number; height?: number };
          pageimage?: string;
        }[];
      };
    }>(api.toString(), signal);
    if (!data?.query) continue;

    const alias = new Map<string, string>();
    for (const n of data.query.normalized || []) alias.set(norm(n.from), n.to);
    for (const r of data.query.redirects || []) alias.set(norm(r.from), r.to);

    const byTitle = new Map<string, PageThumb>();
    for (const page of data.query.pages ?? []) {
      if (!page?.title || page.missing || BAD_ASSET.test(page.title)) continue;
      const thumb = page.thumbnail;
      const url = usableThumb(thumb?.source || page.original?.source, page.title);
      if (!url) continue;
      const fileKey = fileKeyOf(page.pageimage || page.title, url);
      const entry: PageThumb = {
        title: page.title,
        url,
        fileKey,
        width: thumb?.width || page.original?.width,
        height: thumb?.height || page.original?.height,
      };
      byTitle.set(norm(page.title), entry);
    }

    for (const asked of chunk) {
      const n = norm(asked);
      const resolved = alias.get(n) || asked;
      const thumb = byTitle.get(norm(resolved));
      if (thumb) {
        out.set(n, thumb);
        out.set(norm(resolved), thumb);
      }
    }
    for (const [k, v] of byTitle) out.set(k, v);
  }
  return out;
}

async function commonsPhoto(
  query: string,
  usedFiles: Set<string>,
  cityHint = "",
  signal?: AbortSignal,
  minWidth = CARD_MIN_W,
): Promise<GuideImage | null> {
  const api = new URL("https://commons.wikimedia.org/w/api.php");
  api.searchParams.set("action", "query");
  api.searchParams.set("format", "json");
  api.searchParams.set("generator", "search");
  api.searchParams.set(
    "gsrsearch",
    `${query} -map -plan -pdf -svg -diagram -flag -banner -engraving -postcard -military -soldiers -parade -satellite -MODIS -"black and white" -sepia -poster -election`,
  );
  api.searchParams.set("gsrnamespace", "6");
  api.searchParams.set("gsrlimit", "10");
  api.searchParams.set("prop", "imageinfo");
  api.searchParams.set("iiprop", "url|mime|size|extmetadata");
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
            width?: number;
            height?: number;
            mime?: string;
            extmetadata?: {
              DateTime?: { value?: string };
              DateTimeOriginal?: { value?: string };
            };
          }[];
        }
      >;
    };
  }>(api.toString(), signal);

  for (const page of Object.values(data?.query?.pages ?? {})) {
    if (signal?.aborted) return null;
    const title = page.title || "";
    if (BAD_ASSET.test(title)) continue;
    if (cityHint && conflictsWithCity(title, cityHint)) continue;
    if (cityHint) {
      const cityN = norm(cityHint);
      const titleN = norm(title);
      const toks = cityN
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3);
      const aliases: Record<string, string[]> = {
        male: ["maldives", "maldiv", "hulhumale", "maafushi", "malé"],
        paris: ["parisien", "parís"],
        roma: ["rome", "romana"],
        rome: ["roma", "romana"],
      };
      const extra = aliases[cityN] || [];
      const cityHit =
        titleN.includes(cityN) ||
        toks.some((t) => titleN.includes(t)) ||
        extra.some((a) => titleN.includes(norm(a)));
      if (!cityHit) continue;
    }
    const fk = fileKeyOf(title);
    if (fk && usedFiles.has(fk)) continue;
    const info = page.imageinfo?.[0];
    if (!info?.mime?.startsWith("image/") || info.mime.includes("svg")) continue;
    const url = usableThumb(info.thumburl || info.url, title);
    if (!url) continue;
    const w = info.thumbwidth || info.width;
    const h = info.thumbheight || info.height;
    if (w != null && w < minWidth) continue;
    const when =
      info.extmetadata?.DateTimeOriginal?.value ||
      info.extmetadata?.DateTime?.value ||
      "";
    if (/^1[789]\d{2}/.test(when)) continue;

    const ok = await validateImageUrl(url, {
      minWidth,
      knownWidth: w,
      knownHeight: h,
      signal,
    });
    if (!ok) continue;
    if (fk) usedFiles.add(fk);
    return {
      url: ok.url,
      title: title.replace(/^File:/i, ""),
      attribution: "Wikimedia Commons",
      query,
      fileKey: fk,
      width: ok.width ?? w,
      height: ok.height ?? h,
      label: "place",
    };
  }
  return null;
}

/** Kept behind ENABLE_OPENVERSE (default off). Never uses /thumb/ proxy. */
async function openversePhoto(
  query: string,
  usedFiles: Set<string>,
  signal?: AbortSignal,
): Promise<GuideImage | null> {
  if (!isOpenverseEnabled()) return null;
  const api = new URL("https://api.openverse.org/v1/images/");
  api.searchParams.set("q", query);
  api.searchParams.set("page_size", "8");
  api.searchParams.set("license", "pdm,cc0,by,by-sa");
  const data = await fetchJson<{
    results?: {
      title?: string;
      url?: string;
      thumbnail?: string;
      id?: string;
    }[];
  }>(api.toString(), signal);
  for (const hit of data?.results || []) {
    const title = hit.title || query;
    if (BAD_ASSET.test(title) || BAD_ASSET.test(hit.url || "")) continue;
    // Prefer direct url — never Openverse Wikimedia thumb proxy
    const url = usableThumb(hit.url, title);
    if (!url) continue;
    const fk = fileKeyOf(undefined, url) || (hit.id ? `openverse:${hit.id}` : "");
    if (fk && usedFiles.has(fk)) continue;
    const ok = await validateImageUrl(url, {
      minWidth: CARD_MIN_W,
      signal,
    });
    if (!ok) continue;
    if (fk) usedFiles.add(fk);
    return {
      url: ok.url,
      title,
      attribution: "Openverse",
      query,
      fileKey: fk,
      width: ok.width,
      height: ok.height,
      label: "illustrative",
    };
  }
  return null;
}

async function wikiSummaryThumb(
  title: string,
  lang: "es" | "en",
  signal?: AbortSignal,
  minWidth = CARD_MIN_W,
): Promise<GuideImage | null> {
  const slug = encodeURIComponent(title.replace(/ /g, "_"));
  const data = await fetchJson<{
    title?: string;
    type?: string;
    thumbnail?: { source?: string; width?: number; height?: number };
    originalimage?: { source?: string; width?: number; height?: number };
  }>(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`, signal);
  if (!data || data.type === "disambiguation") return null;
  if (BAD_ASSET.test(data.title || title)) return null;
  const src = data.originalimage?.source || data.thumbnail?.source;
  const w = data.originalimage?.width || data.thumbnail?.width;
  const h = data.originalimage?.height || data.thumbnail?.height;
  const url = usableThumb(src, data.title || title);
  if (!url) return null;
  if (w != null && w < minWidth) return null;
  const ok = await validateImageUrl(url, {
    minWidth,
    knownWidth: w,
    knownHeight: h,
    signal,
  });
  if (!ok) return null;
  return {
    url: ok.url,
    title: data.title || title,
    attribution: `Wikipedia ${lang}`,
    query: title,
    fileKey: fileKeyOf(data.title, url),
    width: ok.width ?? w,
    height: ok.height ?? h,
    label: "place",
  };
}

export type ActivityImageResult = {
  byActivity: Map<ActivityImageKey, GuideImage>;
  cityFallbacks: GuideImage[];
  heroCityImage: GuideImage | null;
  ms: number;
  resolved: number;
  placeholders: number;
};

/**
 * Resolve activity/stay images with:
 * - 25s global budget
 * - uniqueness by Commons File: key
 * - server validation before return
 * - no soft-reuse across places
 */
export async function fetchActivityImageMap(
  plan: ItineraryPlan,
): Promise<ActivityImageResult> {
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), IMAGE_BUDGET_MS);
  const signal = ac.signal;

  const jobs: { city: string; activity: string; key: ActivityImageKey }[] = [];
  const seenJob = new Set<string>();
  const pushJob = (city: string, name: string) => {
    const c = city.trim() || "destino";
    const n = name.trim();
    if (!n) return;
    const k = keyFor(c, n);
    if (seenJob.has(k)) return;
    seenJob.add(k);
    jobs.push({ city: c, activity: n, key: k });
  };
  for (const stay of plan.stays || []) pushJob(stay.city || "", stay.name || "");
  for (const day of plan.days || []) {
    for (const a of day.activities || []) pushJob(day.city || "", a.name || "");
  }

  const capped = jobs.slice(0, 56);
  const cities = [
    ...new Set(
      (plan.days || []).map((d) => (d.city || "").trim()).filter(Boolean),
    ),
  ].slice(0, 4);

  const withCandidates = capped.map((job) => ({
    ...job,
    candidates: titleCandidates(job.activity, job.city),
  }));
  const allTitles = withCandidates.flatMap((j) => j.candidates);

  let esPages = new Map<string, PageThumb>();
  let enPages = new Map<string, PageThumb>();
  try {
    [esPages, enPages] = await Promise.all([
      batchPageImages(allTitles, "es", signal),
      batchPageImages(allTitles, "en", signal),
    ]);
  } catch {
    /* budget */
  }

  const byActivity = new Map<ActivityImageKey, GuideImage>();
  const usedFiles = new Set<string>();

  const accept = async (
    job: (typeof withCandidates)[number],
    thumb: PageThumb,
  ): Promise<boolean> => {
    if (signal.aborted) return false;
    if (thumb.fileKey && usedFiles.has(thumb.fileKey)) return false;
    if (thumb.width != null && thumb.width < CARD_MIN_W) return false;
    const ok = await validateImageUrl(thumb.url, {
      minWidth: CARD_MIN_W,
      knownWidth: thumb.width,
      knownHeight: thumb.height,
      signal,
    });
    if (!ok) return false;
    if (thumb.fileKey) usedFiles.add(thumb.fileKey);
    byActivity.set(job.key, {
      url: ok.url,
      title: thumb.title,
      attribution: "Wikipedia",
      query: `${job.city}::${job.activity}`,
      fileKey: thumb.fileKey,
      width: ok.width ?? thumb.width,
      height: ok.height ?? thumb.height,
      label: "place",
    });
    return true;
  };

  for (const job of withCandidates) {
    if (signal.aborted) break;
    let best: { score: number; thumb: PageThumb } | null = null;
    for (const cand of job.candidates) {
      const thumb =
        esPages.get(norm(cand)) || enPages.get(norm(cand)) || null;
      if (!thumb) continue;
      if (thumb.fileKey && usedFiles.has(thumb.fileKey)) continue;
      const score = scoreCandidate(cand, thumb.title, job.activity, job.city);
      if (!best || score > best.score) best = { score, thumb };
    }
    if (!best || best.score < 3) continue;
    await accept(job, best.thumb);
  }

  const misses = withCandidates.filter((j) => !byActivity.has(j.key));
  async function fillMiss(job: (typeof withCandidates)[number]) {
    if (signal.aborted) return;
    for (const cand of job.candidates.slice(0, 3)) {
      for (const lang of ["es", "en"] as const) {
        const sum = await wikiSummaryThumb(cand, lang, signal, CARD_MIN_W);
        if (
          sum &&
          (!sum.fileKey || !usedFiles.has(sum.fileKey)) &&
          !conflictsWithCity(sum.title, job.city)
        ) {
          if (sum.fileKey) usedFiles.add(sum.fileKey);
          byActivity.set(job.key, {
            ...sum,
            query: `${job.city}::${job.activity}`,
          });
          return;
        }
      }
    }
    const core = landmarkCore(job.activity) || job.activity;
    const queries = [
      `${core} ${job.city}`,
      core.length > 3 ? core : "",
      /museo|museum/i.test(job.activity) ? `${job.city} museum` : "",
      /parque|park|jard/i.test(job.activity) ? `${job.city} park` : "",
    ].filter((q) => q.length > 3);
    for (const q of queries) {
      if (signal.aborted) return;
      const img = await commonsPhoto(q, usedFiles, job.city, signal);
      if (img) {
        byActivity.set(job.key, {
          ...img,
          query: `${job.city}::${job.activity}`,
        });
        return;
      }
    }
    if (isOpenverseEnabled()) {
      for (const q of queries.slice(0, 2)) {
        const img = await openversePhoto(q, usedFiles, signal);
        if (img && !conflictsWithCity(img.title, job.city)) {
          byActivity.set(job.key, {
            ...img,
            query: `${job.city}::${job.activity}`,
          });
          return;
        }
      }
    }
  }

  for (let i = 0; i < misses.length; i += 4) {
    if (signal.aborted) break;
    await Promise.all(misses.slice(i, i + 4).map((j) => fillMiss(j)));
  }

  // City hero candidates (≥1280)
  let heroCityImage: GuideImage | null = null;
  const cityFallbacks: GuideImage[] = [];
  for (const city of cities) {
    if (signal.aborted) break;
    for (const lang of ["es", "en"] as const) {
      const sum = await wikiSummaryThumb(city, lang, signal, HERO_MIN_W);
      if (sum && (!sum.fileKey || !usedFiles.has(sum.fileKey))) {
        if (sum.fileKey) usedFiles.add(sum.fileKey);
        const img = { ...sum, query: `${city}::hero`, label: "place" as const };
        if (!heroCityImage) heroCityImage = img;
        cityFallbacks.push(img);
        break;
      }
    }
    if (!heroCityImage) {
      const img = await commonsPhoto(
        `${city} skyline`,
        usedFiles,
        city,
        signal,
        HERO_MIN_W,
      );
      if (img) {
        heroCityImage = { ...img, query: `${city}::hero` };
        cityFallbacks.push(heroCityImage);
      }
    }
  }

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
