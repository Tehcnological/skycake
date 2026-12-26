// Where Class E starts at 14,500 ft over land (Big Bend, much of Alaska). No FAA record says so: it is the land no lower Class E covers.
import type { MultiPolygon, Polygon } from "polygon-clipping";

/** Outlines of the states, DC and territories, lon, lat, from the USGS. detail: how far, in degrees, they may stray. */
export async function states(detail: number): Promise<[number, number][][]> {
  const url = `https://carto.nationalmap.gov/arcgis/rest/services/govunits/MapServer/21/query?${new URLSearchParams({ where: "1=1", outFields: "", returnGeometry: "true", outSR: "4326", maxAllowableOffset: String(detail), geometryPrecision: "4", f: "json" })}`;
  const got = (await (await fetch(url)).json()) as { features: { geometry?: { rings: [number, number][][] } }[]; exceededTransferLimit?: boolean };
  if (got.features.length < 56 || got.exceededTransferLimit) throw new Error("the USGS state outlines came back short");
  return got.features.flatMap((f) => f.geometry?.rings ?? []);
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
