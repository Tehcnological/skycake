// Where Class E starts at 14,500 ft over land (Big Bend, much of Alaska). No FAA record says so: it is the land no lower Class E covers.
import type { MultiPolygon, Polygon } from "polygon-clipping";

/** Outlines of the states, DC and territories, lon, lat, from the USGS. detail: how far, in degrees, they may stray. */
export async function states(detail: number): Promise<[number, number][][]> {
  const url = `https://carto.nationalmap.gov/arcgis/rest/services/govunits/MapServer/21/query?${new URLSearchParams({ where: "1=1", outFields: "", returnGeometry: "true", outSR: "4326", maxAllowableOffset: String(detail), geometryPrecision: "4", f: "json" })}`;
  type Got = { features?: { geometry?: { rings: [number, number][][] } }[]; exceededTransferLimit?: boolean };
  let got: Got = {};
  // A busy moment there answers with a web page: five tries.
  for (let n = 0; !got.features && n < 5; n++) {
    if (n) await new Promise((go) => setTimeout(go, 5000 * 2 ** n));
    got = await fetch(url, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json() as Promise<Got>).catch(() => ({}));
  }
  if (!got.features || got.features.length < 56 || got.exceededTransferLimit) throw new Error("the USGS state outlines came back short");
  return got.features.flatMap((f) => f.geometry?.rings ?? []);
}

/** Land and the water within nm of it, but nothing more in the boxes of not (another country beside it): each side of its outline as a
 * strip with round ends, all joined. lon, lat. */
export async function withWaters(land: Polygon[], nm: number, not: Polygon[] = []): Promise<MultiPolygon> {
  process.env.POLYGON_CLIPPING_MAX_QUEUE_SIZE ??= "20000000";
  process.env.POLYGON_CLIPPING_MAX_SWEEPLINE_SEGMENTS ??= "20000000";
  const { default: clip } = await import("polygon-clipping");
  const strips = land.flatMap(([ring]) => ring.slice(1).map(([bx, by], i): Polygon => {
    const [ax, ay] = ring[i], k = Math.cos((((ay + by) / 2) * Math.PI) / 180), r = nm / 60, turn = Math.atan2(by - ay, (bx - ax) * k);
    const end = (x: number, y: number, from: number) => Array.from({ length: 9 }, (_, n): [number, number] => {
      const a = turn + from + (n / 8) * Math.PI;
      return [x + (r * Math.cos(a)) / k, y + r * Math.sin(a)];
    });
    const round = [...end(bx, by, -Math.PI / 2), ...end(ax, ay, Math.PI / 2)];
    return [[...round, round[0]]];
  }));
  // Joined by halves: all at once is far slower.
  let parts: MultiPolygon[] = strips.map((p) => [p]);
  while (parts.length > 1) parts = Array.from({ length: Math.ceil(parts.length / 2) }, (_, i) => (parts[i * 2 + 1] ? clip.union(parts[i * 2], parts[i * 2 + 1]) : parts[i * 2]));
  return clip.union(not.length ? clip.difference(parts[0], ...not) : parts[0], ...land);
}

/**
 * Land under none of the low areas, all lon, lat. Slivers where two records' shared edges miss each other are left out: those
 * under least NM wide on average. shortcut: an island of lower Class E inside a gap is not cut out; there is none in the
 * 2026-12-24 data.
 */
export async function gaps(land: MultiPolygon, low: (Polygon | MultiPolygon)[], least = 3): Promise<[number, number][][]> {
  // The whole country passes the library's guard against endless loops, which it reads once.
  process.env.POLYGON_CLIPPING_MAX_QUEUE_SIZE ??= "20000000";
  process.env.POLYGON_CLIPPING_MAX_SWEEPLINE_SEGMENTS ??= "20000000";
  const { default: clip } = await import("polygon-clipping");
  const wide = (r: [number, number][]) => {
    const k = Math.cos((r[0][1] * Math.PI) / 180);
    let area = 0, around = 0;
    for (let i = 1; i < r.length; i++) {
      const [ax, ay, bx, by] = [r[i - 1][0] * k, r[i - 1][1], r[i][0] * k, r[i][1]];
      area += (ax * by - bx * ay) / 2;
      around += Math.hypot(bx - ax, by - ay);
    }
    return (2 * Math.abs(area) * 60) / around;
  };
  return clip.difference(land, ...low).flatMap(([ring]) => (wide(ring) < least ? [] : [ring]));
}
