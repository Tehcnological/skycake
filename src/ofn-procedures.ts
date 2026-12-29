// Importer for OpenFlightNav Schema v2 procedure GeoJSON (`openflightnav.procedure_geometry.v2`).
// Strictly preserves resolved trajectories separately from opt-in conditional display approximations
// so aircraft-dependent legs can never be mistaken for resolved procedure geometry.
import type { Bounds } from "./airspace.js";
import { approachName, nm } from "./cifp.js";
import {
  clipPath,
  type ConditionalLeg,
  type Fix,
  type FixKind,
  type Path,
  type PathStatus,
  type Point,
  type ProcType,
  type Procedure,
  type Segment,
} from "./procedure.js";

const FT_PER_M = 1 / 0.3048;

export type OpenFlightNavFeatureProperties = {
  leg_uid: string;
  airport_id: string;
  proc_type: ProcType;
  proc_id: string;
  route_type: string;
  transition_id: string;
  seq_no: number;
  path_term: string;
  fix_ident: string;
  fix_role: string;
  is_missed_approach: boolean;
  is_flyover: boolean;
  geom_status: "RESOLVED" | "RESOLVED_NOMINAL" | "CONDITIONAL" | "AMBIGUOUS" | "UNSUPPORTED" | "MISSING_REQUIRED_DATA";
  status_reason: string;
  mag_var_used_deg: number | null;
  mag_var_source: string;
  true_course_deg: number | null;
  length_m: number | null;
  arc_radius_m: number | null;
  arc_sweep_deg: number | null;
  alt_desc: string;
  alt1_ft: number | null;
  alt2_ft: number | null;
  speed_kt: number | null;
  speed_desc: string;
  vpa_deg: number | null;
  rnp_nm: number | null;
  source_id: string;
  layer: "procedure_leg" | "procedure_leg_conditional_metadata" | "procedure_display_approximation";
  is_approximation: boolean;
  parameters?: Record<string, unknown>;
  assumptions?: Record<string, unknown>;
  approximation_kind?: string;
  approximation_disclaimer?: string;
};

export type OpenFlightNavFeature = {
  type: "Feature";
  id?: string;
  geometry:
    | { type: "Point"; coordinates: number[] }
    | { type: "LineString"; coordinates: number[][] }
    | { type: "MultiLineString"; coordinates: number[][][] }
    | null;
  properties: OpenFlightNavFeatureProperties;
};

export type OpenFlightNavProcedureCollection = {
  type: "FeatureCollection";
  metadata: {
    contract: string;
    schema_version: string;
    airac_cycle: string;
    airport_id: string;
    include_display_approximations?: boolean;
    disclaimer?: string;
  };
  features: OpenFlightNavFeature[];
};

export type ImportOpenFlightNavOptions = {
  /** Optional map bounds to clip imported paths and filter out-of-bounds fixes. */
  bounds?: Bounds;
  /** Default airport elevation (ft MSL) used when a leg carries no altitude constraint. */
  airportElevFt?: number;
  /**
   * Include `procedure_display_approximation` features as visually distinct `{ status: "conditional", approx: true }`
   * paths. Default: `true` (conditional metadata is always preserved in `procedure.conditionalLegs`).
   */
  includeApproximations?: boolean;
};

const SID_COMMON = "25M";
const STAR_COMMON = "258M";

function segmentOf(p: OpenFlightNavFeatureProperties): Segment {
  if (p.proc_type === "IAP") {
    if (p.is_missed_approach) return "missed";
    if (p.route_type === "A") return "transition";
    return "final";
  }
  if (p.proc_type === "SID") {
    return SID_COMMON.includes(p.route_type) ? "common" : "transition";
  }
  return STAR_COMMON.includes(p.route_type) ? "common" : "transition";
}

function formatAlt(desc: string, a1: number | null, a2: number | null): { alt: string | null; ft: number | null } {
  if (a1 === null) return { alt: null, ft: null };
  const fmt = (ft: number) => (ft >= 18000 && ft % 100 === 0 ? `FL${Math.round(ft / 100)}` : String(Math.round(ft)));
  if (desc === "B" && a2 !== null) return { alt: `${fmt(a2)} to ${fmt(a1)}`, ft: a2 };
  return { alt: `${fmt(a1)}${desc === "+" || desc === "-" ? desc : ""}`, ft: a1 };
}

function formatSpeed(kt: number | null, desc: string): string | null {
  if (kt === null) return null;
  return `${Math.round(kt)}K${desc === "+" || desc === "-" ? desc : ""}`;
}

function toRole(raw: string): Fix["role"] {
  return raw === "IAF" || raw === "IF" || raw === "FAF" || raw === "MAP" ? raw : null;
}

function toFixKind(p: OpenFlightNavFeatureProperties): FixKind | null {
  if (!p.fix_ident) return null;
  if (p.fix_ident.startsWith("RW")) return null;
  if (p.is_flyover) return "flyover";
  return "flyby";
}

function extractLineParts(
  geom: OpenFlightNavFeature["geometry"],
  defaultFt: number,
): Point[][] {
  if (!geom) return [];
  const toPt = (c: number[]): Point => [
    Math.round(c[1] * 1e5) / 1e5,
    Math.round(c[0] * 1e5) / 1e5,
    Math.round(c.length >= 3 && Number.isFinite(c[2]) ? c[2] * FT_PER_M : defaultFt),
  ];
  if (geom.type === "LineString") {
    const pts = geom.coordinates.map(toPt);
    return pts.length >= 2 ? [pts] : [];
  }
  if (geom.type === "MultiLineString") {
    return geom.coordinates.map((seg) => seg.map(toPt)).filter((pts) => pts.length >= 2);
  }
  return [];
}

/**
 * Convert an OpenFlightNav Schema v2 GeoJSON `FeatureCollection` (`openflightnav.procedure_geometry.v2`)
 * into SkyCake `Procedure[]`.
 *
 * Guarantees:
 * - Authoritative `RESOLVED` and `RESOLVED_NOMINAL` legs (`layer === "procedure_leg"`) carry
 *   `approx: false` and `status: "resolved" | "nominal"`.
 * - Opt-in conditional display approximations (`layer === "procedure_display_approximation"`)
 *   are strictly stamped `status: "conditional", approx: true` and are omitted when
 *   `includeApproximations: false`.
 * - Conditional metadata (`layer === "procedure_leg_conditional_metadata"`) is preserved in
 *   `procedure.conditionalLegs` with zero fabricated trajectory coordinates.
 */
export function importOpenFlightNavProcedures(
  fc: OpenFlightNavProcedureCollection,
  options: ImportOpenFlightNavOptions = {},
): Procedure[] {
  if (fc.type !== "FeatureCollection" || !fc.metadata?.contract?.startsWith("openflightnav.procedure_geometry.")) {
    throw new Error(`Unsupported OpenFlightNav procedure contract: ${fc.metadata?.contract ?? "unknown"}`);
  }
  const includeApprox = options.includeApproximations ?? true;
  const bounds = options.bounds;
  const inside = (lat: number, lon: number) =>
    !bounds || (lat >= bounds.s && lat <= bounds.n && lon >= bounds.w && lon <= bounds.e);
  const elevFt = options.airportElevFt ?? 0;

  const grouped = new Map<string, OpenFlightNavFeature[]>();
  for (const feat of fc.features) {
    const p = feat.properties;
    const key = `${p.airport_id}|${p.proc_type}|${p.proc_id}`;
    const list = grouped.get(key);
    if (list) list.push(feat);
    else grouped.set(key, [feat]);
  }

  const out: Procedure[] = [];
  const rank: Record<Segment, number> = { final: 0, common: 1, transition: 2, missed: 3, vectors: 4 };

  for (const feats of grouped.values()) {
    const firstProps = feats[0].properties;
    const airport = firstProps.airport_id;
    const procType = firstProps.proc_type;
    const procId = firstProps.proc_id;
    const name = procType === "IAP" ? approachName(procId) : procId;

    // Sort deterministically by transition + sequence number
    const ordered = [...feats].sort(
      (a, b) =>
        a.properties.route_type.localeCompare(b.properties.route_type) ||
        a.properties.transition_id.localeCompare(b.properties.transition_id) ||
        a.properties.seq_no - b.properties.seq_no,
    );

    const fallbackFt =
      ordered.map((f) => formatAlt(f.properties.alt_desc, f.properties.alt1_ft, f.properties.alt2_ft).ft).find((v) => v !== null) ??
      elevFt + 3000;

    // Propagate last-known altitude within each (route_type, transition_id) chain for smooth 3D Z profile
    const lastAltByTrans = new Map<string, number>();
    const paths: Path[] = [];
    const fixes = new Map<string, Fix>();
    const conditionalLegs: ConditionalLeg[] = [];
    const seenCondUid = new Set<string>();
    const vpas: number[] = [];
    let fafFix: Fix | null = null;
    let mapFix: Fix | null = null;
    let mapCourseDeg: number | null = null;

    for (const feat of ordered) {
      const p = feat.properties;
      const seg = segmentOf(p);
      const transKey = `${p.route_type}|${p.transition_id}`;
      const { alt, ft } = formatAlt(p.alt_desc, p.alt1_ft, p.alt2_ft);
      const effectiveFt = ft ?? lastAltByTrans.get(transKey) ?? fallbackFt;
      if (ft !== null) lastAltByTrans.set(transKey, ft);
      if (p.vpa_deg !== null && Number.isFinite(p.vpa_deg) && seg === "final") {
        vpas.push(Math.abs(p.vpa_deg));
      }

      if (p.layer === "procedure_leg_conditional_metadata") {
        if (!seenCondUid.has(p.leg_uid)) {
          seenCondUid.add(p.leg_uid);
          const params = p.parameters ?? {};
          const rawTurn = params.turn_dir;
          conditionalLegs.push({
            seg,
            pathTerm: p.path_term,
            fix: p.fix_ident || null,
            courseDeg: typeof params.course_deg === "number" ? params.course_deg : p.true_course_deg,
            courseIsTrue: Boolean(params.course_is_true),
            alt,
            altFt: ft,
            turn: rawTurn === "L" || rawTurn === "R" ? rawTurn : null,
            reason: p.status_reason || p.geom_status,
          });
        }
        continue;
      }

      if (p.layer === "procedure_display_approximation") {
        if (!includeApprox) continue;
        // Strict non-confusion guard: approximations must always be marked conditional & approx=true
        const parts = extractLineParts(feat.geometry, effectiveFt);
        for (const rawPts of parts) {
          const clipped = bounds ? clipPath(rawPts, bounds) : [rawPts];
          for (const pts of clipped) {
            paths.push({ seg, pts, status: "conditional", approx: true, pathTerm: p.path_term });
          }
        }
        continue;
      }

      // Authoritative resolved or nominal published leg (`layer === "procedure_leg"`)
      if (p.is_approximation) continue;
      const status: PathStatus = p.geom_status === "RESOLVED_NOMINAL" ? "nominal" : "resolved";

      if (feat.geometry?.type === "Point") {
        const [lon, lat] = feat.geometry.coordinates;
        if (p.fix_ident && inside(lat, lon)) {
          const role = seg === "missed" ? null : toRole(p.fix_role);
          const cand: Fix = {
            name: p.fix_ident,
            lat: Math.round(lat * 1e5) / 1e5,
            lon: Math.round(lon * 1e5) / 1e5,
            ft: Math.round(effectiveFt),
            alt,
            role,
            seg,
            kind: toFixKind(p),
            speed: formatSpeed(p.speed_kt, p.speed_desc),
          };
          const prev = fixes.get(cand.name);
          if (!prev || rank[cand.seg] < rank[prev.seg] || (prev.alt === null && cand.alt !== null)) {
            fixes.set(cand.name, cand);
          }
          if (role === "FAF") fafFix = cand;
          if (role === "MAP") {
            mapFix = cand;
            if (p.true_course_deg !== null && p.mag_var_used_deg !== null) {
              mapCourseDeg = Math.round(((p.true_course_deg - p.mag_var_used_deg) % 360 + 360) % 360);
            }
          }
        }
        continue;
      }

      const parts = extractLineParts(feat.geometry, effectiveFt);
      for (const rawPts of parts) {
        const clipped = bounds ? clipPath(rawPts, bounds) : [rawPts];
        for (const pts of clipped) {
          paths.push({ seg, pts, status, approx: false, pathTerm: p.path_term });
        }
      }

      // Register terminating fix from endpoint of resolved LineString/MultiLineString
      const lastPart = parts[parts.length - 1];
      const endPt = lastPart?.[lastPart.length - 1];
      if (p.fix_ident && endPt && inside(endPt[0], endPt[1])) {
        const role = seg === "missed" ? null : toRole(p.fix_role);
        const cand: Fix = {
          name: p.fix_ident,
          lat: endPt[0],
          lon: endPt[1],
          ft: endPt[2],
          alt,
          role,
          seg,
          kind: toFixKind(p),
          speed: formatSpeed(p.speed_kt, p.speed_desc),
        };
        const prev = fixes.get(cand.name);
        if (!prev || rank[cand.seg] < rank[prev.seg] || (prev.alt === null && cand.alt !== null)) {
          fixes.set(cand.name, cand);
        }
        if (role === "FAF") fafFix = cand;
        if (role === "MAP") {
          mapFix = cand;
          if (p.true_course_deg !== null && p.mag_var_used_deg !== null) {
            mapCourseDeg = Math.round(((p.true_course_deg - p.mag_var_used_deg) % 360 + 360) % 360);
          }
        }
      }
    }

    if (!paths.length) continue;
    const fafToMap = fafFix && mapFix ? Math.round(nm(fafFix.lat, fafFix.lon, mapFix.lat, mapFix.lon) * 10) / 10 : null;
    const glidepath = vpas.length ? Math.max(...vpas) : null;
    out.push({
      airport,
      type: procType,
      name,
      paths,
      fixes: [...fixes.values()],
      course: mapCourseDeg,
      glidepath,
      fafToMap,
      ...(conditionalLegs.length ? { conditionalLegs } : {}),
    });
  }

  return out.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}
