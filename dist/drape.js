// Fast, exact hole-aware terrain-draping triangulation for AGL sheets (E700 and mountainous AGL SUAs).
// Pure math: no DOM or Three.js scene dependencies, so it can be unit-tested and benchmarked directly.
// Uses row-scanline parity for strictly interior grid cells and exact horizontal slab trapezoidation for boundary cells,
// avoiding Sutherland-Hodgman zero-width bridges and Earcut coincident-hole artifacts on arbitrary concave/holed rings.
const EPS = 1e-9;
function segsOf(ring) {
    const out = [];
    for (let i = 0; i < ring.length; i++) {
        const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
        if (Math.abs(x1 - x0) < EPS && Math.abs(z1 - z0) < EPS)
            continue;
        out.push({
            x0, z0, x1, z1,
            minX: Math.min(x0, x1), maxX: Math.max(x0, x1),
            minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1),
            mark: 0,
        });
    }
    return out;
}
/** True when a segment's bounding box overlaps [x0, x1] x [z0, z1] and the segment actually enters the box. */
function segHitsCell(s, x0, x1, z0, z1) {
    if (s.maxX < x0 || s.minX > x1 || s.maxZ < z0 || s.minZ > z1)
        return false;
    let t0 = 0, t1 = 1;
    const dx = s.x1 - s.x0, dz = s.z1 - s.z0;
    // Unrolled Liang-Barsky clip against the four cell edges (zero allocations).
    if (dx === 0) {
        if (s.x0 < x0 || s.x0 > x1)
            return false;
    }
    else {
        const inv = 1 / dx;
        let a = (x0 - s.x0) * inv, b = (x1 - s.x0) * inv;
        if (a > b) {
            const tmp = a;
            a = b;
            b = tmp;
        }
        if (a > t0)
            t0 = a;
        if (b < t1)
            t1 = b;
        if (t0 > t1)
            return false;
    }
    if (dz === 0) {
        if (s.z0 < z0 || s.z0 > z1)
            return false;
    }
    else {
        const inv = 1 / dz;
        let a = (z0 - s.z0) * inv, b = (z1 - s.z0) * inv;
        if (a > b) {
            const tmp = a;
            a = b;
            b = tmp;
        }
        if (a > t0)
            t0 = a;
        if (b < t1)
            t1 = b;
        if (t0 > t1)
            return false;
    }
    return true;
}
/**
 * Triangulate a terrain-following polygon (outer ring + optional holes) over a regular grid without clipping
 * strictly interior or strictly exterior cells. Interior cells are classified via O(1) row-scanline parity
 * and emit two direct triangles; boundary cells use exact even-odd horizontal slab trapezoidation clipped to
 * [x0, x1] x [z0, z1], guaranteeing zero stray triangles inside holes or outside concave re-entries.
 */
export function drapeRing(outer, holes, grid, _triangulate) {
    const { width, depth, cx, cz, cw, cd, lift } = grid;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < outer.length; i++) {
        const x = outer[i][0], z = outer[i][1];
        if (x < minX)
            minX = x;
        if (x > maxX)
            maxX = x;
        if (z < minZ)
            minZ = z;
        if (z > maxZ)
            maxZ = z;
    }
    const jStart = Math.max(0, Math.floor((minZ + depth / 2) / cd));
    const jEnd = Math.min(cz, Math.ceil((maxZ + depth / 2) / cd));
    const iStart = Math.max(0, Math.floor((minX + width / 2) / cw));
    const iEnd = Math.min(cx, Math.ceil((maxX + width / 2) / cw));
    const nRows = Math.max(0, jEnd - jStart);
    const nCols = Math.max(0, iEnd - iStart);
    const outerSegs = segsOf(outer);
    const holeSegs = holes.map(segsOf);
    const allSegs = [...outerSegs, ...holeSegs.flat()];
    // Bucket all segments (outer + holes) by grid row j so even-odd parity across the entire row is exact.
    const rowSegs = Array.from({ length: nRows }, () => []);
    for (let si = 0; si < allSegs.length; si++) {
        const s = allSegs[si];
        const r0 = Math.max(jStart, Math.floor((s.minZ + depth / 2) / cd));
        const r1 = Math.min(jEnd - 1, Math.floor((s.maxZ + depth / 2) / cd));
        for (let j = r0; j <= r1; j++)
            rowSegs[j - jStart].push(s);
    }
    const verts = [];
    let cellsTested = 0, cellsInteriorDirect = 0, cellsClipped = 0;
    const pushTri = (ax, az, bx, bz, cxp, czp) => {
        verts.push(ax, lift(ax, az), az, bx, lift(bx, bz), bz, cxp, lift(cxp, czp), czp);
    };
    const colSegs = Array.from({ length: nCols }, () => []);
    const dirtyCols = [];
    const rowCross = [];
    const zCuts = [];
    const hits = [];
    let cellMark = 0;
    for (let j = jStart; j < jEnd; j++) {
        const z0 = -depth / 2 + j * cd, z1 = z0 + cd, zc = z0 + cd * 0.5;
        const segs = rowSegs[j - jStart];
        if (!segs.length) {
            cellsTested += nCols;
            continue;
        }
        // Compute exact scanline x-crossings once per row at cell midpoint zc, and bucket row segments by column.
        rowCross.length = 0;
        dirtyCols.length = 0;
        for (let k = 0; k < segs.length; k++) {
            const s = segs[k];
            if ((s.z0 > zc) !== (s.z1 > zc)) {
                rowCross.push(s.x0 + ((zc - s.z0) / (s.z1 - s.z0)) * (s.x1 - s.x0));
            }
            const c0 = Math.max(iStart, Math.floor((s.minX + width / 2) / cw));
            const c1 = Math.min(iEnd - 1, Math.floor((s.maxX + width / 2) / cw));
            for (let i = c0; i <= c1; i++) {
                const x0 = -width / 2 + i * cw, x1 = x0 + cw;
                if (segHitsCell(s, x0, x1, z0, z1)) {
                    const ci = i - iStart;
                    const bucket = colSegs[ci];
                    if (bucket.length === 0)
                        dirtyCols.push(ci);
                    bucket.push(s);
                }
            }
        }
        if (rowCross.length > 1)
            rowCross.sort((a, b) => a - b);
        let pIdx = 0;
        for (let i = iStart; i < iEnd; i++) {
            cellsTested++;
            const x0 = -width / 2 + i * cw, x1 = x0 + cw, xc = x0 + cw * 0.5;
            while (pIdx < rowCross.length && rowCross[pIdx] < xc)
                pIdx++;
            const cellSegs = colSegs[i - iStart];
            if (!cellSegs.length) {
                if (((rowCross.length - pIdx) & 1) === 1) {
                    cellsInteriorDirect++;
                    pushTri(x0, z0, x1, z0, x1, z1);
                    pushTri(x0, z0, x1, z1, x0, z1);
                }
                continue;
            }
            // Boundary cell: exact horizontal slab trapezoidation inside [x0, x1] x [z0, z1].
            cellsClipped++;
            cellMark++;
            zCuts.length = 0;
            zCuts.push(z0, z1);
            for (let k = 0; k < cellSegs.length; k++) {
                const s = cellSegs[k];
                s.mark = cellMark;
                if (s.z0 > z0 + EPS && s.z0 < z1 - EPS)
                    zCuts.push(s.z0);
                if (s.z1 > z0 + EPS && s.z1 < z1 - EPS)
                    zCuts.push(s.z1);
                const dx = s.x1 - s.x0, dz = s.z1 - s.z0;
                if (Math.abs(dx) > EPS && Math.abs(dz) > EPS) {
                    const tA = (x0 - s.x0) / dx;
                    if (tA > EPS && tA < 1 - EPS) {
                        const zi = s.z0 + tA * dz;
                        if (zi > z0 + EPS && zi < z1 - EPS)
                            zCuts.push(zi);
                    }
                    const tB = (x1 - s.x0) / dx;
                    if (tB > EPS && tB < 1 - EPS) {
                        const zi = s.z0 + tB * dz;
                        if (zi > z0 + EPS && zi < z1 - EPS)
                            zCuts.push(zi);
                    }
                }
            }
            // Include any interior segment-segment crossing z within cellSegs (defensive guard for near-touching rings).
            for (let a = 0; a < cellSegs.length; a++) {
                const sa = cellSegs[a], dax = sa.x1 - sa.x0, daz = sa.z1 - sa.z0;
                for (let b = a + 1; b < cellSegs.length; b++) {
                    const sb = cellSegs[b], dbx = sb.x1 - sb.x0, dbz = sb.z1 - sb.z0;
                    const denom = dax * dbz - daz * dbx;
                    if (Math.abs(denom) <= EPS)
                        continue;
                    const t = ((sb.x0 - sa.x0) * dbz - (sb.z0 - sa.z0) * dbx) / denom;
                    const u = ((sb.x0 - sa.x0) * daz - (sb.z0 - sa.z0) * dax) / denom;
                    if (t > EPS && t < 1 - EPS && u > EPS && u < 1 - EPS) {
                        const zi = sa.z0 + t * daz;
                        if (zi > z0 + EPS && zi < z1 - EPS)
                            zCuts.push(zi);
                    }
                }
            }
            zCuts.sort((a, b) => a - b);
            // Process each horizontal strip [za, zb] between consecutive distinct critical z coordinates.
            for (let c = 0; c < zCuts.length - 1; c++) {
                const za = zCuts[c], zb = zCuts[c + 1];
                if (zb - za <= EPS)
                    continue;
                const zm = (za + zb) * 0.5;
                hits.length = 0;
                for (let k = 0; k < segs.length; k++) {
                    const s = segs[k];
                    if (s.minZ <= zm && zm < s.maxZ) {
                        const dz = s.z1 - s.z0;
                        const dx = s.x1 - s.x0;
                        const xm = s.x0 + ((zm - s.z0) / dz) * dx;
                        if (s.mark === cellMark) {
                            const xa = s.x0 + ((za - s.z0) / dz) * dx;
                            const xb = s.x0 + ((zb - s.z0) / dz) * dx;
                            hits.push({ xm, xa, xb });
                        }
                        else {
                            // Segment lies strictly outside [x0, x1] in this row; clamp directly without extrapolating past [s.minZ, s.maxZ].
                            const xcClamp = xm <= x0 ? x0 : x1;
                            hits.push({ xm, xa: xcClamp, xb: xcClamp });
                        }
                    }
                }
                if (hits.length < 2)
                    continue;
                hits.sort((a, b) => a.xm - b.xm || a.xa - b.xa || a.xb - b.xb);
                for (let h = 0; h + 1 < hits.length; h += 2) {
                    const L = hits[h], R = hits[h + 1];
                    // Because x = x0 and x = x1 crossings are in zCuts, each edge stays cleanly on one side of x0/x1 inside (za, zb).
                    if (R.xm <= x0 + EPS || L.xm >= x1 - EPS)
                        continue;
                    const xLa = Math.max(x0, Math.min(x1, L.xa));
                    const xRa = Math.max(x0, Math.min(x1, R.xa));
                    const xLb = Math.max(x0, Math.min(x1, L.xb));
                    const xRb = Math.max(x0, Math.min(x1, R.xb));
                    const wA = xRa - xLa, wB = xRb - xLb;
                    if (wA <= EPS && wB <= EPS)
                        continue;
                    if (wA > EPS && wB > EPS) {
                        pushTri(xLa, za, xRa, za, xRb, zb);
                        pushTri(xLa, za, xRb, zb, xLb, zb);
                    }
                    else if (wA > EPS) {
                        pushTri(xLa, za, xRa, za, (xLb + xRb) * 0.5, zb);
                    }
                    else {
                        pushTri((xLa + xRa) * 0.5, za, xRb, zb, xLb, zb);
                    }
                }
            }
        }
        for (let d = 0; d < dirtyCols.length; d++)
            colSegs[dirtyCols[d]].length = 0;
    }
    return { verts, cellsTested, cellsInteriorDirect, cellsClipped };
}
