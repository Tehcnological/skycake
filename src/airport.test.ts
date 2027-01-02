import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import type { AirspaceFile } from "./airspace.js";
import { airportList, findAirports } from "./search.js";
import { selectQuizAirports } from "./quizui.js";
import {
  DEFAULT_FACILITY_FILTER,
  facilityAccessLabel,
  facilityAccessWarning,
  facilityKind,
  facilityKindLabel,
  facilityUse,
  filterFacilities,
  filterNasrFacilitiesInBounds,
  mapNasrFacilityKind,
  mapNasrFacilityUse,
  matchesFacilityFilter,
  mergeNasrFacilities,
  parseNasrAptBaseCsv,
  parseNasrAptTxt,
  type Airport,
} from "./airport.js";

const SAMPLE_FACILITIES: Airport[] = [
  { id: "KPHX", faaId: "PHX", name: "PHOENIX SKY HARBOR", lat: 33.4343, lon: -112.0116, elev: 1135, procedures: [] },
  { id: "2W6", name: "ST MARYS COUNTY", lat: 38.3154, lon: -76.5501, elev: 142, procedures: [] },
  { id: "E25", name: "WICKENBURG MUNI", lat: 33.9689, lon: -112.7986, elev: 2377, ppr: true, procedures: [] },
  { id: "0AZ0", name: "DESERT RANCH STRIP", lat: 33.61, lon: -112.22, elev: 1320, use: "private", procedures: [] },
  { id: "AZ41", name: "HOSPITAL HELIPAD", lat: 33.47, lon: -112.07, elev: 1150, facility: "heliport", use: "private", ppr: true, procedures: [] },
  { id: "PHX1", name: "DOWNTOWN HELIPORT", lat: 33.45, lon: -112.06, elev: 1120, facility: "heliport", procedures: [] },
  { id: "KLUF", faaId: "LUF", name: "LUKE AFB", lat: 33.535, lon: -112.383, elev: 1085, use: "military", procedures: [] },
  { id: "S50", name: "LAKE UNION SEAPLANE", lat: 47.629, lon: -122.339, elev: 14, facility: "seaplane", procedures: [] },
  { id: "62AZ", name: "ESTRELLA SAILPORT", lat: 33.08, lon: -112.16, elev: 1275, facility: "gliderport", procedures: [] },
  { id: "UL01", name: "DESERT ULTRALIGHT", lat: 33.3, lon: -111.7, elev: 1250, facility: "ultralight", use: "private", procedures: [] },
  { id: "BL01", name: "VALLEY BALLOONPORT", lat: 33.4, lon: -111.8, elev: 1200, facility: "balloonport", procedures: [] },
];

test("backward-compatible defaults treat omitted facility/use as public-use airport", () => {
  const legacy: Airport = {
    id: "KCHD",
    name: "CHANDLER MUNI",
    lat: 33.2691,
    lon: -111.8111,
    elev: 1243,
    procedures: [],
  };
  assert.equal(facilityKind(legacy), "airport");
  assert.equal(facilityUse(legacy), "public");
  assert.equal(facilityKindLabel(legacy), "Airport");
  assert.equal(facilityAccessLabel(legacy), "");
  assert.equal(facilityAccessWarning(legacy), null);
  assert.equal(matchesFacilityFilter(legacy), true);
  assert.equal(matchesFacilityFilter(legacy, DEFAULT_FACILITY_FILTER), true);
});

test("facilityAccessLabel and facilityAccessWarning clearly identify private, military, PPR, and non-airport facilities", () => {
  assert.equal(facilityAccessLabel({ use: "public" }), "");
  assert.equal(facilityAccessLabel({ use: "public", ppr: true }), "Public (PPR)");
  assert.equal(facilityAccessLabel({ use: "private" }), "Private");
  assert.equal(facilityAccessLabel({ use: "private", ppr: true }), "Private (PPR)");
  assert.equal(facilityAccessLabel({ use: "military" }), "Military");
  assert.equal(facilityAccessLabel({ use: "military", ppr: true }), "Military (PPR)");

  assert.equal(facilityAccessWarning({ facility: "airport", use: "public" }), null);
  assert.match(facilityAccessWarning({ use: "private" }) ?? "", /Private airport/i);
  assert.match(facilityAccessWarning({ use: "military" }) ?? "", /Military airport/i);
  assert.match(facilityAccessWarning({ use: "public", ppr: true }) ?? "", /Public \(PPR\)/i);
  assert.match(facilityAccessWarning({ facility: "heliport", use: "public" }) ?? "", /Heliport/i);
  assert.match(facilityAccessWarning({ facility: "heliport", use: "private", ppr: true }) ?? "", /Private \(PPR\) heliport/i);
  assert.match(facilityAccessWarning({ facility: "seaplane", use: "public" }) ?? "", /Seaplane Base/i);
});

test("matchesFacilityFilter and filterFacilities default to public-use airports only and honor explicit toggles", () => {
  const defaultPublic = filterFacilities(SAMPLE_FACILITIES);
  assert.deepEqual(
    defaultPublic.map((a) => a.id),
    ["KPHX", "2W6", "E25"],
    "default filter includes public-use airports only (including 3-char FAA LIDs and public PPR)",
  );

  // Enable private only -> adds private airport, NOT private heliport or private ultralight
  const withPrivate = filterFacilities(SAMPLE_FACILITIES, { includePrivate: true });
  assert.deepEqual(
    withPrivate.map((a) => a.id),
    ["KPHX", "2W6", "E25", "0AZ0"],
  );

  // Enable heliports only -> adds public heliport, NOT private heliport
  const withHeliports = filterFacilities(SAMPLE_FACILITIES, { includeHeliports: true });
  assert.deepEqual(
    withHeliports.map((a) => a.id),
    ["KPHX", "2W6", "E25", "PHX1"],
  );

  // Enable BOTH private and heliports -> adds private heliport too
  const withPrivHeli = filterFacilities(SAMPLE_FACILITIES, { includePrivate: true, includeHeliports: true });
  assert.deepEqual(
    withPrivHeli.map((a) => a.id),
    ["KPHX", "2W6", "E25", "0AZ0", "AZ41", "PHX1"],
  );

  // Enable military -> adds KLUF
  const withMil = filterFacilities(SAMPLE_FACILITIES, { includeMilitary: true });
  assert.deepEqual(
    withMil.map((a) => a.id),
    ["KPHX", "2W6", "E25", "KLUF"],
  );

  // Enable other (seaplane/gliderport/balloonport; private ultralight still needs includePrivate)
  const withOther = filterFacilities(SAMPLE_FACILITIES, { includeOther: true });
  assert.deepEqual(
    withOther.map((a) => a.id),
    ["KPHX", "2W6", "E25", "S50", "62AZ", "BL01"],
  );

  // All enabled -> every facility included
  const all = filterFacilities(SAMPLE_FACILITIES, {
    includePrivate: true,
    includeHeliports: true,
    includeOther: true,
    includeMilitary: true,
  });
  assert.equal(all.length, SAMPLE_FACILITIES.length);
});

test("mapNasrFacilityKind and mapNasrFacilityUse cover all FAA NASR and OpenFlightNav codes", () => {
  assert.equal(mapNasrFacilityKind("A"), "airport");
  assert.equal(mapNasrFacilityKind("APT"), "airport");
  assert.equal(mapNasrFacilityKind("H"), "heliport");
  assert.equal(mapNasrFacilityKind("HEL"), "heliport");
  assert.equal(mapNasrFacilityKind("C"), "seaplane");
  assert.equal(mapNasrFacilityKind("SEA"), "seaplane");
  assert.equal(mapNasrFacilityKind("G"), "gliderport");
  assert.equal(mapNasrFacilityKind("GLD"), "gliderport");
  assert.equal(mapNasrFacilityKind("U"), "ultralight");
  assert.equal(mapNasrFacilityKind("ULT"), "ultralight");
  assert.equal(mapNasrFacilityKind("B"), "balloonport");
  assert.equal(mapNasrFacilityKind("BAL"), "balloonport");
  assert.equal(mapNasrFacilityKind("STOL"), "other");
  assert.equal(mapNasrFacilityKind(""), "airport");

  assert.equal(mapNasrFacilityUse("PU", "PU"), "public");
  assert.equal(mapNasrFacilityUse("PR", "PR"), "private");
  assert.equal(mapNasrFacilityUse("PR", "MA"), "military");
  assert.equal(mapNasrFacilityUse("PU", "MN"), "military");
  assert.equal(mapNasrFacilityUse("PR", "MR"), "military");
  assert.equal(mapNasrFacilityUse("PU", "CG"), "military");
  assert.equal(mapNasrFacilityUse("", ""), "public");
});

test("parseNasrAptBaseCsv ingests all FAA facility types, omits default fields, supports 3-4 char LIDs, and skips closed rows", () => {
  const csv = [
    "ARPT_ID,ICAO_ID,ARPT_NAME,SITE_TYPE_CODE,FACILITY_USE_CODE,OWNERSHIP_TYPE_CODE,ARPT_STATUS,LAT_DECIMAL,LONG_DECIMAL,ELEV,MAG_VARN,MAG_HEMIS,PPR",
    "PHX,KPHX,PHOENIX SKY HARBOR INTL,A,PU,PU,O,33.43428,-112.01158,1135,11,E,N",
    "2W6,,ST MARYS COUNTY RGNL,A,PU,PU,O,38.31540,-76.55010,142,11,W,N",
    "0AZ0,NULL,DESERT RANCH,A,PR,PR,O,33.61000,-112.22000,1320,11,E,Y",
    "AZ41,,BANNER MEDICAL,H,PR,PR,O,33.47000,-112.07000,1150,11,E,YES",
    "S50,,KENMORE AIR HARBOR,C,PU,PR,O,47.62900,-122.33900,14,16,E,",
    "62AZ,,ESTRELLA SAILPORT,G,PU,PR,O,33.08000,-112.16000,1275,11,E,",
    "UL01,,MESA ULTRALIGHT,U,PR,PR,O,33.30000,-111.70000,1250,11,E,",
    "BL01,,VALLEY BALLOONPORT,B,PU,PU,O,33.40000,-111.80000,1200,11,E,",
    "LUF,KLUF,LUKE AFB,A,PR,MA,O,33.53500,-112.38300,1085,11,E,Y",
    "CLSD,,CLOSED FIELD,A,PU,PU,CP,33.50000,-112.10000,1100,11,E,",
    // Unclosed quoted trailing row must be dropped cleanly
    'BAD1,,"UNCLOSED QUOTE,A,PU,PU,O,33.5,-112.1,1000,11,E,',
  ].join("\n");

  const parsed = parseNasrAptBaseCsv(csv);
  assert.equal(parsed.length, 9, "9 operational facilities (skips closed CP and malformed trailing row)");

  const phx = parsed.find((a) => a.id === "KPHX")!;
  assert.equal(phx.faaId, "PHX");
  assert.equal(phx.variation, 11);
  assert.equal("facility" in phx, false, "default facility='airport' must be omitted on disk");
  assert.equal("use" in phx, false, "default use='public' must be omitted on disk");
  assert.equal("ppr" in phx, false, "default ppr=false must be omitted on disk");

  const stMarys = parsed.find((a) => a.id === "2W6")!;
  assert.equal(stMarys.faaId, undefined, "no redundant faaId when id === faaId");
  assert.equal(stMarys.variation, -11);

  const ranch = parsed.find((a) => a.id === "0AZ0")!;
  assert.equal(ranch.use, "private");
  assert.equal(ranch.ppr, true);
  assert.equal("facility" in ranch, false);

  const heli = parsed.find((a) => a.id === "AZ41")!;
  assert.equal(heli.facility, "heliport");
  assert.equal(heli.use, "private");
  assert.equal(heli.ppr, true);

  const sea = parsed.find((a) => a.id === "S50")!;
  assert.equal(sea.facility, "seaplane");
  assert.equal("use" in sea, false, "public-use seaplane omits use");

  assert.equal(parsed.find((a) => a.id === "62AZ")!.facility, "gliderport");
  assert.equal(parsed.find((a) => a.id === "UL01")!.facility, "ultralight");
  assert.equal(parsed.find((a) => a.id === "BL01")!.facility, "balloonport");

  const luke = parsed.find((a) => a.id === "KLUF")!;
  assert.equal(luke.faaId, "LUF");
  assert.equal(luke.use, "military");
  assert.equal(luke.ppr, true);

  // Bounds filtering (Arizona only excludes S50 and 2W6)
  const azOnly = parseNasrAptBaseCsv(csv, { s: 31.8, w: -113, n: 34.25, e: -110.27 });
  assert.equal(azOnly.some((a) => a.id === "S50"), false);
  assert.equal(azOnly.some((a) => a.id === "2W6"), false);
  assert.equal(azOnly.some((a) => a.id === "KPHX"), true);
});

test("parseNasrAptTxt parses legacy fixed-width APT records including antimeridian Alaska bounds", () => {
  const makeAptLine = (fields: {
    siteType: string;
    faaId: string;
    name: string;
    own: string;
    use: string;
    latDms: string;
    lonDms: string;
    elev: string;
    magVar: string;
    status: string;
    icao?: string;
    pprText?: string;
  }): string => {
    const buf = new Array<string>(1220).fill(" ");
    const put = (pos1: number, text: string) => {
      for (let i = 0; i < text.length; i++) buf[pos1 - 1 + i] = text[i];
    };
    put(1, "APT");
    put(15, fields.siteType);
    put(28, fields.faaId);
    put(134, fields.name);
    put(184, fields.own);
    put(186, fields.use);
    put(524, fields.latDms);
    put(551, fields.lonDms);
    put(579, fields.elev);
    put(587, fields.magVar);
    put(841, fields.status);
    if (fields.pprText) put(860, fields.pprText);
    if (fields.icao) put(1211, fields.icao);
    return buf.join("");
  };

  const txt = [
    makeAptLine({
      siteType: "AIRPORT",
      faaId: "SYA",
      name: "EARECKSON AS",
      own: "MA",
      use: "PR",
      latDms: "52-42-44.0000N",
      lonDms: "174-06-49.0000E",
      elev: "98",
      magVar: "06E",
      status: "O",
      icao: "PASY",
      pprText: "PPR",
    }),
    makeAptLine({
      siteType: "HELIPORT",
      faaId: "9AK1",
      name: "ALASKA MED HELIPORT",
      own: "PR",
      use: "PR",
      latDms: "61-12-00.0000N",
      lonDms: "149-50-00.0000W",
      elev: "150",
      magVar: "15E",
      status: "O",
    }),
  ].join("\n");

  const akBounds = { s: 50, w: -190, n: 72, e: -130 };
  const parsed = parseNasrAptTxt(txt, akBounds);
  assert.equal(parsed.length, 2);

  const pasy = parsed.find((a) => a.id === "PASY")!;
  assert.equal(pasy.faaId, "SYA");
  assert.equal(pasy.use, "military");
  assert.equal(pasy.ppr, true);
  assert.ok(pasy.lon < -185 && pasy.lon > -186, `expected western-extended Alaska lon, got ${pasy.lon}`);

  const heli = parsed.find((a) => a.id === "9AK1")!;
  assert.equal(heli.facility, "heliport");
  assert.equal(heli.use, "private");
});

test("mergeNasrFacilities enriches CIFP airports and appends non-IAP facilities compactly", () => {
  const cifpAirports: Airport[] = [
    {
      id: "KPHX",
      name: "PHOENIX SKY HARBOR INTL",
      lat: 33.43428,
      lon: -112.01158,
      elev: 1135,
      procedures: [{ type: "IAP", name: "ILS RWY 25L" }],
    },
  ];
  const nasr: Airport[] = [
    {
      id: "KPHX",
      faaId: "PHX",
      name: "PHOENIX SKY HARBOR INTL",
      lat: 33.43428,
      lon: -112.01158,
      elev: 1135,
      variation: 11,
      procedures: [],
    },
    {
      id: "0AZ0",
      name: "DESERT RANCH",
      lat: 33.61,
      lon: -112.22,
      elev: 1320,
      use: "private",
      ppr: true,
      procedures: [],
    },
  ];

  const merged = mergeNasrFacilities(cifpAirports, nasr);
  assert.equal(merged.length, 2);
  const phx = merged.find((a) => a.id === "KPHX")!;
  assert.equal(phx.procedures.length, 1, "must preserve CIFP procedures");
  assert.equal(phx.faaId, "PHX");
  assert.equal(phx.variation, 11);
  assert.equal("facility" in phx, false);
  assert.equal("use" in phx, false);

  const ranch = merged.find((a) => a.id === "0AZ0")!;
  assert.equal(ranch.use, "private");
  assert.equal(ranch.ppr, true);
  assert.deepEqual(ranch.procedures, []);
});

test("L-4: filterNasrFacilitiesInBounds persists western-extended -18x longitude for Alaska Aleutian facilities", () => {
  const akBounds = { s: 50, w: -190, n: 72, e: -130 };
  const pasyRaw: Airport = {
    id: "PASY",
    faaId: "SYA",
    name: "EARECKSON AS",
    lat: 52.71222,
    lon: 174.11361,
    elev: 98,
    use: "military",
    ppr: true,
    procedures: [],
  };
  const pancRaw: Airport = {
    id: "PANC",
    faaId: "ANC",
    name: "TED STEVENS ANCHORAGE INTL",
    lat: 61.17432,
    lon: -149.99636,
    elev: 152,
    procedures: [],
  };
  const kphxRaw: Airport = {
    id: "KPHX",
    faaId: "PHX",
    name: "PHOENIX SKY HARBOR INTL",
    lat: 33.43428,
    lon: -112.01158,
    elev: 1135,
    procedures: [],
  };

  const filtered = filterNasrFacilitiesInBounds([pasyRaw, pancRaw, kphxRaw], akBounds);
  assert.equal(filtered.length, 2);

  const pasy = filtered.find((a) => a.id === "PASY")!;
  assert.ok(pasy.lon < -185 && pasy.lon > -186, `expected persisted -185.88639 lon, got ${pasy.lon}`);
  assert.equal(pasy.lon, -185.88639);
  assert.equal(pasyRaw.lon, 174.11361, "must not mutate original input Airport object");

  const panc = filtered.find((a) => a.id === "PANC")!;
  assert.equal(panc.lon, -149.99636);
});

test("RP3a-02: live FAA NASR enrichment across regional and national area.json preserves anti-clutter defaults and compact schema", () => {
  const readArea = (rel: string) =>
    JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8")) as AirspaceFile;

  const phx = readArea("data/phoenix/area.json");
  const den = readArea("data/denver/area.json");
  const wdc = readArea("data/washington/area.json");
  const ak = readArea("maps/alaska/area.json");
  const usa = readArea("maps/usa/area.json");

  assert.equal(phx.airports.find((a) => a.id === "KLUF")?.use, "military");
  assert.equal(den.airports.find((a) => a.id === "KBKF")?.use, "military");
  assert.equal(wdc.airports.find((a) => a.id === "KADW")?.use, "military");

  const pasy = ak.airports.find((a) => a.id === "PASY");
  assert.ok(pasy, "PASY must be present in maps/alaska/area.json");
  assert.equal(pasy.use, "military");
  assert.ok(pasy.lon < -185 && pasy.lon > -186, `PASY must persist western-extended Alaska lon, got ${pasy.lon}`);

  assert.ok(usa.airports.length > 18000, `expected > 18,000 US NASR facilities, got ${usa.airports.length}`);
  assert.ok(ak.airports.length > 700, `expected > 700 Alaska NASR facilities, got ${ak.airports.length}`);
  const usaBytes = statSync(new URL("../maps/usa/area.json", import.meta.url)).size;
  assert.ok(usaBytes < 25 * 1024 * 1024, `maps/usa/area.json must stay < 25 MiB, got ${usaBytes} bytes`);

  // Compact backward-compatible schema: default facility="airport" and use="public" omitted on disk.
  for (const a of usa.airports) {
    assert.notEqual(a.facility, "airport", `${a.id} must omit default facility="airport"`);
    assert.notEqual(a.use, "public", `${a.id} must omit default use="public"`);
  }

  // Anti-clutter invariant: non-IAP facilities do not pollute default general search, airport list, or quiz selection.
  assert.equal(airportList(phx.airports).length, phx.airports.filter((a) => a.procedures.length > 0).length);
  assert.equal(findAirports("hel", phx.airports).every((a) => a.procedures.length > 0), true);
  const quizIds = selectQuizAirports(phx);
  assert.equal(quizIds.every((id) => (phx.airports.find((a) => a.id === id)?.procedures.length ?? 0) > 0), true);
});
