// Compact binary encoder/decoder for FAA Digital Obstacle File (DOF) structures >= 500 ft AGL.
// Pure: no DOM or runtime dependencies.
// Note: Visualization layer only (500 ft AGL display threshold does NOT establish obstacle clearance
// or comprehensive terrain safety; SkyCake is not for navigation).
const MAGIC = [0x53, 0x43, 0x4f, 0x31]; // "SCO1"
const HEADER_BYTES = 12;
const RECORD_BYTES = 12;
/** Encode obstacle records to compact little-endian SCO1 binary (12-byte header + 12 bytes/record). */
export function encodeObstacles(items, minAgl = 500) {
    const buf = new ArrayBuffer(HEADER_BYTES + items.length * RECORD_BYTES);
    const u8 = new Uint8Array(buf);
    u8.set(MAGIC, 0);
    const dv = new DataView(buf);
    dv.setUint32(4, items.length, true);
    dv.setUint16(8, Math.max(0, Math.min(65535, Math.round(minAgl))), true);
    dv.setUint16(10, 0, true);
    for (let i = 0; i < items.length; i++) {
        const o = HEADER_BYTES + i * RECORD_BYTES;
        const it = items[i];
        dv.setFloat32(o, it.lat, true);
        dv.setFloat32(o + 4, it.lon, true);
        dv.setUint16(o + 8, Math.max(0, Math.min(65535, Math.round(it.agl))), true);
        dv.setUint16(o + 10, Math.max(0, Math.min(65535, Math.round(it.amsl))), true);
    }
    return u8;
}
/** Decode an SCO1 binary buffer back into obstacle records. */
export function decodeObstacles(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < HEADER_BYTES)
        throw new Error("obstacles: truncated SCO1 header");
    if (bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1] || bytes[2] !== MAGIC[2] || bytes[3] !== MAGIC[3]) {
        throw new Error("obstacles: invalid SCO1 magic");
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = dv.getUint32(4, true);
    const minAgl = dv.getUint16(8, true);
    const expected = HEADER_BYTES + count * RECORD_BYTES;
    if (bytes.byteLength < expected)
        throw new Error(`obstacles: expected ${expected} bytes, got ${bytes.byteLength}`);
    const items = new Array(count);
    for (let i = 0; i < count; i++) {
        const o = HEADER_BYTES + i * RECORD_BYTES;
        items[i] = {
            lat: dv.getFloat32(o, true),
            lon: dv.getFloat32(o + 4, true),
            agl: dv.getUint16(o + 8, true),
            amsl: dv.getUint16(o + 10, true),
        };
    }
    return { minAgl, items };
}
const MAST_RADIUS = 0.09;
const TIP_RADIUS = 0.11;
/** Analytical bounding sphere covering all obstacle masts and pinnacle beacons in map units. */
export function obstacleBoundingSphere(spots, pad = 2) {
    if (!spots.length)
        return { cx: 0, cy: 0, cz: 0, radius: 0 };
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        if (s.x < minX)
            minX = s.x;
        if (s.x > maxX)
            maxX = s.x;
        if (s.baseY < minY)
            minY = s.baseY;
        if (s.topY > maxY)
            maxY = s.topY;
        if (s.z < minZ)
            minZ = s.z;
        if (s.z > maxZ)
            maxZ = s.z;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const radius = Math.hypot(maxX - cx, maxY - cy, maxZ - cz) + pad;
    return { cx, cy, cz, radius };
}
/** Builds a 2D uniform spatial grid over map-space obstacles for sub-millisecond hover picking. */
export function createObstacleIndex(spots, cellSize) {
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        if (s.x < minX)
            minX = s.x;
        if (s.x > maxX)
            maxX = s.x;
        if (s.baseY < minY)
            minY = s.baseY;
        if (s.topY > maxY)
            maxY = s.topY;
        if (s.z < minZ)
            minZ = s.z;
        if (s.z > maxZ)
            maxZ = s.z;
    }
    if (!spots.length) {
        return { pickRay: () => null, expandY: () => { } };
    }
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const cell = cellSize ?? Math.max(2, Math.min(16, Math.max(spanX, spanZ) / 64));
    const nx = Math.max(1, Math.ceil(spanX / cell) + 1);
    const nz = Math.max(1, Math.ceil(spanZ / cell) + 1);
    const buckets = new Map();
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        const ix = clamp(Math.floor((s.x - minX) / cell), 0, nx - 1);
        const iz = clamp(Math.floor((s.z - minZ) / cell), 0, nz - 1);
        const k = iz * nx + ix;
        let b = buckets.get(k);
        if (!b)
            buckets.set(k, (b = []));
        b.push(i);
    }
    const visited = new Uint32Array(nx * nz);
    let stamp = 0;
    return {
        expandY(y) {
            if (y < minY)
                minY = y;
            if (y > maxY)
                maxY = y;
        },
        pickRay(origin, dir, scaleY, wide) {
            const [ox, oy, oz] = origin;
            const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
            const dx = dir[0] / dLen, dy = dir[1] / dLen, dz = dir[2] / dLen;
            const rMast = MAST_RADIUS * wide;
            const rTip = TIP_RADIUS * wide;
            const tipHalfH = TIP_RADIUS * 0.25 * scaleY;
            const yLo = minY * scaleY - rTip;
            const yHi = maxY * scaleY + tipHalfH + rTip;
            let tMin = 0;
            let tMax = Infinity;
            if (Math.abs(dy) > 1e-6) {
                const ta = (yLo - oy) / dy;
                const tb = (yHi - oy) / dy;
                tMin = Math.max(tMin, Math.min(ta, tb));
                tMax = Math.min(tMax, Math.max(ta, tb));
                if (tMax < tMin)
                    return null;
            }
            else if (oy < yLo || oy > yHi) {
                return null;
            }
            // Intersect ray with expanded XZ bounds.
            const bx0 = minX - rTip, bx1 = maxX + rTip;
            const bz0 = minZ - rTip, bz1 = maxZ + rTip;
            if (Math.abs(dx) > 1e-8) {
                const tx0 = (bx0 - ox) / dx, tx1 = (bx1 - ox) / dx;
                tMin = Math.max(tMin, Math.min(tx0, tx1));
                tMax = Math.min(tMax, Math.max(tx0, tx1));
            }
            else if (ox < bx0 || ox > bx1)
                return null;
            if (Math.abs(dz) > 1e-8) {
                const tz0 = (bz0 - oz) / dz, tz1 = (bz1 - oz) / dz;
                tMin = Math.max(tMin, Math.min(tz0, tz1));
                tMax = Math.min(tMax, Math.max(tz0, tz1));
            }
            else if (oz < bz0 || oz > bz1)
                return null;
            if (tMax < tMin || !Number.isFinite(tMax))
                return null;
            stamp = (stamp + 1) >>> 0;
            if (stamp === 0) {
                visited.fill(0);
                stamp = 1;
            }
            const xStart = ox + dx * tMin, zStart = oz + dz * tMin;
            const xEnd = ox + dx * tMax, zEnd = oz + dz * tMax;
            const segDx = xEnd - xStart, segDz = zEnd - zStart;
            const denomXZ = dx * dx + dz * dz;
            const padCells = Math.max(1, Math.ceil(rTip / cell));
            let bestT = Infinity;
            let bestObs = null;
            const testCell = (ix, iz) => {
                if (ix < 0 || ix >= nx || iz < 0 || iz >= nz)
                    return;
                const k = iz * nx + ix;
                if (visited[k] === stamp)
                    return;
                visited[k] = stamp;
                const bucket = buckets.get(k);
                if (!bucket)
                    return;
                for (let bi = 0; bi < bucket.length; bi++) {
                    const s = spots[bucket[bi]];
                    const yBot = s.baseY * scaleY;
                    const yTop = s.topY * scaleY;
                    const h = Math.max(1e-6, yTop - yBot);
                    // Closest point on ray to vertical axis (s.x, *, s.z).
                    let tAxis;
                    if (denomXZ > 1e-10) {
                        tAxis = ((s.x - ox) * dx + (s.z - oz) * dz) / denomXZ;
                    }
                    else {
                        tAxis = Math.abs(dy) > 1e-8 ? (yTop - oy) / dy : 0;
                    }
                    // Fast lateral rejection against the widest cross-section (tip beacon).
                    const rxA = ox + tAxis * dx - s.x;
                    const rzA = oz + tAxis * dz - s.z;
                    if (rxA * rxA + rzA * rzA > rTip * rTip)
                        continue;
                    // Clamp t along ray to the mast vertical span [yBot, yTop].
                    let tc = tAxis;
                    if (Math.abs(dy) > 1e-8) {
                        const ty0 = (yBot - oy) / dy;
                        const ty1 = (yTop - oy) / dy;
                        const loT = Math.min(ty0, ty1);
                        const hiT = Math.max(ty0, ty1);
                        if (tc < loT)
                            tc = loT;
                        else if (tc > hiT)
                            tc = hiT;
                    }
                    if (tc > 0 && tc < bestT) {
                        const cy = oy + tc * dy;
                        if (cy >= yBot - 1e-5 && cy <= yTop + 1e-5) {
                            const cx = ox + tc * dx - s.x;
                            const cz = oz + tc * dz - s.z;
                            const u = Math.max(0, Math.min(1, (cy - yBot) / h));
                            const coneR = rMast * (1 - u);
                            if (cx * cx + cz * cz <= coneR * coneR + 1e-8) {
                                bestT = tc;
                                bestObs = s.obstacle;
                            }
                        }
                    }
                    // Also test pinnacle beacon at (s.x, yTop, s.z).
                    const tTip = (s.x - ox) * dx + (yTop - oy) * dy + (s.z - oz) * dz;
                    if (tTip > 0 && tTip < bestT) {
                        const tx = ox + tTip * dx - s.x;
                        const ty = oy + tTip * dy - yTop;
                        const tz = oz + tTip * dz - s.z;
                        const vTol = Math.max(tipHalfH, rTip * 0.6);
                        if (tx * tx + tz * tz <= rTip * rTip && Math.abs(ty) <= vTol) {
                            bestT = tTip;
                            bestObs = s.obstacle;
                        }
                    }
                }
            };
            const visitAround = (cx, cz) => {
                for (let dzc = -padCells; dzc <= padCells; dzc++) {
                    for (let dxc = -padCells; dxc <= padCells; dxc++) {
                        testCell(cx + dxc, cz + dzc);
                    }
                }
            };
            // Amanatides-Woo 2D DDA traversal from (xStart, zStart) to (xEnd, zEnd).
            let ix = clamp(Math.floor((xStart - minX) / cell), 0, nx - 1);
            let iz = clamp(Math.floor((zStart - minZ) / cell), 0, nz - 1);
            const ixEnd = clamp(Math.floor((xEnd - minX) / cell), 0, nx - 1);
            const izEnd = clamp(Math.floor((zEnd - minZ) / cell), 0, nz - 1);
            const stepX = segDx > 0 ? 1 : segDx < 0 ? -1 : 0;
            const stepZ = segDz > 0 ? 1 : segDz < 0 ? -1 : 0;
            let tMaxX = stepX !== 0 ? ((minX + (ix + (stepX > 0 ? 1 : 0)) * cell) - xStart) / segDx : Infinity;
            let tMaxZ = stepZ !== 0 ? ((minZ + (iz + (stepZ > 0 ? 1 : 0)) * cell) - zStart) / segDz : Infinity;
            const tDeltaX = stepX !== 0 ? Math.abs(cell / segDx) : Infinity;
            const tDeltaZ = stepZ !== 0 ? Math.abs(cell / segDz) : Infinity;
            const maxSteps = nx + nz + 4;
            for (let s = 0; s < maxSteps; s++) {
                visitAround(ix, iz);
                if (ix === ixEnd && iz === izEnd)
                    break;
                if (tMaxX < tMaxZ) {
                    tMaxX += tDeltaX;
                    ix += stepX;
                }
                else {
                    tMaxZ += tDeltaZ;
                    iz += stepZ;
                }
                if (ix < 0 || ix >= nx || iz < 0 || iz >= nz)
                    break;
            }
            return bestObs;
        },
    };
}
