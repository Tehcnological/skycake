import type { Bounds } from "./airspace.js";
import { type ProcType, type Procedure } from "./procedure.js";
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
    approximation_assumptions?: Record<string, unknown>;
    approximation_kind?: string;
    approximation_disclaimer?: string;
    arinc_wp_desc_role?: string;
    is_nominal?: boolean;
    nominal_assumptions?: Record<string, unknown>;
};
export type OpenFlightNavFeature = {
    type: "Feature";
    id?: string;
    geometry: {
        type: "Point";
        coordinates: number[];
    } | {
        type: "LineString";
        coordinates: number[][];
    } | {
        type: "MultiLineString";
        coordinates: number[][][];
    } | null;
    properties: OpenFlightNavFeatureProperties;
};
export type OpenFlightNavProcedureCollection = {
    type: "FeatureCollection";
    metadata: {
        contract: string;
        contract_minor?: number;
        schema_version: string;
        airac_cycle: string;
        effective_start_utc?: string;
        effective_end_utc?: string;
        airport_id: string;
        airport_mag_var_deg?: number | null;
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
export declare function importOpenFlightNavProcedures(fc: OpenFlightNavProcedureCollection, options?: ImportOpenFlightNavOptions): Procedure[];
