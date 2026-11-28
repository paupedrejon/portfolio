/**
 * Regenera guías de aceptación (NYC / París / Malé) y prepara auditoría.
 * Usage: npx tsx scripts/generate-acceptance-guides.ts
 */
import { mkdir, writeFile, readdir } from "fs/promises";
import path from "path";
import { config } from "dotenv";

config({ path: ".env.local" });
config({ path: ".env" });

async function main() {
  const { generateTravelGuide } = await import("../lib/viajes/generate-guide");
  const outDir = path.join(process.cwd(), ".tmp", "guides", "acceptance");
  await mkdir(outDir, { recursive: true });

  const cases = [
    {
      slug: "nyc",
      input: {
        origin: "Madrid",
        destination: "Nueva York",
        destinations: [] as string[],
        dateMode: "exact" as const,
        startDate: "2027-09-10",
        endDate: "2027-09-16",
        luxury: 5,
        travelers: 2,
        interests: ["food", "culture", "nightlife"],
        transport: "flexible" as const,
        locale: "es",
      },
    },
    {
      slug: "paris",
      input: {
        origin: "Valencia",
        destination: "París",
        destinations: [] as string[],
        dateMode: "exact" as const,
        startDate: "2027-04-12",
        endDate: "2027-04-18",
        luxury: 3,
        travelers: 3,
        interests: ["culture", "food", "museums"],
        transport: "flexible" as const,
        locale: "es",
      },
    },
    {
      slug: "male",
      input: {
        origin: "Madrid",
        destination: "Malé",
        destinations: [] as string[],
        dateMode: "flexible" as const,
        flexibleMonth: "2027-05",
        daysMin: 5,
        daysMax: 5,
        luxury: 4,
        travelers: 2,
        interests: ["relaxation", "nature"],
        transport: "flexible" as const,
        locale: "es",
      },
    },
  ];

  for (const c of cases) {
    console.log(`\n=== Generating ${c.slug} ===`);
    const guide = await generateTravelGuide(c.input);
    const file = path.join(outDir, `${c.slug}.html`);
    await writeFile(file, guide.html, "utf8");
    await writeFile(
      path.join(outDir, `${c.slug}.meta.json`),
      JSON.stringify(
        {
          title: guide.title,
          cities: guide.cities,
          timings: guide.timings,
          images: guide.images.length,
          videos: guide.videos.length,
        },
        null,
        2,
      ),
      "utf8",
    );
    console.log(`saved ${file}`, guide.timings, guide.cities);
  }

  const files = (await readdir(outDir))
    .filter((f) => f.endsWith(".html"))
    .map((f) => path.join(outDir, f));
  console.log("\nRun: npm run audit:images --", files.map((f) => `"${f}"`).join(" "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
