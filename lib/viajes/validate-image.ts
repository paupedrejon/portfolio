import { imageSize } from "image-size";
import { travelPlannerUserAgent } from "./http-ua";

export type ValidatedImage = {
  url: string;
  contentType: string;
  bytes: number;
  width?: number;
  height?: number;
};

const memoryCache = new Map<string, ValidatedImage | null>();
let inflight = 0;
const queue: (() => void)[] = [];

async function withConcurrency<T>(limit: number, fn: () => Promise<T>): Promise<T> {
  if (inflight >= limit) {
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  inflight += 1;
  try {
    return await fn();
  } finally {
    inflight -= 1;
    const next = queue.shift();
    if (next) next();
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  let last: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new Error("aborted");
    const res = await fetch(url, { ...init, signal });
    last = res;
    if (res.status !== 429) return res;
    const ra = Number(res.headers.get("Retry-After") || "1");
    await sleep(Math.min(5000, Math.max(500, ra * 1000)));
  }
  return last!;
}

function isAllowedImageType(ct: string): boolean {
  return /image\/(jpeg|jpg|png|webp)/i.test(ct);
}

/**
 * Validate a remote image URL before embedding in guide HTML.
 * HEAD first; on 403/405, GET with Range bytes=0-65535.
 * Requires status 200 (or 206 for range), image/* mime, ≥10KB when known.
 */
export async function validateImageUrl(
  url: string,
  opts?: {
    minWidth?: number;
    knownWidth?: number;
    knownHeight?: number;
    signal?: AbortSignal;
  },
): Promise<ValidatedImage | null> {
  if (!url || !/^https:\/\//i.test(url)) return null;
  // Strip tracking junk that sometimes breaks Wikimedia CDN
  try {
    const clean = new URL(url);
    clean.search = "";
    clean.hash = "";
    url = clean.toString();
  } catch {
    return null;
  }
  if (memoryCache.has(url)) return memoryCache.get(url) || null;

  return withConcurrency(4, async () => {
    if (memoryCache.has(url)) return memoryCache.get(url) || null;

    const ua = travelPlannerUserAgent();
    const minWidth = opts?.minWidth ?? 640;
    // 5s per URL; also honour caller abort (e.g. 25s image budget)
    const timeout = AbortSignal.timeout(5000);
    const signal = opts?.signal
      ? AbortSignal.any([opts.signal, timeout])
      : timeout;

    try {
      let contentType = "";
      let bytes = 0;
      let width = opts?.knownWidth;
      let height = opts?.knownHeight;
      let buffer: Buffer | null = null;

      const head = await fetchWithRetry(
        url,
        {
          method: "HEAD",
          headers: { "User-Agent": ua, Accept: "image/*,*/*" },
          redirect: "follow",
        },
        signal,
      );

      if (head.ok) {
        contentType = head.headers.get("content-type") || "";
        bytes = Number(head.headers.get("content-length") || "0");
        if (!isAllowedImageType(contentType)) {
          memoryCache.set(url, null);
          return null;
        }
        if (bytes > 0 && bytes < 10_000) {
          memoryCache.set(url, null);
          return null;
        }
      }

      const needGet =
        !head.ok ||
        head.status === 403 ||
        head.status === 405 ||
        !bytes ||
        (!width && !opts?.knownWidth);

      if (needGet || head.status === 403 || head.status === 405) {
        const get = await fetchWithRetry(
          url,
          {
            method: "GET",
            headers: {
              "User-Agent": ua,
              Accept: "image/*,*/*",
              Range: "bytes=0-65535",
            },
            redirect: "follow",
          },
          signal,
        );
        if (!(get.ok || get.status === 206)) {
          memoryCache.set(url, null);
          return null;
        }
        contentType = get.headers.get("content-type") || contentType;
        if (!isAllowedImageType(contentType)) {
          memoryCache.set(url, null);
          return null;
        }
        const ab = await get.arrayBuffer();
        buffer = Buffer.from(ab);
        const cl = Number(get.headers.get("content-length") || "0");
        // For 206, content-length is the range; Content-Range has total
        const cr = get.headers.get("content-range");
        const total = cr?.match(/\/(\d+)$/)?.[1];
        bytes = total ? Number(total) : Math.max(bytes, cl, buffer.length);
        if (bytes > 0 && bytes < 10_000 && get.status !== 206) {
          memoryCache.set(url, null);
          return null;
        }
        if (!width || !height) {
          try {
            const dim = imageSize(buffer);
            if (dim.width) width = dim.width;
            if (dim.height) height = dim.height;
          } catch {
            /* ignore */
          }
        }
      }

      if (width != null && width < minWidth) {
        memoryCache.set(url, null);
        return null;
      }
      // If we never got dimensions from API or buffer, discard
      if (width == null && !opts?.knownWidth) {
        memoryCache.set(url, null);
        return null;
      }

      const out: ValidatedImage = {
        url,
        contentType,
        bytes,
        width: width ?? opts?.knownWidth,
        height: height ?? opts?.knownHeight,
      };
      memoryCache.set(url, out);
      return out;
    } catch {
      memoryCache.set(url, null);
      return null;
    }
  });
}

export function clearImageValidationCache() {
  memoryCache.clear();
}
