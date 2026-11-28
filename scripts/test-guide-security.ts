/**
 * Security checks for guide HTML escaping + URL allowlist + CSP + sandbox.
 * Run: npm run test:guide-security
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  escapeHtml,
  escapeAttr,
  safeHttpsUrl,
  GUIDE_CSP,
} from "../lib/viajes/safe-html";
import { renderGuideHtml } from "../lib/viajes/render-guide";
import type { ItineraryPlan } from "../lib/viajes/itinerary-schema";
import type { BookingLinks } from "../lib/viajes/booking-links";

let failed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(err);
  }
}

console.log("safe-html");
check("escapeHtml strips tags", () => {
  assert.equal(
    escapeHtml(`<img src=x onerror=alert(1)>`),
    `&lt;img src=x onerror=alert(1)&gt;`,
  );
});
check("escapeHtml escapes quotes", () => {
  assert.equal(
    escapeHtml(`"><svg onload=alert(1)>`),
    `&quot;&gt;&lt;svg onload=alert(1)&gt;`,
  );
});
check("escapeAttr flattens newlines", () => {
  assert.equal(escapeAttr("a\nb"), "a b");
});
check("rejects javascript: urls", () => {
  assert.equal(safeHttpsUrl("javascript:alert(1)", "link"), "");
  assert.equal(safeHttpsUrl("javascript:alert(1)", "image"), "");
});
check("rejects data: urls for links/images", () => {
  assert.equal(
    safeHttpsUrl("data:text/html,<script>alert(1)</script>", "link"),
    "",
  );
});
check("allows booking https", () => {
  const u = safeHttpsUrl(
    "https://www.booking.com/searchresults.html?ss=Paris",
    "link",
  );
  assert.ok(u.startsWith("https://www.booking.com/"));
});
check("allows wikimedia images", () => {
  const u = safeHttpsUrl(
    "https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg",
    "image",
  );
  assert.ok(u.includes("upload.wikimedia.org"));
});
check("blocks evil image host", () => {
  assert.equal(safeHttpsUrl("https://evil.example/x.jpg", "image"), "");
});
check("CSP has script-src none", () => {
  assert.match(GUIDE_CSP, /script-src 'none'/);
  assert.match(GUIDE_CSP, /default-src 'none'/);
});

console.log("renderGuideHtml XSS");
const evilPlan = {
  title: `Paris"><img src=x onerror=alert(1)>`,
  tagline: `<svg onload=alert(2)>`,
  luxuryLabel: `Lux<script>alert(3)</script>`,
  palette: { bg: "#fff", ink: "#111", accent: "#a00", paper: "#faf7f2" },
  transport: { outbound: "VLC→CDG", inbound: "CDG→VLC" },
  budget: [{ label: "Total", amount: "430" }],
  budgetPerPerson: "430",
  stays: [
    {
      city: `Paris"><svg/onload=alert(5)>`,
      name: `<img src=x onerror=alert(6)>`,
      nights: "3",
      nightly: "100",
      price: "300",
      platform: "booking" as const,
      vibe: `Nice`,
    },
  ],
  days: [
    {
      title: `Día 1"><img src=x onerror=alert(8)>`,
      city: "Paris",
      summary: `<script>alert(9)</script>`,
      activities: [
        {
          time: "10:00",
          name: `Louvre"><img src=x onerror=alert(10)>`,
          tip: `Detalle <script>alert(11)</script>`,
          price: "20",
        },
      ],
    },
  ],
  legs: [],
  disclaimer: `Tip <img src=x onerror=alert(12)>`,
} satisfies ItineraryPlan;

const booking = {
  tripStart: "2027-04-12",
  tripEnd: "2027-04-18",
  flightsSkyscanner: "https://www.skyscanner.es/transport/flights/vlc/pari/",
  flightsGoogle: "https://www.google.com/travel/flights",
  hotelsBooking: "https://www.booking.com/searchresults.html?ss=Paris",
  hotelsAirbnb: "https://www.airbnb.com/s/Paris/homes",
  activitiesGetYourGuide: "https://www.getyourguide.com/paris-l16/",
  trainsTrainline: "https://www.thetrainline.com/",
  busFlixbus: "https://www.flixbus.es/",
  stays: [
    {
      city: "Paris",
      checkin: "2027-04-12",
      checkout: "2027-04-18",
      nights: 6,
      booking: "https://www.booking.com/searchresults.html?ss=Paris",
      airbnb: "https://www.airbnb.com/s/Paris/homes",
      getYourGuide: "https://www.getyourguide.com/paris-l16/",
    },
  ],
  legs: [],
} as BookingLinks;

const html = renderGuideHtml({
  plan: evilPlan,
  images: [],
  videos: [],
  activityImages: new Map(),
  consultedAt: new Date().toISOString(),
  destination: `Paris"><img src=x onerror=alert(99)>`,
  origin: "Valencia",
  locale: "es",
  travelers: 3,
  luxury: 3,
  booking,
});

check("CSP meta is first in head", () => {
  const head = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] || "";
  assert.match(
    head.trimStart(),
    /^<meta http-equiv="Content-Security-Policy"/i,
  );
});
check("CSP quotes are real ASCII quotes (not HTML entities)", () => {
  assert.match(html, /content="default-src 'none';/);
  assert.doesNotMatch(html, /Content-Security-Policy[^>]*&#39;/);
});
check("no raw onerror attribute in tags", () => {
  // Escaped text may still contain the substring; ban it only as a real attribute
  assert.doesNotMatch(html, /<[^>]*\bonerror\s*=/i);
});
check("no raw script tags from payload", () => {
  assert.doesNotMatch(html, /<script>alert/i);
});
check("escaped payloads visible as text entities", () => {
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});
check("javascript href/src neutralized", () => {
  const badBooking = {
    ...booking,
    hotelsBooking: "javascript:alert(3)",
  } as unknown as BookingLinks;
  const bad = renderGuideHtml({
    plan: evilPlan,
    images: [
      {
        url: "javascript:alert(1)",
        title: "x",
        attribution: "x",
        query: "x",
      },
    ],
    videos: [],
    activityImages: new Map([
      [
        "paris::louvre",
        {
          url: "javascript:alert(2)",
          title: "x",
          attribution: "x",
          query: "x",
        },
      ],
    ]),
    consultedAt: new Date().toISOString(),
    destination: "Paris",
    origin: "Valencia",
    locale: "es",
    travelers: 3,
    luxury: 3,
    booking: badBooking,
  });
  assert.doesNotMatch(bad, /href="javascript:/i);
  assert.doesNotMatch(bad, /src="javascript:/i);
});

console.log("sandbox");
check("GuidePreview sandbox policy", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components/viajes/GuidePreview.tsx"),
    "utf8",
  );
  const m = src.match(/sandbox="([^"]+)"/);
  assert.ok(m, "sandbox attribute present");
  const tokens = m![1].split(/\s+/);
  assert.ok(tokens.includes("allow-scripts"), "allow-scripts kept for YT embed");
  // allow-same-origin required: without it the hero YouTube embed stays blank
  assert.ok(
    tokens.includes("allow-same-origin"),
    "allow-same-origin required for hero video in srcDoc",
  );
  console.log(
    "    ⚠ allow-same-origin + allow-scripts: mitigado con CSP meta + escape/allowlist",
  );
});

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nAll security checks passed");
