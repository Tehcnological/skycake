/**
 * The FAA's procedure charts (d-TPP) of an airport: its records in the cycle's metafile, grouped into charts with their
 * continuation pages, and matched to the procedures skycake builds from the CIFP. Pure; scripts/build-area.ts does the I/O.
 */

/** A chart in data/<area>/charts/<airport>.json: its pages (file names, first page first) and the procedures it draws. On the USA and Alaska maps a page is a region's file, a hosted PNG (https), or the FAA's own PDF (https). */
export type ChartEntry = { name: string; kind: "IAP" | "DP" | "STR"; pages: string[]; procedures: string[] };
/** One <record> of the metafile. */
/** computer: a departure or arrival's computer code, "ARLIN.ARLIN4". */
export type ChartRecord = { code: string; name: string; pdf: string; action: string; computer: string };

/** The airport's block of the metafile, by its ICAO or FAA identifier. */
export const airportBlock = (meta: string, id: string): string | undefined =>
  meta.split("<airport_name").find((b) => new RegExp(`(icao_ident|apt_ident)="${id}"`).test(b.slice(0, b.indexOf(">"))));

const tag = (r: string, t: string) => r.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1] ?? "";

/** Every record of an airport's block, in metafile order. */
export const chartRecords = (block: string): ChartRecord[] =>
  block.split("<record>").slice(1).map((r) => ({ code: tag(r, "chart_code"), name: tag(r, "chart_name"), pdf: tag(r, "pdf_name"), action: tag(r, "useraction"), computer: tag(r, "faanfd18") }))
    // pdf_name becomes a download and a file name (pageFile): a plain name or nothing.
    .filter((r) => /^[A-Z0-9_-]+\.PDF$/i.test(r.pdf));

// Graphic obstacle departures (ODP) are departures too.
const KINDS: Record<string, ChartEntry["kind"]> = { IAP: "IAP", DP: "DP", ODP: "DP", STR: "STR" };
const CONT = /, CONT\.(\d+)$/;

/** Approaches, departures (obstacle departures included) and arrivals (deleted records left out), each with its continuation pages after the first. */
export function chartGroups(recs: ChartRecord[]): { kind: ChartEntry["kind"]; name: string; pdfs: string[] }[] {
  const groups = new Map<string, { kind: ChartEntry["kind"]; name: string; pdfs: string[] }>();
  const pages = recs.map((r, i) => ({ r, i, n: Number(r.name.match(CONT)?.[1] ?? 0) })).filter(({ r }) => r.code in KINDS && r.action !== "D");
  // First pages first, in metafile order, so groups come in the order of their first page; then CONT.1, CONT.2.
  for (const { r } of pages.sort((a, b) => a.n - b.n || a.i - b.i)) {
    const name = r.name.replace(CONT, ""), kind = KINDS[r.code], key = `${kind} ${name}`;
    if (!groups.has(key)) groups.set(key, { kind, name, pdfs: [] });
    groups.get(key)!.pdfs.push(r.pdf);
  }
  return [...groups.values()];
}

/** An airport's charts as links to the FAA's own PDFs, departures and arrivals matched by the metafile's computer codes: nothing downloaded. */
export function chartLinks(block: string, base: string, procedures: Parameters<typeof proceduresOn>[3]): ChartEntry[] {
  const recs = chartRecords(block);
  return chartGroups(recs).map((g) => ({ name: g.name, kind: g.kind, pages: g.pdfs.map((pdf) => `${base}/${pdf}`), procedures: proceduresOn(g.kind, g.name, `(${recs.find((r) => r.pdf === g.pdfs[0])!.computer})`, procedures) }));
}

/** An airport's charts as rendered PNGs hosted at `base`, departures and arrivals matched by the metafile's computer codes. */
export function chartPages(block: string, base: string, procedures: Parameters<typeof proceduresOn>[3]): ChartEntry[] {
  const recs = chartRecords(block);
  return chartGroups(recs).map((g) => ({ name: g.name, kind: g.kind, pages: g.pdfs.map((pdf) => `${base}/${pageFile(pdf)}`), procedures: proceduresOn(g.kind, g.name, `(${recs.find((r) => r.pdf === g.pdfs[0])!.computer})`, procedures) }));
}

/** The FAA's PDF of the airport's diagram. */
export const diagramLink = (block: string, base: string): string | undefined => {
  const r = chartRecords(block).find((x) => x.code === "APD" && x.action !== "D");
  return r && `${base}/${r.pdf}`;
};

/** A page's image file: "00322IL7R.PDF" to "00322il7r.png". */
export const pageFile = (pdf: string): string => pdf.toLowerCase().replace(/\.pdf$/, ".png");

// An approach name's types and its tail: " RWY <n>" (runway padded to two digits) or "-<letter>" (circling).
function approach(name: string) {
  const m = name.match(/^(.*?)(?: RWY (\d+)([LRC]?)|-([A-Z]))$/);
  if (!m) return { types: [name], tail: "" };
  return { types: m[1].split(" OR "), tail: m[4] ? `-${m[4]}` : m[2].padStart(2, "0") + m[3] };
}
// shortcut: VOR RWY 12 and VOR/DME RWY 12 at one airport would match each other's charts; neither area has such a
// pair (cycle 2611). Match exact types before bare ones when one appears.
const bare = (type: string) => type.replace("/DME", "");

/** Whether an approach chart's name ("ILS OR LOC/DME RWY 07L") draws a skycake procedure ("LOC RWY 07L"). */
export function approachMatches(chart: string, procedure: string): boolean {
  const c = approach(chart), p = approach(procedure);
  return c.tail === p.tail && p.types.length === 1 && c.types.map(bare).includes(bare(p.types[0]));
}

/** Both names of every computer code, "(BXK4.BXK)", in a chart's text. */
export const codesIn = (text: string): string[] => [...text.matchAll(/\(\s*([A-Z0-9]+)\s*\.\s*([A-Z0-9]+)\s*\)/g)].flatMap((m) => [m[1], m[2]]);

/** The airport's procedures a chart draws: approaches by type and runway, departures and arrivals by the computer code on the first page. */
export function proceduresOn(kind: ChartEntry["kind"], name: string, firstPageText: string, procedures: { type: "IAP" | "SID" | "STAR"; name: string }[]): string[] {
  const codes = new Set(codesIn(firstPageText));
  const type = { IAP: "IAP", DP: "SID", STR: "STAR" }[kind];
  const on = procedures.filter((p) => p.type === type && (kind === "IAP" ? approachMatches(name, p.name) : codes.has(p.name)));
  return [...new Set(on.map((p) => p.name))];
}

/** Procedures no chart draws. */
export const noChart = (entries: ChartEntry[], procedures: { name: string }[]): string[] =>
  procedures.map((p) => p.name).filter((n) => !entries.some((e) => e.procedures.includes(n)));

/**
 * Degrees to turn a page clockwise so it reads left to right: 90 when most of its text runs bottom to top (the FAA prints
 * wide charts sideways on upright pages), 270 when most runs top to bottom, else 0. Items are pdf.js text items.
 */
export function pageTurn(items: { str: string; transform: number[] }[]): 0 | 90 | 270 {
  const n = { 0: 0, 90: 0, 270: 0 };
  for (const { str, transform: [a, b] } of items) {
    if (Math.abs(b) > Math.abs(a)) n[b > 0 ? 90 : 270] += str.length;
    else if (a > 0) n[0] += str.length;
  }
  // Strictly more: the date strips down both margins run opposite ways and cancel out.
  return n[90] > n[0] && n[90] > n[270] ? 90 : n[270] > n[0] && n[270] > n[90] ? 270 : 0;
}
