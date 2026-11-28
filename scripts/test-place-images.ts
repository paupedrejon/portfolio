/**
 * Fixture tests for Fase 2 place matching (no network).
 * Run: npm run test:place-images
 */
import assert from "node:assert/strict";
import {
  commonsNameMatch,
  isEventCommonsTitle,
  nameMatchesPlace,
  parsePlaceRef,
  descriptionMentionsCity,
  coordsWithinKm,
  isPlaceholderOnlyKind,
  commonsAllowedForKind,
} from "../lib/viajes/place-match";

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

console.log("place-match fixtures");

check("Central Park place → name matches wiki title", () => {
  const place = parsePlaceRef({
    name: "Central Park",
    kind: "park",
    wikiTitle: "Central Park",
    cityEn: "New York City",
  });
  assert.ok(place);
  assert.equal(place!.wikiTitle, "Central Park");
  assert.ok(nameMatchesPlace("Central Park", place!.name!));
  assert.ok(nameMatchesPlace("Central Park (New York City)", "Central Park"));
});

check("Daniel (restaurant) accepted by name match", () => {
  assert.ok(nameMatchesPlace("Daniel (restaurant)", "Daniel"));
  const place = parsePlaceRef({
    name: "Daniel",
    kind: "restaurant",
    wikiTitle: "Daniel (restaurant)",
    cityEn: "New York City",
  });
  assert.ok(place);
  assert.ok(isPlaceholderOnlyKind(place!.kind)); // Commons forbidden
  assert.equal(commonsAllowedForKind(place!.kind), false);
});

check("Almuerzo en Daniel without place core does not match Daniel page", () => {
  // landmarkCore leftover must not steal Daniel (restaurant)
  assert.equal(nameMatchesPlace("Daniel (restaurant)", "en Daniel"), false);
});

check("ONU summit Commons file rejected for name Daniel", () => {
  const file =
    "SESIÓN PLENARIA DE LA CUMBRE DEL FUTURO en NUEVA YORK, 23 DE SEPTIEMBRE DE 2024 - 3.jpg";
  assert.ok(isEventCommonsTitle(file));
  assert.equal(commonsNameMatch(file, "Daniel", "New York City"), false);
});

check("city mention alone never passes commonsNameMatch", () => {
  assert.equal(
    commonsNameMatch(
      "File:Nueva York skyline from Brooklyn.jpg",
      "Daniel",
      "New York City",
    ),
    false,
  );
});

check("disambiguation-style title still name-matches but location uses description", () => {
  assert.ok(descriptionMentionsCity("French restaurant in New York City", "New York City"));
  assert.equal(
    descriptionMentionsCity("City in Australia", "New York City"),
    false,
  );
});

check("coords within 30 km", () => {
  // Central Park ≈ 40.78,-73.97; Midtown ≈ 40.75,-73.98
  assert.ok(
    coordsWithinKm(
      { lat: 40.7829, lon: -73.9654 },
      { lat: 40.7128, lon: -74.006 },
      30,
    ),
  );
  // Paris vs NYC
  assert.equal(
    coordsWithinKm(
      { lat: 48.8566, lon: 2.3522 },
      { lat: 40.7128, lon: -74.006 },
      30,
    ),
    false,
  );
});

check("parsePlaceRef ignores invalid", () => {
  assert.equal(parsePlaceRef(null), null);
  assert.equal(parsePlaceRef({ name: "X" }), null); // no cityEn
  assert.equal(parsePlaceRef({ cityEn: "Paris", kind: "nope" })?.kind, "other");
});

check("cafe without name → placeholder-only kind", () => {
  const place = parsePlaceRef({
    name: null,
    kind: "cafe",
    wikiTitle: null,
    cityEn: "Paris",
  });
  assert.ok(place);
  assert.equal(place!.name, null);
  assert.ok(isPlaceholderOnlyKind(place!.kind));
});

check("park allows Commons", () => {
  assert.ok(commonsAllowedForKind("park"));
  assert.ok(
    commonsNameMatch(
      "File:Central Park, New York City.jpg",
      "Central Park",
      "New York City",
    ),
  );
});

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nAll place-image fixture checks passed");
