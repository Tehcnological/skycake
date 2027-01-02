import type { Bounds } from "./airspace.js";
import type { ProcType } from "./procedure.js";
export type FacilityKind = "airport" | "heliport" | "seaplane" | "gliderport" | "ultralight" | "balloonport" | "other";
export type FacilityUse = "public" | "private" | "military";
export type FacilityFilter = {
    includePrivate?: boolean;
    includeHeliports?: boolean;
    includeOther?: boolean;
    includeMilitary?: boolean;
};
/** Default facility filter: public-use airports only (D-3 Modified B). */
export declare const DEFAULT_FACILITY_FILTER: Readonly<Required<FacilityFilter>>;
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
    procedures: {
        type: ProcType;
        name: string;
    }[];
    diagram?: {
        url: string;
        bounds: Bounds;
    };
    /** The FAA's own PDF of it, where there is no picture to lay on the ground. */
    diagramPdf?: string;
};
export declare const FACILITY_KINDS: readonly FacilityKind[];
export declare const FACILITY_USES: readonly FacilityUse[];
/** Normalized landing facility kind (omitted defaults to "airport"). */
export declare function facilityKind(a: Pick<Airport, "facility">): FacilityKind;
/** Normalized facility access use (omitted defaults to "public"). */
export declare function facilityUse(a: Pick<Airport, "use">): FacilityUse;
/** Human-readable facility kind label. */
export declare function facilityKindLabel(a: Pick<Airport, "facility">): string;
/**
 * Clear access restriction badge label for UI display:
 * - "" for standard unrestricted public-use facilities
 * - "Public (PPR)", "Private", "Private (PPR)", "Military", "Military (PPR)"
 */
export declare function facilityAccessLabel(a: Pick<Airport, "use" | "ppr">): string;
/**
 * Descriptive access/facility warning whenever a route includes a private, military, PPR,
 * heliport, seaplane, gliderport, ultralight, balloonport, or other non-standard facility.
 * Returns null for standard unrestricted public-use airports.
 */
export declare function facilityAccessWarning(a: Pick<Airport, "facility" | "use" | "ppr">): string | null;
/**
 * Returns true if the facility passes the given FacilityFilter.
 * Default filter matches unrestricted or PPR public-use airports only (`facility === "airport"` and `use === "public"`).
 * Non-default combinations require every applicable flag (e.g. a private heliport requires BOTH includePrivate and includeHeliports).
 */
export declare function matchesFacilityFilter(a: Pick<Airport, "facility" | "use">, filter?: FacilityFilter): boolean;
/** Filter an array of landing facilities according to `filter` (defaults to public-use airports only). */
export declare function filterFacilities<T extends Pick<Airport, "facility" | "use">>(airports: readonly T[], filter?: FacilityFilter): T[];
/** Map FAA NASR SITE_TYPE_CODE or OpenFlightNav facility code to SkyCake FacilityKind. */
export declare function mapNasrFacilityKind(code: string | null | undefined): FacilityKind;
/**
 * Map FAA NASR FACILITY_USE_CODE and OWNERSHIP_TYPE_CODE to SkyCake FacilityUse.
 * Military ownership (MA, MN, MR, CG) takes precedence over PU/PR; omitted defaults to "public".
 */
export declare function mapNasrFacilityUse(useCode: string | null | undefined, ownershipCode?: string | null | undefined): FacilityUse;
/**
 * Filter parsed NASR facilities to `bounds`, persisting western-extended longitude
 * (`lon - 360` when `bounds.w < -180 && lon > bounds.e`, e.g. Alaska Aleutian islands)
 * onto the returned Airport objects so map placement and coordinate queries stay continuous.
 */
export declare function filterNasrFacilitiesInBounds(facilities: readonly Airport[], bounds: Bounds): Airport[];
/**
 * Parse FAA NASR 28-day `APT_BASE.csv` into compact, backward-compatible Airport records.
 * Ingests all FAA landing facilities (airports, heliports, seaplane bases, gliderports,
 * ultralight parks, balloonports) across public, private, and military ownership, while
 * omitting default `facility: "airport"` and `use: "public"` so `area.json` stays compact.
 */
export declare function parseNasrAptBaseCsv(csvText: string, bounds?: Bounds): Airport[];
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
export declare function parseNasrAptTxt(txtText: string, bounds?: Bounds): Airport[];
/**
 * Merge NASR landing facilities with CIFP procedure airports:
 * - Existing CIFP airports preserve their procedures, diagrams, and diagramPdf while picking up
 *   NASR facility/use/ppr/faaId/variation metadata when missing.
 * - Non-IAP NASR landing facilities (public, private, military, heliports, seaplane bases, etc.)
 *   are appended with `procedures: []`, omitting default `facility: "airport"` and `use: "public"`.
 */
export declare function mergeNasrFacilities(cifpAirports: readonly Airport[], nasrFacilities: readonly Airport[]): Airport[];
