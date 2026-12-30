/** Distance in NM on the WGS84 ellipsoid. */
export declare function nm(lat1: number, lon1: number, lat2: number, lon2: number): number;
/** "I07L" -> "ILS RWY 07L", "R08-Y" -> "RNAV (GPS) Y RWY 08", "VDM-A" -> "VOR/DME-A". */
export declare function approachName(id: string): string;
/** ARINC 424-18 section+subsection code, properly handling Terminal NDB (`PN` at cols 5-6). */
export declare function cifpSection(l: string): string;
/** Fix positions from the CIFP's waypoint, runway, localizer and navaid records. Keys come from cifpFixKey. */
export declare function cifpPositions(lines: string[]): Map<string, [number, number]>;
/**
 * DME antenna positions for VHF navaid (`D `) records, honoring split VOR/DME antennas (cols 56-74)
 * and falling back to the VOR position (cols 33-51) when colocated.
 */
export declare function cifpDmePositions(lines: string[]): Map<string, [number, number]>;
/**
 * Published station declinations (degrees, east positive) for VHF navaids (`D `, cols 75-79)
 * and ILS/LOC localizers (`PI`, cols 91-95).
 */
export declare function cifpNavaidDeclinations(lines: string[]): Map<string, number>;
/** Waypoint types from the CIFP's enroute and terminal waypoint records, keyed like cifpPositions: W an RNAV waypoint,
 * R a named intersection, C both. */
export declare function cifpWaypointTypes(lines: string[]): Map<string, string>;
/** The key cifpPositions files a leg's fix under. */
export declare function cifpFixKey(l: string, airport: string, fix: string): string;
/** Waypoint description code, 4th character: the fix's role on the way in. */
export declare const cifpRole: (l: string) => "IAF" | "IF" | "FAF" | "MAP" | null;
