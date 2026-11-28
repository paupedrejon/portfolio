/**
 * Audit guide HTML for image quality.
 * Usage: npx tsx scripts/audit-images.ts path/to/guide.html [...]
 *    or: npm run audit:images -- path/to/guide.html
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });
import { travelPlannerUserAgent } from "../lib/viajes/http-ua";

type ImgHit = {
  src: string;
  alt: string;
  context: string;
};

type FileReport = {
  file: string;
  totalSlots: number;
  withPhoto: number;
  placeholders: number;
  fotoLugar: number;
  pctFotoLugar: number;
  pctPlaceholder: number;
  broken: number;
  duplicates: number;
  suspiciousCountry: number;
  notes: string[];
  timingsHint?: string;
};

const COUNTRY_HINTS: { re: RegExp; label: string }[] = [
  { re: /maldives|mal[eé]|maldiv/i, label: "Maldives" },
  { re: /paris|france|louvre|eiffel|orsay|seine/i, label: "France" },
  { re: /launceston|tasmania|australia|sydney|melbourne/i, label: "Australia" },
  { re: /tokyo|kyoto|osaka|japan/i, label: "Japan" },
  { re: /new.?york|nyc|manhattan/i, label: "USA" },
  { re: /london|westminster|england|uk\b/i, label: "UK" },
  { re: /rome|roma|italy|italia/i, label: "Italy" },
  { re: /bangkok|thailand/i, label: "Thailand" },
  { re: /dubai|uae|emirates/i, label: "UAE" },
  { re: /cairo|egypt/i, label: "Egypt" },
  { re: /beijing|china|shanghai/i, label: "China" },
  { re: /toronto|vancouver|canada/i, label: "Canada" },
  { re: /singapore/i, label: "Singapore" },
  { re: /moscow|russia/i, label: "Russia" },
];

function extractImgs(html: string): ImgHit[] {
  const out: ImgHit[] = [];
  const re = /<img\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const src = /src=["']([^"']*)["']/i.exec(attrs)?.[1] || "";
    const alt = /alt=["']([^"']*)["']/i.exec(attrs)?.[1] || "";
    const start = Math.max(0, m.index - 180);
    const context = html.slice(start, m.index + 80).replace(/\s+/g, " ");
    out.push({ src, alt, context });
  }
  return out;
}

function countPlaceholders(html: string): number {
  const empty = (html.match(/class="ph ph-empty"/g) || []).length;
  const fallbackOnly = (html.match(/class="ph"/g) || []).length;
  // ph-empty is definitive; also count .ph without <img
  const phBlocks = html.match(/<div class="ph[^"]*"[^>]*>[\s\S]*?<\/div>/gi) || [];
  let noImg = 0;
  for (const b of phBlocks) {
    if (!/<img\b/i.test(b)) noImg += 1;
  }
  return Math.max(empty, noImg, fallbackOnly - (html.match(/class="ph"/g) || []).length + empty);
}

function countPhotoSlots(html: string): { slots: number; withPhoto: number; placeholders: number } {
  const phBlocks = html.match(/<div class="ph[^"]*"[\s\S]*?<\/div>/gi) || [];
  let withPhoto = 0;
  let placeholders = 0;
  for (const b of phBlocks) {
    if (/<img\b[^>]*\bsrc=["']https?:\/\//i.test(b)) withPhoto += 1;
    else placeholders += 1;
  }
  // Hero poster counts separately if present
  const heroPoster = /class="hero-poster"[^>]*src=["']https?:\/\//i.test(html) ? 1 : 0;
  return {
    slots: phBlocks.length + (heroPoster && !phBlocks.some((b) => b.includes("hero-poster")) ? 0 : 0),
    withPhoto: withPhoto + heroPoster,
    placeholders,
  };
}

function fileKeyFromUrl(url: string): string {
  try {
    const u = new URL(url);
    // YouTube thumbs all named maxresdefault.jpg — key by video id path
    if (/ytimg\.com|youtube\.com/i.test(u.hostname)) {
      return u.pathname;
    }
    const m = u.pathname.match(/\/([^/]+\.(jpe?g|png|webp))$/i);
    if (m) {
      const name = decodeURIComponent(m[1]).replace(/^\d+px-/i, "");
      return `File:${name}`;
    }
    return u.pathname;
  } catch {
    /* ignore */
  }
  return url.split("?")[0];
}

function guessExpectedCountry(html: string, file: string): string | null {
  const blob = `${file} ${html.slice(0, 2500)}`;
  for (const h of COUNTRY_HINTS) {
    if (h.re.test(blob)) return h.label;
  }
  return null;
}

function countryOfUrl(url: string, alt: string, context: string): string | null {
  const blob = `${url} ${alt} ${context}`;
  for (const h of COUNTRY_HINTS) {
    if (h.re.test(blob)) return h.label;
  }
  return null;
}

async function headOk(url: string): Promise<boolean> {
  if (!url || !/^https:\/\//i.test(url)) return false;
  const ua = travelPlannerUserAgent();
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: { "User-Agent": ua, Accept: "image/*,*/*" },
      signal: AbortSignal.timeout(8000),
      redirect: "follow",
    });
    if (res.ok) {
      const ct = res.headers.get("content-type") || "";
      if (/image\/(jpeg|jpg|png|webp)/i.test(ct)) return true;
      if (!ct) return true;
    }
    if (res.status === 403 || res.status === 405) {
      const get = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": ua,
          Accept: "image/*,*/*",
          Range: "bytes=0-1023",
        },
        signal: AbortSignal.timeout(8000),
        redirect: "follow",
      });
      return get.ok || get.status === 206;
    }
    return false;
  } catch {
    return false;
  }
}

async function auditFile(path: string): Promise<FileReport> {
  const html = readFileSync(path, "utf8");
  const imgs = extractImgs(html).filter((i) => i.src);
  const slots = countPhotoSlots(html);
  // Duplicates = same Commons/card photo twice. Hero YT poster + gallery thumb
  // of the same video id is expected and excluded.
  const cardImgs = imgs.filter((i) => !/ytimg\.com|youtube\.com/i.test(i.src));
  const keys = cardImgs.map((i) => fileKeyFromUrl(i.src));
  const seen = new Set<string>();
  let duplicates = 0;
  for (const k of keys) {
    if (!k) continue;
    if (seen.has(k)) duplicates += 1;
    else seen.add(k);
  }

  const expected = guessExpectedCountry(html, path);
  let suspiciousCountry = 0;
  const notes: string[] = [];
  if (expected) {
    for (const img of imgs) {
      const got = countryOfUrl(img.src, img.alt, img.context);
      if (got && got !== expected) {
        // Soft: only flag strong mismatches (activity cards, not video thumbs)
        if (!/ytimg|youtube/i.test(img.src)) {
          suspiciousCountry += 1;
          notes.push(`posible otro país: expected=${expected} got=${got} · ${img.src.slice(0, 90)}`);
        }
      }
    }
  }

  let broken = 0;
  const batch = 6;
  for (let i = 0; i < imgs.length; i += batch) {
    const chunk = imgs.slice(i, i + batch);
    const results = await Promise.all(chunk.map((img) => headOk(img.src)));
    for (let j = 0; j < results.length; j++) {
      if (!results[j]) {
        broken += 1;
        notes.push(`rota: ${chunk[j].src.slice(0, 120)}`);
      }
    }
  }

  const totalSlots = Math.max(slots.slots, slots.withPhoto + slots.placeholders);
  const fotoLugar = (html.match(/Foto del lugar/g) || []).length;
  const pct = (n: number) =>
    totalSlots ? Math.round((n / totalSlots) * 100) : 0;
  return {
    file: path,
    totalSlots,
    withPhoto: slots.withPhoto,
    placeholders: slots.placeholders,
    fotoLugar,
    pctFotoLugar: pct(fotoLugar),
    pctPlaceholder: pct(slots.placeholders),
    broken,
    duplicates,
    suspiciousCountry,
    notes: notes.slice(0, 12),
  };
}

function printTable(reports: FileReport[]) {
  const pad = (s: string | number, n: number) => String(s).padEnd(n).slice(0, n);
  console.log("");
  console.log(
    pad("archivo", 18) +
      pad("slots", 7) +
      pad("%lugar", 8) +
      pad("%ph", 6) +
      pad("rotas", 7) +
      pad("dup", 6) +
      pad("país?", 7),
  );
  console.log("-".repeat(60));
  for (const r of reports) {
    const name = r.file.replace(/\\/g, "/").split("/").slice(-1)[0];
    console.log(
      pad(name, 18) +
        pad(r.totalSlots, 7) +
        pad(`${r.pctFotoLugar}%`, 8) +
        pad(`${r.pctPlaceholder}%`, 6) +
        pad(r.broken, 7) +
        pad(r.duplicates, 6) +
        pad(r.suspiciousCountry, 7),
    );
    for (const n of r.notes) console.log(`  · ${n}`);
  }
  console.log("");
  const ok = reports.every((r) => r.broken === 0 && r.duplicates === 0);
  console.log(ok ? "PASS: 0 rotas, 0 duplicadas" : "FAIL: hay rotas o duplicadas");
  process.exitCode = ok ? 0 : 1;
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  if (args.length === 0) {
    console.error("Uso: npm run audit:images -- <guia.html> [...]");
    process.exit(1);
  }
  const reports: FileReport[] = [];
  for (const a of args) {
    reports.push(await auditFile(resolve(a)));
  }
  printTable(reports);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
