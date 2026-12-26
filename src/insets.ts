// Pictures the FAA prints out at sea on its sectionals: close-ups and diagrams of places elsewhere (Tampa in the Gulf). On one
// joined map they lie where they don't belong, so the USA and Alaska maps show plain water there. Corners read off the
// 2026-12-24 edition, a little outside each frame.
import type { Bounds } from "./airspace.js";
import type { Streamed } from "./fade.js";

type Corner = [lat: number, lon: number];
export const INSETS: Record<Streamed, Corner[][]> = {
  usa: [
    [[29.66, -87.05], [29.66, -85.88], [28.4, -85.88], [28.4, -87.05]], // Eglin
    [[29.29, -84.58], [29.29, -83.73], [28.18, -83.71], [28.18, -84.6]], // Tampa
    [[32.02, -79.78], [32.02, -78.42], [30.86, -78.5], [30.91, -79.82]], // Jacksonville
    [[27.997, -83.6], [27.997, -82.995], [26.6, -82.995], [24, -82.9995], [24, -83.6]], // the Miami chart's margin
  ],
  alaska: [
    [[56.12, -170.97], [56.15, -169.29], [54.69, -169.25], [54.67, -170.85]], // Pribilof Islands
    [[56.15, -167.47], [56.11, -165.07], [54.84, -165.15], [54.88, -167.49]], // Dutch Harbor
    [[57.01, -153.23], [56.98, -151.3], [55.56, -151.45], [55.62, -153.32]], // Kodiak
    [[59.17, -141.03], [59.23, -138.86], [58.71, -138.82], [58.63, -140.94]], // Bering Glacier
    [[58.67, -140.93], [58.73, -138.97], [57.98, -138.88], [57.92, -140.82]], // Juneau
    [[57.8, -140.38], [57.87, -137.32], [56.13, -137.25], [56.05, -140.14]], // Juneau high density traffic area
    [[55.9, -137.35], [55.94, -135.56], [54.53, -135.52], [54.5, -137.25]], // Ketchikan
    // Not insets but paper round islands no chart shows in place: St. Paul and St. George, the west of St. Matthew.
    [[57.5, -171.2], [57.5, -168.9], [56.3, -168.9], [56.3, -171.2]],
    [[60.95, -173.9], [60.95, -173], [60.1, -173], [60.1, -173.9]],
    [[68.25, -172.5], [68.25, -169.33], [67.08, -169.05], [67.01, -172.5]], // off Point Hope
  ],
};

/** Alaska's islands that no chart shows in place: kept lit, as plain land and water. */
export const UNCHARTED: Bounds[] = [{ s: 56.45, w: -170.9, n: 57.35, e: -169.2 }, { s: 60.25, w: -173.6, n: 60.8, e: -173 }];

/** The insets that touch a box. */
export const insetsIn = (map: Streamed, b: Bounds): Corner[][] => INSETS[map].filter((ring) => {
  const lats = ring.map((c) => c[0]), lons = ring.map((c) => c[1]);
  return Math.min(...lats) < b.n && Math.max(...lats) > b.s && Math.min(...lons) < b.e && Math.max(...lons) > b.w;
});
