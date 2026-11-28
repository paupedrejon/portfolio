/** Escape + URL allowlists for guide HTML (LLM / external strings). */

export function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/\r?\n/g, " ");
}

const IMAGE_HOSTS = [
  "upload.wikimedia.org",
  "commons.wikimedia.org",
  "thumb.wikimedia.org",
  "i.ytimg.com",
  "img.youtube.com",
  "images.pexels.com",
  "images.unsplash.com",
  "api.openverse.org",
];

const LINK_HOSTS = [
  "www.booking.com",
  "booking.com",
  "www.airbnb.es",
  "www.airbnb.com",
  "airbnb.es",
  "airbnb.com",
  "www.skyscanner.es",
  "www.skyscanner.com",
  "www.google.com",
  "www.getyourguide.com",
  "www.flixbus.es",
  "www.thetrainline.com",
  "www.youtube.com",
  "youtube.com",
  "youtu.be",
  "www.youtube-nocookie.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
];

function hostAllowed(hostname: string, allow: string[]): boolean {
  const h = hostname.toLowerCase();
  return allow.some((a) => h === a || h.endsWith(`.${a}`));
}

/** Returns safe https URL or empty string. */
export function safeHttpsUrl(
  raw: string,
  kind: "image" | "link" | "any-https" = "link",
): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return "";
  }
  if (u.protocol !== "https:") return "";
  if (kind === "any-https") return u.toString();
  const allow = kind === "image" ? IMAGE_HOSTS : [...LINK_HOSTS, ...IMAGE_HOSTS];
  if (!hostAllowed(u.hostname, allow)) return "";
  // Block javascript:/data: already via protocol; strip credentials
  u.username = "";
  u.password = "";
  return u.toString();
}

/** Constant only — never interpolate user/LLM strings into this. */
export const GUIDE_CSP =
  "default-src 'none'; img-src https: data:; media-src https:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com; child-src https://www.youtube.com https://www.youtube-nocookie.com; script-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
