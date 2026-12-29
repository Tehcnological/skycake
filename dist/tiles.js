export const key = (t) => `${t.z}/${t.x}/${t.y}`;
/** The four tiles a zoom finer: north west, north east, south west, south east. */
export const kids = ({ z, x, y }) => [
    { z: z + 1, x: 2 * x, y: 2 * y },
    { z: z + 1, x: 2 * x + 1, y: 2 * y },
    { z: z + 1, x: 2 * x, y: 2 * y + 1 },
    { z: z + 1, x: 2 * x + 1, y: 2 * y + 1 },
];
/** The latitude y tiles down from the top at zoom z; y may be a fraction. */
export const latAt = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
export const box = ({ z, x, y }) => ({ s: latAt(y + 1, z), n: latAt(y, z), w: (x / 2 ** z) * 360 - 180, e: ((x + 1) / 2 ** z) * 360 - 180 });
/** How wide a tile is on the ground, NM. */
export const tileSize = ({ z, y }) => (21600 / 2 ** z) * Math.cos((latAt(y + 0.5, z) * Math.PI) / 180);
/**
 * The tiles to draw this frame, coarser before finer, and those to load. Ground once drawn stays drawn: a tile whose finer ones
 * aren't all there lies under those that are, and finer tiles stay until the coarser one replacing them has arrived.
 * pixels: the tile's width on screen in device pixels. far: its distance from the camera, NM.
 */
export function choose(roots, view, slot, { split = 614, max = 11 } = {}) {
    const load = [];
    // Drawn at full strength from the first frame, whatever it lies on: finer tiles stand on it or it replaces them.
    const solid = new Set();
    const plain = (tile) => ({ tile, sunk: [false, false, false, false], fading: [false, false, false, false], over: false });
    // The finer tiles that showed last frame, up to three zooms down.
    const finer = (t, deep = 3) => kids(t).flatMap((k) => {
        const s = slot(k);
        return s?.ready && s.seen ? [k] : deep > 1 ? finer(k, deep - 1) : [];
    });
    // Adds what to draw for t to out; true once everything in view under it is drawn in full.
    const pick = (t, out) => {
        if (!view.sees(t))
            return true;
        const s = slot(t);
        if (s?.blank)
            return true;
        if (t.z < max && view.pixels(t) > split) {
            const parts = kids(t).map((k) => {
                const draws = [];
                return { full: pick(k, draws), draws };
            });
            const under = parts.flatMap((p) => p.draws);
            if (parts.every((p) => p.full)) {
                out.push(...under);
                return true;
            }
            if (!s?.ready) {
                load.push({ tile: t, pri: view.far(t) / tileSize(t) - 2 });
                out.push(...under);
                return false;
            }
            for (const d of under)
                d.over = !solid.has(d);
            // Where a finer tile is still fading in, this one's rougher ground must not hide it. Only there: where it hid nothing,
            // airspace under the ground would show for as long as the fade.
            const self = { tile: t, sunk: parts.map((p) => p.full), fading: parts.map((p) => !p.full && p.draws[0]?.tile.z === t.z + 1), over: false };
            solid.add(self);
            out.push(self, ...under);
            return true;
        }
        if (!s?.ready) {
            load.push({ tile: t, pri: view.far(t) / tileSize(t) });
            for (const k of finer(t)) {
                const d = plain(k);
                solid.add(d);
                out.push(d);
            }
            return false;
        }
        const self = plain(t);
        out.push(self);
        if (s.shown >= 1)
            return true;
        if (!finer(t).length)
            return false;
        solid.add(self);
        return true;
    };
    const draw = [];
    for (const r of roots)
        pick(r, draw);
    return { draw, load };
}
