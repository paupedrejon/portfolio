/**
 * Regenera guías de aceptación Fase 1 (París + Malé) y corre auditoría.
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

  const timingRows: {
    slug: string;
    geminiMs: number;
    tavilyMs: number;
    imagesMs: number;
    totalMs: number;
    cities: string[];
  }[] = [];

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
    timingRows.push({
      slug: c.slug,
      ...guide.timings,
      cities: guide.cities,
    });
    console.log(
      `saved ${file} · cities=${guide.cities.join(", ")} · timings`,
      guide.timings,
    );
  }

  console.log("\n=== Timings ===");
  for (const t of timingRows) {
    console.log(
      `${t.slug}: gemini=${t.geminiMs}ms tavily=${t.tavilyMs}ms images=${t.imagesMs}ms total=${t.totalMs}ms · ${t.cities.join(" · ")}`,
    );
  }

  // List acceptance files for audit
  const files = (await readdir(outDir))
    .filter((f) => f.endsWith(".html"))
    .map((f) => path.join(outDir, f));
  console.log("\nRun: npm run audit:images --", files.map((f) => `"${f}"`).join(" "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
