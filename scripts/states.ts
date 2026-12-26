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
