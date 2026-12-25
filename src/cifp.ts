// Shared pieces of the FAA CIFP (ARINC 424-18, 132 columns): fix positions, approach names, fix roles, distances.

/** Distance in NM, flat-earth: fine across one chart. */
export function nm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.hypot(x, lat2 - lat1) * 60;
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

/** Fix positions from the CIFP's waypoint, runway and navaid records. Keys come from cifpFixKey. */
export function cifpPositions(lines: string[]): Map<string, [number, number]> {
  const at = new Map<string, [number, number]>();
  for (const l of lines) {
    if (l[0] !== "S") continue;
    const sec = l[4] === "P" ? `P${l[12]}` : l.slice(4, 6);
    let key: string | null = null;
    if (sec === "PC" || sec === "PG" || sec === "PN") key = `${sec}|${l.slice(6, 10).trim()}|${l.slice(13, 18).trim()}`;
    else if (sec === "EA" || sec === "D " || sec === "DB") key = `${sec}|${l.slice(13, 18).trim()}|${l.slice(19, 21)}`;
    if (!key || at.has(key)) continue;
    const la = coord(l.slice(32, 41));
    const lo = coord(l.slice(41, 51));
    if (la !== null && lo !== null) at.set(key, [la, lo]);
  }
  return at;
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
