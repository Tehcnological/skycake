// Shared pieces of the FAA CIFP (ARINC 424-18, 132 columns): fix positions, approach names, fix roles, distances.
import { geodesicNm } from "./geodesic.js";

/** Distance in NM on the WGS84 ellipsoid. */
export function nm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return geodesicNm(lat1, lon1, lat2, lon2);
}

// ARINC 424 approach types (route type of the final approach) as the charts name them.
const TYPES: Record<string, string> = {
  I: "ILS", L: "LOC", B: "LOC BC", R: "RNAV (GPS)", H: "RNAV (RNP)", P: "GPS", V: "VOR", S: "VOR/DME", D: "VOR/DME", N: "NDB",
  Q: "NDB/DME", X: "LDA", U: "SDF", T: "TACAN",
};
const CIRCLING: Record<string, string> = {
  RNV: "RNAV (GPS)", VDM: "VOR/DME", VOR: "VOR", NDB: "NDB", GPS: "GPS", LOC: "LOC", LDA: "LDA", LBC: "LOC BC", TCN: "TACAN", SDF: "SDF", ILS: "ILS",
};

/** "I07L" -> "ILS RWY 07L", "R08-Y" -> "RNAV (GPS) Y RWY 08", "VDM-A" -> "VOR/DME-A". */
export function approachName(id: string): string {
  const c = id.match(/^([A-Z]{3})-([A-Z])$/);
  if (c) return `${CIRCLING[c[1]] ?? c[1]}-${c[2]}`;
  const r = id.match(/^([A-Z])(\d\d[LRC]?)-?([A-Z]?)$/);
  return r ? `${TYPES[r[1]] ?? r[1]}${r[3] ? ` ${r[3]}` : ""} RWY ${r[2]}` : id;
}

// N33263204 / W112193234: degrees, minutes, seconds in hundredths.
function coord(s: string): number | null {
  if (!/^[NSEW]\d{8,9}$/.test(s)) return null;
  const n = s.length - 6; // after the degrees: minutes, then seconds in hundredths
  const v = Number(s.slice(1, n)) + Number(s.slice(n, n + 2)) / 60 + Number(s.slice(n + 2)) / 360000;
  // East longitudes are past the date line, west of Alaska: 174 E is -186.
  return Math.round((s[0] === "S" || s[0] === "W" ? -v : s[0] === "E" ? v - 360 : v) * 1e5) / 1e5;
}

/** Parse ARINC 424-18 signed magnetic variation / station declination field (e.g. "E0120" -> +12.0, "W0085" -> -8.5). */
function declVal(s: string): number | null {
  if (!/^[EW]\d{4}$/.test(s)) return null;
  const v = Number(s.slice(1)) / 10;
  return s[0] === "W" ? -v : v;
}

/** ARINC 424-18 section+subsection code, properly handling Terminal NDB (`PN` at cols 5-6). */
export function cifpSection(l: string): string {
  if (l[4] === "P") return l[5] === "N" ? "PN" : `P${l[12]}`;
  return l.slice(4, 6);
}

/** Fix positions from the CIFP's waypoint, runway, localizer and navaid records. Keys come from cifpFixKey. */
export function cifpPositions(lines: string[]): Map<string, [number, number]> {
  const at = new Map<string, [number, number]>();
  for (const l of lines) {
    if (l[0] !== "S") continue;
    const sec = cifpSection(l);
    let key: string | null = null;
    if (sec === "PC" || sec === "PG" || sec === "PN") key = `${sec}|${l.slice(6, 10).trim()}|${l.slice(13, 18).trim()}`;
    else if (sec === "PI") key = `PI|${l.slice(6, 10).trim()}|${l.slice(13, 17).trim()}`;
    else if (sec === "EA" || sec === "D " || sec === "DB") key = `${sec}|${l.slice(13, 18).trim()}|${l.slice(19, 21)}`;
    if (!key || at.has(key)) continue;
    const la = coord(l.slice(32, 41));
    const lo = coord(l.slice(41, 51));
    if (la !== null && lo !== null) at.set(key, [la, lo]);
  }
  return at;
}

/**
 * DME antenna positions for VHF navaid (`D `) records, honoring split VOR/DME antennas (cols 56-74)
 * and falling back to the VOR position (cols 33-51) when colocated.
 */
export function cifpDmePositions(lines: string[]): Map<string, [number, number]> {
  const dme = new Map<string, [number, number]>();
  for (const l of lines) {
    if (l[0] !== "S" || l.slice(4, 6) !== "D ") continue;
    const key = `D |${l.slice(13, 18).trim()}|${l.slice(19, 21)}`;
    if (dme.has(key)) continue;
    const dla = coord(l.slice(55, 64));
    const dlo = coord(l.slice(64, 74));
    if (dla !== null && dlo !== null) {
      dme.set(key, [dla, dlo]);
    } else {
      const la = coord(l.slice(32, 41));
      const lo = coord(l.slice(41, 51));
      if (la !== null && lo !== null) dme.set(key, [la, lo]);
    }
  }
  return dme;
}

/**
 * Published station declinations (degrees, east positive) for VHF navaids (`D `, cols 75-79)
 * and ILS/LOC localizers (`PI`, cols 91-95).
 */
export function cifpNavaidDeclinations(lines: string[]): Map<string, number> {
  const decl = new Map<string, number>();
  for (const l of lines) {
    if (l[0] !== "S") continue;
    const sec = cifpSection(l);
    if (sec === "D ") {
      const key = `D |${l.slice(13, 18).trim()}|${l.slice(19, 21)}`;
      const v = declVal(l.slice(74, 79));
      if (v !== null && !decl.has(key)) decl.set(key, v);
    } else if (sec === "PI") {
      const key = `PI|${l.slice(6, 10).trim()}|${l.slice(13, 17).trim()}`;
      const v = declVal(l.slice(90, 95));
      if (v !== null && !decl.has(key)) decl.set(key, v);
    }
  }
  return decl;
}

/** Waypoint types from the CIFP's enroute and terminal waypoint records, keyed like cifpPositions: W an RNAV waypoint,
 * R a named intersection, C both. */
export function cifpWaypointTypes(lines: string[]): Map<string, string> {
  const types = new Map<string, string>();
  for (const l of lines) {
    if (l[0] !== "S") continue;
    const sec = l[4] === "P" ? `P${l[12]}` : l.slice(4, 6);
    const key = sec === "PC" ? `${sec}|${l.slice(6, 10).trim()}|${l.slice(13, 18).trim()}` : sec === "EA" ? `${sec}|${l.slice(13, 18).trim()}|${l.slice(19, 21)}` : null;
    if (key && !types.has(key)) types.set(key, l[26]);
  }
  return types;
}

/** The key cifpPositions files a leg's fix under. */
export function cifpFixKey(l: string, airport: string, fix: string): string {
  const sec = l.slice(36, 38);
  return sec[0] === "P" ? `${sec}|${airport}|${fix}` : `${sec}|${fix}|${l.slice(34, 36)}`;
}

/** Waypoint description code, 4th character: the fix's role on the way in. */
export const cifpRole = (l: string): "IAF" | "IF" | "FAF" | "MAP" | null =>
  "ACD".includes(l[42]) ? "IAF" : "BI".includes(l[42]) ? "IF" : l[42] === "F" ? "FAF" : l[42] === "M" ? "MAP" : null;
