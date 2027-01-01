// Guards the plates site (.github/workflows/plates.yml): whether a rebuild is due, and whether what was built is complete.
//
//   tsx scripts/check-plates.ts due     # "due=1" when skycake-plates.pages.dev lacks the maps/ cycle and FAA d-TPP is live
//   tsx scripts/check-plates.ts built   # stops when plates/ is incomplete or over Cloudflare Pages' file limit
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { dtppCode, referencedPlates } from "./build-plates.js";

const ROOT = join(import.meta.dirname, "..");
const SITE = "https://skycake-plates.pages.dev";
const OUT = join(ROOT, "plates");

type PlatesIndex = { cycle: string; files: string[] };

async function liveIndex(): Promise<PlatesIndex | null> {
  try {
    const res = await fetch(`${SITE}/index.json?at=${Date.now()}`, { signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${res.status} for ${SITE}/index.json`);
    return (await res.json()) as PlatesIndex;
  } catch (e) {
    console.error(`could not read ${SITE}/index.json (${e instanceof Error ? e.message : e}); treating as due`);
    return null;
  }
}

async function mapsCycle(): Promise<string> {
  const usa = JSON.parse(await readFile(join(ROOT, "maps", "usa", "area.json"), "utf8")) as { cycle: string };
  const alaska = JSON.parse(await readFile(join(ROOT, "maps", "alaska", "area.json"), "utf8")) as { cycle: string };
  if (usa.cycle !== alaska.cycle) throw new Error(`cycle mismatch: usa=${usa.cycle}, alaska=${alaska.cycle}`);
  return usa.cycle;
}

async function due() {
  const cycle = await mapsCycle();
  const code = dtppCode(cycle);
  const live = await liveIndex();
  const wanted = await referencedPlates(cycle);
  const behind = !live || live.cycle !== cycle || live.files.length !== wanted.length;
  let metaOk = true;
  if (behind) {
    const res = await fetch(`https://aeronav.faa.gov/d-tpp/${code}/xml_data/d-tpp_Metafile.xml`, {
      method: "HEAD",
      signal: AbortSignal.timeout(30_000),
    });
    metaOk = res.ok;
    if (!metaOk) console.error(`d-TPP ${code} metafile returned ${res.status}; waiting`);
  }
  console.error(`cycle ${cycle} (d-TPP ${code}); live=${live?.cycle ?? "none"} (${live?.files.length ?? 0} files); wanted=${wanted.length}`);
  console.log(`due=${behind && metaOk ? 1 : ""}\ncycle=${cycle}`);
}

async function built() {
  const cycle = await mapsCycle();
  const idxPath = join(OUT, "index.json");
  if (!existsSync(idxPath)) throw new Error("plates/index.json is missing");
  const idx = JSON.parse(await readFile(idxPath, "utf8")) as PlatesIndex;
  const wanted = await referencedPlates(cycle);
  const wrong: string[] = [];
  if (idx.cycle !== cycle) wrong.push(`index cycle is ${idx.cycle}, expected ${cycle}`);
  if (idx.files.length !== wanted.length) wrong.push(`index lists ${idx.files.length} files, maps/ references ${wanted.length}`);
  if (idx.files.length > 19_900) wrong.push(`${idx.files.length} files exceeds Cloudflare Pages' 20,000-file limit`);

  const extra = (await readdir(OUT)).filter((entry) => entry !== cycle && entry !== "index.json");
  if (extra.length) wrong.push(`unexpected entries in plates/: ${extra.join(", ")}`);

  const idxSet = new Set(idx.files);
  const unindexed = wanted.filter((f) => !idxSet.has(f));
  if (unindexed.length) wrong.push(`${unindexed.length} referenced plates missing from index.json (e.g. ${unindexed.slice(0, 5).join(", ")})`);

  let missing = 0, tiny = 0;
  for (const f of idx.files) {
    const p = join(OUT, cycle, f);
    if (!existsSync(p)) {
      missing++;
      continue;
    }
    const s = await stat(p);
    if (s.size < 500) tiny++;
  }
  if (missing) wrong.push(`${missing} listed plate PNGs are missing from plates/${cycle}/`);
  if (tiny) wrong.push(`${tiny} plate PNGs are under 500 bytes`);
  if (wrong.length) throw new Error(wrong.join("\n"));
  console.log(`plates: ${idx.files.length} PNGs verified in plates/${cycle}/`);
}

if (process.argv[1]?.endsWith("check-plates.ts")) {
  const [what] = process.argv.slice(2);
  if (what === "due") await due();
  else if (what === "built") await built();
  else throw new Error("due or built");
}
