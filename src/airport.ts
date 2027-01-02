// FAA landing facilities: types, public-use default filters, access restriction badges,
// and NASR APT_BASE.csv / APT.txt ingestion helpers. Pure TypeScript, zero DOM dependencies.
// Preserves 100% backward compatibility with existing area.json files (default: public-use airport).
import type { Bounds } from "./airspace.js";
import type { ProcType } from "./procedure.js";

export type FacilityKind =
  | "airport"
  | "heliport"
  | "seaplane"
  | "gliderport"
  | "ultralight"
  | "balloonport"
  | "other";

export type FacilityUse = "public" | "private" | "military";

export type FacilityFilter = {
  includePrivate?: boolean;
  includeHeliports?: boolean;
  includeOther?: boolean;
  includeMilitary?: boolean;
};

/** Default facility filter: public-use airports only (D-3 Modified B). */
export const DEFAULT_FACILITY_FILTER: Readonly<Required<FacilityFilter>> = {
  includePrivate: false,
  includeHeliports: false,
  includeOther: false,
  includeMilitary: false,
};

export type Airport = {
  id: string;
  /** Optional 3-4 character FAA LID when distinct from ICAO id (e.g. "PHX" for "KPHX", or "0AZ0", "2W6"). */
  faaId?: string;
  name: string;
  lat: number;
  lon: number;
  elev: number;
  /** Optional magnetic variation in degrees (+E / -W). */
  variation?: number;
  /** Landing facility kind; omitted defaults to "airport" for compact backward-compatible area.json. */
  facility?: FacilityKind;
  /** Operational access classification; omitted defaults to "public". */
  use?: FacilityUse;
  /** Prior permission required (PPR) indicator when published. */
  ppr?: boolean;
  procedures: { type: ProcType; name: string }[];
  diagram?: { url: string; bounds: Bounds };
  /** The FAA's own PDF of it, where there is no picture to lay on the ground. */
  diagramPdf?: string;
};

export const FACILITY_KINDS: readonly FacilityKind[] = [
  "airport",
  "heliport",
  "seaplane",
  "gliderport",
  "ultralight",
  "balloonport",
  "other",
];

export const FACILITY_USES: readonly FacilityUse[] = ["public", "private", "military"];

const KIND_LABELS: Record<FacilityKind, string> = {
  airport: "Airport",
  heliport: "Heliport",
  seaplane: "Seaplane Base",
  gliderport: "Gliderport",
  ultralight: "Ultralight",
  balloonport: "Balloonport",
  other: "Other Landing Facility",
};

/** Normalized landing facility kind (omitted defaults to "airport"). */
export function facilityKind(a: Pick<Airport, "facility">): FacilityKind {
  return a.facility ?? "airport";
}

/** Normalized facility access use (omitted defaults to "public"). */
export function facilityUse(a: Pick<Airport, "use">): FacilityUse {
  return a.use ?? "public";
}

/** Human-readable facility kind label. */
export function facilityKindLabel(a: Pick<Airport, "facility">): string {
  return KIND_LABELS[facilityKind(a)];
}

/**
 * Clear access restriction badge label for UI display:
 * - "" for standard unrestricted public-use facilities
 * - "Public (PPR)", "Private", "Private (PPR)", "Military", "Military (PPR)"
 */
export function facilityAccessLabel(a: Pick<Airport, "use" | "ppr">): string {
  const use = facilityUse(a);
  if (use === "military") return a.ppr ? "Military (PPR)" : "Military";
  if (use === "private") return a.ppr ? "Private (PPR)" : "Private";
  return a.ppr ? "Public (PPR)" : "";
}

/**
 * Descriptive access/facility warning whenever a route includes a private, military, PPR,
 * heliport, seaplane, gliderport, ultralight, balloonport, or other non-standard facility.
 * Returns null for standard unrestricted public-use airports.
 */
export function facilityAccessWarning(a: Pick<Airport, "facility" | "use" | "ppr">): string | null {
  const kind = facilityKind(a);
  const use = facilityUse(a);
  const ppr = Boolean(a.ppr);
  if (kind === "airport" && use === "public" && !ppr) return null;

  const badge = facilityAccessLabel(a);
  const kindText = kind === "airport" ? "airport" : facilityKindLabel(a).toLowerCase();

  if (use === "military") {
    return `${badge} ${kindText}: civilian operations restricted without prior permission.`;
  }
  if (use === "private") {
    return `${badge} ${kindText}: private-use facility; prior owner permission required.`;
  }
  if (ppr) {
    return `${badge} ${kindText}: prior permission required before operations.`;
  }
  return `${facilityKindLabel(a)}: non-airport landing facility; verify operational suitability.`;
}

/**
 * Returns true if the facility passes the given FacilityFilter.
 * Default filter matches unrestricted or PPR public-use airports only (`facility === "airport"` and `use === "public"`).
 * Non-default combinations require every applicable flag (e.g. a private heliport requires BOTH includePrivate and includeHeliports).
 */
export function matchesFacilityFilter(
  a: Pick<Airport, "facility" | "use">,
  filter?: FacilityFilter,
): boolean {
  const kind = facilityKind(a);
  const use = facilityUse(a);

  if (use === "private" && !filter?.includePrivate) return false;
  if (use === "military" && !filter?.includeMilitary) return false;

  if (kind === "airport") return true;
  if (kind === "heliport") return Boolean(filter?.includeHeliports);
  return Boolean(filter?.includeOther);
}

/** Filter an array of landing facilities according to `filter` (defaults to public-use airports only). */
export function filterFacilities<T extends Pick<Airport, "facility" | "use">>(
  airports: readonly T[],
  filter?: FacilityFilter,
): T[] {
  return airports.filter((a) => matchesFacilityFilter(a, filter));
}

// --- FAA NASR landing facility ingestion (APT_BASE.csv and legacy fixed-width APT.txt) ---

const SITE_TYPE_MAP: Readonly<Record<string, FacilityKind>> = {
  A: "airport",
  APT: "airport",
  AIRPORT: "airport",
  H: "heliport",
  HEL: "heliport",
  HELIPORT: "heliport",
  C: "seaplane",
  SEA: "seaplane",
  SEAPLANE: "seaplane",
  "SEAPLANE BASE": "seaplane",
  G: "gliderport",
  GLD: "gliderport",
  GLIDERPORT: "gliderport",
  U: "ultralight",
  ULT: "ultralight",
  ULTRALIGHT: "ultralight",
  B: "balloonport",
  BAL: "balloonport",
  BALLOONPORT: "balloonport",
};

const MILITARY_CODES = new Set(["MA", "MN", "MR", "CG", "MI", "MIL", "MILITARY"]);

/** Map FAA NASR SITE_TYPE_CODE or OpenFlightNav facility code to SkyCake FacilityKind. */
export function mapNasrFacilityKind(code: string | null | undefined): FacilityKind {
  const raw = (code ?? "").trim().toUpperCase();
  if (!raw) return "airport";
  return Object.hasOwn(SITE_TYPE_MAP, raw) ? SITE_TYPE_MAP[raw] : "other";
}

/**
 * Map FAA NASR FACILITY_USE_CODE and OWNERSHIP_TYPE_CODE to SkyCake FacilityUse.
 * Military ownership (MA, MN, MR, CG) takes precedence over PU/PR; omitted defaults to "public".
 */
export function mapNasrFacilityUse(
  useCode: string | null | undefined,
  ownershipCode?: string | null | undefined,
): FacilityUse {
  const own = (ownershipCode ?? "").trim().toUpperCase();
  if (own && MILITARY_CODES.has(own)) return "military";
  const use = (useCode ?? "").trim().toUpperCase();
  if (use && MILITARY_CODES.has(use)) return "military";
  if (use === "PR" || use === "PRIVATE") return "private";
  return "public";
}

function parsePprFlag(raw: string | null | undefined): boolean {
  const v = (raw ?? "").trim().toUpperCase();
  if (!v) return false;
  return v === "Y" || v === "YES" || v === "TRUE" || v === "1" || v === "PPR" || /\bPPR\b/.test(v);
}

/** Parse FAA NASR DMS latitude/longitude string like "33-26-03.3000N" or "112-00-41.7000W", or decimal degrees. */
function parseNasrCoord(raw: string, decimalFallback?: string): number | null {
  const decStr = (decimalFallback ?? "").trim();
  if (decStr) {
    const dec = Number(decStr);
    if (Number.isFinite(dec)) return dec;
  }
  const s = raw.trim().toUpperCase();
  if (!s) return null;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const dec = Number(s);
    return Number.isFinite(dec) ? dec : null;
  }
  const dms = s.match(/^(\d{2,3})-(\d{2})-(\d{2}(?:\.\d+)?)([NSEW])$/);
  if (dms) {
    const deg = Number(dms[1]) + Number(dms[2]) / 60 + Number(dms[3]) / 3600;
    const hemi = dms[4];
    if (!Number.isFinite(deg)) return null;
    return hemi === "S" || hemi === "W" ? -deg : deg;
  }
  return null;
}

/** Parse FAA NASR magnetic variation like "11E" or "13W" or numeric degrees (+E / -W). */
function parseNasrVariation(raw: string | null | undefined): number | undefined {
  const s = (raw ?? "").trim().toUpperCase();
  if (!s) return undefined;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*([EW])$/);
  if (m) {
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return undefined;
    return m[2] === "W" ? -val : val;
  }
  const num = Number(s);
  return Number.isFinite(num) && Math.abs(num) <= 45 ? num : undefined;
}

/** RFC 4180 CSV parser for NASR APT_BASE.csv (handles quoted commas, escaped quotes, CRLF/LF, drops unterminated rows). */
function parseNasrCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (inQuotes) return rows;
  row.push(field);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

function normalizeLonForBounds(lon: number, bounds?: Bounds): number {
  if (bounds && bounds.w < -180 && lon > bounds.e) return lon - 360;
  return lon;
}

function insideBounds(lat: number, lon: number, bounds?: Bounds): boolean {
  if (!bounds) return true;
  const nLon = normalizeLonForBounds(lon, bounds);
  return lat >= bounds.s && lat <= bounds.n && nLon >= bounds.w && nLon <= bounds.e;
}

/**
 * Filter parsed NASR facilities to `bounds`, persisting western-extended longitude
 * (`lon - 360` when `bounds.w < -180 && lon > bounds.e`, e.g. Alaska Aleutian islands)
 * onto the returned Airport objects so map placement and coordinate queries stay continuous.
 */
export function filterNasrFacilitiesInBounds(
  facilities: readonly Airport[],
  bounds: Bounds,
): Airport[] {
  const out: Airport[] = [];
  for (const f of facilities) {
    const lon = normalizeLonForBounds(f.lon, bounds);
    if (f.lat >= bounds.s && f.lat <= bounds.n && lon >= bounds.w && lon <= bounds.e) {
      out.push(lon === f.lon ? f : { ...f, lon: round5(lon) });
    }
  }
  return out;
}

/**
 * Build a compact, backward-compatible Airport record from NASR fields.
 * Omits default `facility: "airport"`, `use: "public"`, and `ppr: false` on disk.
 * Supports 3-4 character FAA LIDs when ICAO_ID is absent or NULL.
 */
function buildNasrAirport(fields: {
  icaoId?: string;
  faaId?: string;
  name: string;
  lat: number;
  lon: number;
  elev: number;
  variation?: number;
  kind: FacilityKind;
  use: FacilityUse;
  ppr: boolean;
  bounds?: Bounds;
}): Airport | null {
  const icao = (fields.icaoId ?? "").trim().toUpperCase();
  const faa = (fields.faaId ?? "").trim().toUpperCase();
  const validIcao = icao && icao !== "NULL" && /^[A-Z0-9]{3,4}$/.test(icao) ? icao : "";
  const validFaa = faa && faa !== "NULL" && /^[A-Z0-9]{3,4}$/.test(faa) ? faa : "";
  const id = validIcao || validFaa;
  if (!id) return null;
  if (!Number.isFinite(fields.lat) || !Number.isFinite(fields.lon)) return null;
  if (fields.lat < -90 || fields.lat > 90 || fields.lon < -195 || fields.lon > 180) return null;

  const lon = normalizeLonForBounds(fields.lon, fields.bounds);
  if (!insideBounds(fields.lat, lon, fields.bounds)) return null;

  const out: Airport = {
    id,
    name: fields.name.trim() || id,
    lat: round5(fields.lat),
    lon: round5(lon),
    elev: Number.isFinite(fields.elev) ? Math.round(fields.elev) : 0,
    procedures: [],
  };

  if (validFaa && validFaa !== id) out.faaId = validFaa;
  if (fields.variation !== undefined && Number.isFinite(fields.variation)) {
    out.variation = Math.round(fields.variation * 10) / 10;
  }
  if (fields.kind !== "airport") out.facility = fields.kind;
  if (fields.use !== "public") out.use = fields.use;
  if (fields.ppr) out.ppr = true;
  return out;
}

/**
 * Parse FAA NASR 28-day `APT_BASE.csv` into compact, backward-compatible Airport records.
 * Ingests all FAA landing facilities (airports, heliports, seaplane bases, gliderports,
 * ultralight parks, balloonports) across public, private, and military ownership, while
 * omitting default `facility: "airport"` and `use: "public"` so `area.json` stays compact.
 */
export function parseNasrAptBaseCsv(csvText: string, bounds?: Bounds): Airport[] {
  const rows = parseNasrCsvRows(csvText);
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => h.trim().toUpperCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));

  const idxArptId = col("ARPT_ID", "LOC_ID", "FAA_ID", "IDENT");
  const idxIcao = col("ICAO_ID", "ICAO_IDENT");
  const idxName = col("ARPT_NAME", "FACILITY_NAME", "NAME");
  const idxSiteType = col("SITE_TYPE_CODE", "FACILITY_TYPE", "TYPE_CODE");
  const idxUse = col("FACILITY_USE_CODE", "USE_CODE", "USE_TYPE");
  const idxOwn = col("OWNERSHIP_TYPE_CODE", "OWNERSHIP_TYPE", "OWNERSHIP");
  const idxStatus = col("ARPT_STATUS", "STATUS_CODE");
  const idxLatDec = col("LAT_DECIMAL", "LATITUDE_DECIMAL", "LAT");
  const idxLonDec = col("LONG_DECIMAL", "LON_DECIMAL", "LONGITUDE_DECIMAL", "LON");
  const idxLatDms = col("LAT_DMS", "ARP_LAT");
  const idxLonDms = col("LONG_DMS", "ARP_LONG");
  const idxElev = col("ELEV", "ELEVATION", "ELEV_FT");
  const idxMagVar = col("MAG_VARN", "MAG_VARIATION", "MAG_VAR");
  const idxMagHem = col("MAG_HEMIS", "MAG_VARN_HEMIS");
  const idxPpr = col("PPR", "PRIOR_PERMISSION", "PPR_FLAG", "OTHER_SERVICES");

  if (idxArptId < 0 && idxIcao < 0) return [];

  const cell = (r: string[], i: number) => (i >= 0 && i < r.length ? r[i].trim() : "");
  const out: Airport[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const status = cell(r, idxStatus).toUpperCase();
    // Skip permanently closed facilities (CP / CI) while retaining operational (O) or unspecified rows.
    if (status === "CP" || status === "CI" || status === "CLOSED") continue;

    const lat = parseNasrCoord(cell(r, idxLatDms), cell(r, idxLatDec));
    const lon = parseNasrCoord(cell(r, idxLonDms), cell(r, idxLonDec));
    if (lat === null || lon === null) continue;

    const rawMag = cell(r, idxMagVar);
    const magHem = cell(r, idxMagHem);
    const variation = parseNasrVariation(rawMag && magHem && !/[EW]$/i.test(rawMag) ? `${rawMag}${magHem}` : rawMag);
    const elev = Number(cell(r, idxElev));

    const apt = buildNasrAirport({
      icaoId: cell(r, idxIcao),
      faaId: cell(r, idxArptId),
      name: cell(r, idxName),
      lat,
      lon,
      elev: Number.isFinite(elev) ? elev : 0,
      variation,
      kind: mapNasrFacilityKind(cell(r, idxSiteType)),
      use: mapNasrFacilityUse(cell(r, idxUse), cell(r, idxOwn)),
      ppr: parsePprFlag(cell(r, idxPpr)),
      bounds,
    });
    if (!apt) continue;
    if (seen.has(apt.id)) continue;
    seen.add(apt.id);
    out.push(apt);
  }

  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Parse legacy FAA NASR fixed-width `APT.txt` ("APT" landing facility records) into compact Airport records.
 * Column offsets follow the FAA NASR APT Record Layout (1-indexed positions converted to 0-indexed slices):
 * - 1..3   Record Type ("APT")
 * - 15..27 Facility Type (AIRPORT, HELIPORT, SEAPLANE BASE, GLIDERPORT, ULTRALIGHT, BALLOONPORT)
 * - 28..31 Location Identifier (FAA LID)
 * - 134..183 Official Facility Name
 * - 184..185 Ownership Type (PU, PR, MA, MN, MR, CG)
 * - 186..187 Facility Use (PU, PR)
 * - 524..538 ARP Latitude (formatted DMS)
 * - 551..565 ARP Longitude (formatted DMS)
 * - 579..585 Field Elevation (feet MSL)
 * - 587..589 Magnetic Variation (e.g. "11E", "08W")
 * - 841..842 Airport Status Code ("O" operational, "CP"/"CI" closed)
 * - 1211..1217 ICAO Identifier
 */
export function parseNasrAptTxt(txtText: string, bounds?: Bounds): Airport[] {
  const out: Airport[] = [];
  const seen = new Set<string>();
  const lines = txtText.split(/\r?\n/);

  for (const line of lines) {
    if (!line.startsWith("APT")) continue;
    if (line.length < 590) continue;

    const status = line.length >= 842 ? line.slice(840, 842).trim().toUpperCase() : "O";
    if (status === "CP" || status === "CI") continue;

    const siteType = line.slice(14, 27).trim();
    const faaId = line.slice(27, 31).trim();
    const name = line.slice(133, 183).trim();
    const own = line.slice(183, 185).trim();
    const use = line.slice(185, 187).trim();
    const lat = parseNasrCoord(line.slice(523, 538));
    const lon = parseNasrCoord(line.slice(550, 565));
    if (lat === null || lon === null) continue;

    const elev = Number(line.slice(578, 585).trim());
    const variation = parseNasrVariation(line.slice(586, 589));
    const icaoId = line.length >= 1217 ? line.slice(1210, 1217).trim() : "";
    const ppr = line.length >= 900 && /\bPPR\b/.test(line.slice(842, 960));

    const apt = buildNasrAirport({
      icaoId,
      faaId,
      name,
      lat,
      lon,
      elev: Number.isFinite(elev) ? elev : 0,
      variation,
      kind: mapNasrFacilityKind(siteType),
      use: mapNasrFacilityUse(use, own),
      ppr,
      bounds,
    });
    if (!apt) continue;
    if (seen.has(apt.id)) continue;
    seen.add(apt.id);
    out.push(apt);
  }

  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Merge NASR landing facilities with CIFP procedure airports:
 * - Existing CIFP airports preserve their procedures, diagrams, and diagramPdf while picking up
 *   NASR facility/use/ppr/faaId/variation metadata when missing.
 * - Non-IAP NASR landing facilities (public, private, military, heliports, seaplane bases, etc.)
 *   are appended with `procedures: []`, omitting default `facility: "airport"` and `use: "public"`.
 */
export function mergeNasrFacilities(
  cifpAirports: readonly Airport[],
  nasrFacilities: readonly Airport[],
): Airport[] {
  const byId = new Map<string, Airport>();
  const byFaa = new Map<string, Airport>();

  const merged: Airport[] = cifpAirports.map((a) => {
    const copy: Airport = { ...a };
    byId.set(copy.id.toUpperCase(), copy);
    if (copy.faaId) byFaa.set(copy.faaId.toUpperCase(), copy);
    else if (copy.id.length === 4 && copy.id.startsWith("K")) {
      byFaa.set(copy.id.slice(1).toUpperCase(), copy);
    }
    return copy;
  });

  for (const nf of nasrFacilities) {
    const idKey = nf.id.toUpperCase();
    const faaKey = (nf.faaId ?? nf.id).toUpperCase();
    const existing = byId.get(idKey) ?? byFaa.get(faaKey);
    if (existing) {
      if (nf.faaId && !existing.faaId && nf.faaId.toUpperCase() !== existing.id.toUpperCase()) {
        existing.faaId = nf.faaId;
      }
      if (nf.variation !== undefined && existing.variation === undefined) {
        existing.variation = nf.variation;
      }
      if (nf.facility && nf.facility !== "airport" && existing.facility === undefined) {
        existing.facility = nf.facility;
      }
      if (nf.use && nf.use !== "public" && existing.use === undefined) {
        existing.use = nf.use;
      }
      if (nf.ppr && existing.ppr === undefined) {
        existing.ppr = true;
      }
      continue;
    }

    const added: Airport = {
      id: nf.id,
      ...(nf.faaId && nf.faaId !== nf.id ? { faaId: nf.faaId } : {}),
      name: nf.name,
      lat: nf.lat,
      lon: nf.lon,
      elev: nf.elev,
      ...(nf.variation !== undefined ? { variation: nf.variation } : {}),
      ...(nf.facility && nf.facility !== "airport" ? { facility: nf.facility } : {}),
      ...(nf.use && nf.use !== "public" ? { use: nf.use } : {}),
      ...(nf.ppr ? { ppr: true } : {}),
      procedures: [],
    };
    byId.set(added.id.toUpperCase(), added);
    if (added.faaId) byFaa.set(added.faaId.toUpperCase(), added);
    merged.push(added);
  }

  return merged.sort((a, b) => a.id.localeCompare(b.id));
}
