/**
 * The FAA's procedure charts (d-TPP) of an airport: its records in the cycle's metafile, grouped into charts with their
 * continuation pages, and matched to the procedures skycake builds from the CIFP. Pure; scripts/build-area.ts does the I/O.
 */
/** A chart in data/<area>/charts/<airport>.json: its pages (file names, first page first) and the procedures it draws. On the USA and Alaska maps a page is a region's file, a hosted PNG (https), or the FAA's own PDF (https). */
export type ChartEntry = {
    name: string;
    kind: "IAP" | "DP" | "STR";
    pages: string[];
    procedures: string[];
};
/** One <record> of the metafile. */
/** computer: a departure or arrival's computer code, "ARLIN.ARLIN4". */
export type ChartRecord = {
    code: string;
    name: string;
    pdf: string;
    action: string;
    computer: string;
};
/** The airport's block of the metafile, by its ICAO or FAA identifier. */
export declare const airportBlock: (meta: string, id: string) => string | undefined;
/** Every record of an airport's block, in metafile order. */
export declare const chartRecords: (block: string) => ChartRecord[];
/** Approaches, departures (obstacle departures included) and arrivals (deleted records left out), each with its continuation pages after the first. */
export declare function chartGroups(recs: ChartRecord[]): {
    kind: ChartEntry["kind"];
    name: string;
    pdfs: string[];
}[];
/** An airport's charts as links to the FAA's own PDFs, departures and arrivals matched by the metafile's computer codes: nothing downloaded. */
export declare function chartLinks(block: string, base: string, procedures: Parameters<typeof proceduresOn>[3]): ChartEntry[];
/** An airport's charts as rendered PNGs hosted at `base`, departures and arrivals matched by the metafile's computer codes. */
export declare function chartPages(block: string, base: string, procedures: Parameters<typeof proceduresOn>[3]): ChartEntry[];
/** The FAA's PDF of the airport's diagram. */
export declare const diagramLink: (block: string, base: string) => string | undefined;
/** A page's image file: "00322IL7R.PDF" to "00322il7r.png". */
export declare const pageFile: (pdf: string) => string;
/** Whether an approach chart's name ("ILS OR LOC/DME RWY 07L") draws a skycake procedure ("LOC RWY 07L"). */
export declare function approachMatches(chart: string, procedure: string): boolean;
/** Both names of every computer code, "(BXK4.BXK)", in a chart's text. */
export declare const codesIn: (text: string) => string[];
/** The airport's procedures a chart draws: approaches by type and runway, departures and arrivals by the computer code on the first page. */
export declare function proceduresOn(kind: ChartEntry["kind"], name: string, firstPageText: string, procedures: {
    type: "IAP" | "SID" | "STAR";
    name: string;
}[]): string[];
/** Procedures no chart draws. */
export declare const noChart: (entries: ChartEntry[], procedures: {
    name: string;
}[]) => string[];
/**
 * Degrees to turn a page clockwise so it reads left to right: 90 when most of its text runs bottom to top (the FAA prints
 * wide charts sideways on upright pages), 270 when most runs top to bottom, else 0. Items are pdf.js text items.
 */
export declare function pageTurn(items: {
    str: string;
    transform: number[];
}[]): 0 | 90 | 270;
