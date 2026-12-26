// Fix symbols for procedure fixes, after the FAA Chart User's Guide shapes, drawn for skycake. Each is a dark halo pass
// so it reads over any chart, then the ink in currentColor (the fix tag's segment color).
import type { FixKind } from "./procedure.js";

const STAR = "M8 1.2 L9.9 6.1 L14.8 8 L9.9 9.9 L8 14.8 L6.1 9.9 L1.2 8 L6.1 6.1 Z";
const SMALL_STAR = "M8 2.6 L9.4 6.6 L13.4 8 L9.4 9.4 L8 13.4 L6.6 9.4 L2.6 8 L6.6 6.6 Z";
const RING = '<circle cx="8" cy="8" r="6.6"';
const DOT = '<circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="#0b0d10" stroke-width="1"/>';

/** shapes: self-closing elements without stroke or fill, drawn once as halo and once as ink. */
function svg(shapes: string[], { halo = 3.6, ink = 1.6, fill = 0.55, dots = false, dot = false } = {}): string {
  const dash = dots ? ' stroke-dasharray="0.1 2.2" stroke-linecap="round"' : "";
  const pass = (attrs: string) => shapes.map((s) => s.replace(/\/>$/, ` ${attrs}${dash}/>`)).join("");
  return (
    '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke-linejoin="round">' +
    pass(`stroke="#0b0d10" stroke-width="${halo}" stroke-opacity="0.9" fill="#14171c" fill-opacity="${fill}"`) +
    pass(`stroke="currentColor" stroke-width="${ink}"`) +
    (dot ? DOT : "") +
    "</svg>"
  );
}

export const FIX_SVG: Record<FixKind, string> = {
  flyby: svg([`<path d="${STAR}"/>`]),
  flyover: svg([`${RING}/>`, `<path d="${SMALL_STAR}"/>`]),
  vor: svg(['<path d="M4.6 2.1 L11.4 2.1 L14.8 8 L11.4 13.9 L4.6 13.9 L1.2 8 Z"/>'], { dot: true }),
  ndb: svg([`${RING}/>`, '<circle cx="8" cy="8" r="3.9"/>'], { halo: 3.8, ink: 2, fill: 0.35, dots: true, dot: true }),
  int: svg(['<path d="M8 1.8 L14.6 13.6 L1.4 13.6 Z"/>']),
};

/** The final approach fix: the Maltese cross of a plate's profile view, solid. */
export const FAF_SVG = '<svg class="faf" viewBox="0 0 16 16" aria-hidden="true"><path d="M7.2 7.2 L4.4 1.4 L11.6 1.4 L8.8 7.2 L14.6 4.4 L14.6 11.6 L8.8 8.8 L11.6 14.6 L4.4 14.6 L7.2 8.8 L1.4 11.6 L1.4 4.4 Z" fill="currentColor" stroke="#0b0d10" stroke-width="2" stroke-linejoin="round" paint-order="stroke"/></svg>';
