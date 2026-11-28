/** Wikimedia-compliant User-Agent from env (never hardcode contact). */

export function travelPlannerUserAgent(): string {
  const url =
    process.env.APP_PUBLIC_URL?.trim() || "https://www.paupedrejon.com";
  const email =
    process.env.APP_CONTACT_EMAIL?.trim() || "contact@example.com";
  return `PortfolioTravelPlanner/1.0 (${url}; ${email})`;
}

export function wikimediaHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  const ua = travelPlannerUserAgent();
  return {
    "User-Agent": ua,
    "Api-User-Agent": ua,
    Accept: "application/json",
    ...extra,
  };
}

export function isOpenverseEnabled(): boolean {
  const v = process.env.ENABLE_OPENVERSE?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}
