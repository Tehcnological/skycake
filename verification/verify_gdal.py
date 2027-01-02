"""
Layer 2 Independent Open-Source GIS Oracle (GDAL / OGR GEOS + PROJ).
Validates all 17 SkyCake regions (`data/*`) AND both national maps (`maps/usa`, `maps/alaska`),
including lossless SCD1 dem/maxDem and national terrain/terrain-max block decoding:
  - OGC IsValid() on every individual Polygon AND full MultiPolygon per area (catching overlapping sibling outer rings)
  - Zero flattened/nested exterior rings
  - Explicit vertical reference presence and zero missing maxDem products
  - Representative DEM vs separate conservative maxDem invariants & CIFP airport elevation RMSE
  - Built DCA 60 NM ring & Disneyland 3 NM TFR WGS84 ellipsoidal accuracy (< 15 ft)
"""
import gzip, json, math, struct, sys
from pathlib import Path
import numpy as np
from osgeo import ogr, osr, gdal

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
MAPS = ROOT / "maps"

WGS84_A = 6378137.0
WGS84_F = 1.0 / 298.257223563
WGS84_B = WGS84_A * (1.0 - WGS84_F)
NM_M = 1852.0
FT_PER_M = 3.280839895013123


def decode_scd1(path: Path) -> np.ndarray:
    raw = path.read_bytes()
    if len(raw) >= 8 and raw[:4] == b"SCD1":
        nx, ny = struct.unpack("<HH", raw[4:8])
        zz = np.frombuffer(gzip.decompress(raw[8:]), dtype="<u2").reshape(ny, nx)
        diff = ((zz >> 1).astype(np.int64)) ^ (-(zz & 1).astype(np.int64))
        out = np.cumsum(np.cumsum(diff, axis=1, dtype=np.int64), axis=0, dtype=np.int64)
        return (out & 0xFFFF).astype(np.uint16).view("<i2")
    return np.frombuffer(raw, dtype="<i2")


def bilinear_ft(grid: np.ndarray, b: dict, lat: float, lon: float) -> float:
    ny, nx = grid.shape
    fi = max(0.0, min(nx - 1.0, ((lon - b["w"]) / (b["e"] - b["w"])) * (nx - 1)))
    fj = max(0.0, min(ny - 1.0, ((b["n"] - lat) / (b["n"] - b["s"])) * (ny - 1)))
    i, j = min(int(fi), nx - 2), min(int(fj), ny - 2)
    a, c = fi - i, fj - j
    return (grid[j, i] * (1 - a) + grid[j, i + 1] * a) * (1 - c) + (grid[j + 1, i] * (1 - a) + grid[j + 1, i + 1] * a) * c


def vincenty_inverse_m(lat1, lon1, lat2, lon2):
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    L = math.radians(lon2 - lon1)
    U1, U2 = math.atan((1 - WGS84_F) * math.tan(phi1)), math.atan((1 - WGS84_F) * math.tan(phi2))
    sinU1, cosU1, sinU2, cosU2 = math.sin(U1), math.cos(U1), math.sin(U2), math.cos(U2)
    lam = L
    for _ in range(100):
        sinLam, cosLam = math.sin(lam), math.cos(lam)
        sinSigma = math.hypot(cosU2 * sinLam, cosU1 * sinU2 - sinU1 * cosU2 * cosLam)
        if sinSigma == 0:
            return 0.0
        cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLam
        sigma = math.atan2(sinSigma, cosSigma)
        sinAlpha = cosU1 * cosU2 * sinLam / sinSigma
        cos2Alpha = 1.0 - sinAlpha * sinAlpha
        cos2SigmaM = cosSigma - 2.0 * sinU1 * sinU2 / cos2Alpha if cos2Alpha != 0 else 0.0
        C = (WGS84_F / 16.0) * cos2Alpha * (4.0 + WGS84_F * (4.0 - 3.0 * cos2Alpha))
        lam_prev = lam
        lam = L + (1.0 - C) * WGS84_F * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1.0 + 2.0 * cos2SigmaM**2)))
        if abs(lam - lam_prev) < 1e-12:
            break
    u2 = cos2Alpha * (WGS84_A**2 - WGS84_B**2) / (WGS84_B**2)
    A = 1.0 + u2 / 16384.0 * (4096.0 + u2 * (-768.0 + u2 * (320.0 - 175.0 * u2)))
    B = u2 / 1024.0 * (256.0 + u2 * (-128.0 + u2 * (74.0 - 47.0 * u2)))
    dSigma = B * sinSigma * (cos2SigmaM + B / 4.0 * (cosSigma * (-1.0 + 2.0 * cos2SigmaM**2) - B / 6.0 * cos2SigmaM * (-3.0 + 4.0 * sinSigma**2) * (-3.0 + 4.0 * cos2SigmaM**2)))
    return WGS84_B * A * (sigma - dSigma)


def make_ogr_poly(outer, holes=None):
    poly = ogr.Geometry(ogr.wkbPolygon)
    for ring in [outer] + (holes or []):
        lr = ogr.Geometry(ogr.wkbLinearRing)
        for la, lo in ring:
            lr.AddPoint_2D(float(lo), float(la))
        if ring[0] != ring[-1]:
            lr.AddPoint_2D(float(ring[0][1]), float(ring[0][0]))
        poly.AddGeometry(lr)
    return poly


def main():
    totals = {
        "regions": 0, "national_maps": 0, "areas": 0, "outer_polys": 0, "hole_rings": 0,
        "invalid_polys": 0, "invalid_multipolys": 0, "nested_outer_errors": 0,
        "missing_altref": 0, "missing_maxdem": 0, "dem_max_violations": 0,
        "national_blocks_checked": 0,
        "dem_bytes": 0, "max_dem_bytes": 0,
    }
    invalid_list = []
    invalid_mp_list = []
    nested_list = []
    airport_res_ft = []
    dca_err_ft = None
    disney_err_ft = None

    targets = [("data", d) for d in sorted(DATA.iterdir()) if d.is_dir() and (d / "area.json").exists()]
    if MAPS.exists():
        targets += [("maps", d) for d in sorted(MAPS.iterdir()) if d.is_dir() and (d / "area.json").exists()]

    for scope, rdir in targets:
        if scope == "data":
            totals["regions"] += 1
        else:
            totals["national_maps"] += 1
        label = f"{scope}/{rdir.name}"
        ad = json.loads((rdir / "area.json").read_text(encoding="utf-8"))
        dem_path = rdir / ad["dem"]["url"]
        if scope == "data":
            totals["dem_bytes"] += dem_path.stat().st_size
        dem = decode_scd1(dem_path).reshape(ad["dem"]["ny"], ad["dem"]["nx"])
        if not ad.get("maxDem"):
            totals["missing_maxdem"] += 1
        else:
            mp_path = rdir / ad["maxDem"]["url"]
            if not mp_path.exists():
                totals["missing_maxdem"] += 1
            else:
                if scope == "data":
                    totals["max_dem_bytes"] += mp_path.stat().st_size
                mdem = decode_scd1(mp_path).reshape(ad["maxDem"]["ny"], ad["maxDem"]["nx"])
                if int(np.sum(mdem < dem)) > 0:
                    totals["dem_max_violations"] += 1

        if scope == "maps":
            tdir, tmaxdir = rdir / "terrain", rdir / "terrain-max"
            if not tdir.exists() or not tmaxdir.exists():
                totals["missing_maxdem"] += 1
            else:
                for bpath in sorted(tdir.glob("*.bin")):
                    mpath = tmaxdir / bpath.name
                    if not mpath.exists():
                        totals["missing_maxdem"] += 1
                        continue
                    rep_b = decode_scd1(bpath)
                    max_b = decode_scd1(mpath)
                    totals["national_blocks_checked"] += 1
                    if rep_b.shape != max_b.shape or int(np.sum(max_b < rep_b)) > 0:
                        totals["dem_max_violations"] += 1

        # Regional DEM vs CIFP airport elevation residuals
        if scope == "data":
            for apt in ad.get("airports", []):
                est = bilinear_ft(dem, ad["bounds"], apt["lat"], apt["lon"])
                airport_res_ft.append(est - apt["elev"])

        for a in ad["areas"]:
            totals["areas"] += 1
            if not a.get("floorRef") or not a.get("ceilRef"):
                totals["missing_altref"] += 1
            holes_by_ring = a.get("holes") or []
            polys = []
            mp = ogr.Geometry(ogr.wkbMultiPolygon)
            for idx, r in enumerate(a["rings"]):
                hs = holes_by_ring[idx] if idx < len(holes_by_ring) else []
                totals["outer_polys"] += 1
                totals["hole_rings"] += len(hs)
                p = make_ogr_poly(r, hs)
                if not p.IsValid():
                    totals["invalid_polys"] += 1
                    invalid_list.append(f"{label}/{a['id']}[{idx}]")
                polys.append(p)
                mp.AddGeometry(p)
            if len(polys) > 1 and not mp.IsValid():
                totals["invalid_multipolys"] += 1
                invalid_mp_list.append(f"{label}/{a['id']}")
            for i in range(len(polys)):
                for j in range(len(polys)):
                    if i != j and polys[j].GetArea() < polys[i].GetArea() and polys[i].Contains(polys[j]):
                        totals["nested_outer_errors"] += 1
                        nested_list.append(f"{label}/{a['id']}[{j} in {i}]")

            if scope == "data" and a["kind"] == "DC60":
                b = ad["bounds"]
                errs = []
                for la, lo in a["rings"][0]:
                    if abs(la - b["s"]) > 1e-3 and abs(la - b["n"]) > 1e-3 and abs(lo - b["w"]) > 1e-3 and abs(lo - b["e"]) > 1e-3:
                        errs.append(abs(vincenty_inverse_m(38.85944, -77.03644, la, lo) - 60.0 * NM_M) * FT_PER_M)
                if errs:
                    dca_err_ft = round(max(errs), 2)
            if scope == "data" and a["name"] == "DISNEYLAND THEME PARK TFR":
                errs = [abs(vincenty_inverse_m(33 + 48/60 + 5/3600, -(117 + 55/60 + 17/3600), la, lo) - 3.0 * NM_M) * FT_PER_M for la, lo in a["rings"][0]]
                if errs:
                    disney_err_ft = round(max(errs), 2)

    res_arr = np.array(airport_res_ft, dtype=float)
    report = {
        "oracle": f"GDAL {gdal.VersionInfo('RELEASE_NAME')} / PROJ {osr.GetPROJVersionMajor()}.{osr.GetPROJVersionMinor()}.{osr.GetPROJVersionMicro()}",
        "totals": totals,
        "dem_total_mb": round(totals["dem_bytes"] / 1e6, 2),
        "max_dem_total_mb": round(totals["max_dem_bytes"] / 1e6, 2),
        "dem_vs_cifp_airports": {
            "count": int(len(res_arr)),
            "rmse_ft": round(float(np.sqrt(np.mean(res_arr ** 2))), 2) if len(res_arr) else None,
            "median_abs_ft": round(float(np.median(np.abs(res_arr))), 2) if len(res_arr) else None,
            "p95_abs_ft": round(float(np.percentile(np.abs(res_arr), 95)), 2) if len(res_arr) else None,
        },
        "dca_60nm_max_radial_err_ft": dca_err_ft,
        "disneyland_3nm_max_radial_err_ft": disney_err_ft,
        "invalid_polys": invalid_list,
        "invalid_multipolys": invalid_mp_list,
        "nested_outer_errors": nested_list,
    }
    print(json.dumps(report, indent=2))
    failed = (
        totals["invalid_polys"]
        or totals["invalid_multipolys"]
        or totals["nested_outer_errors"]
        or totals["missing_altref"]
        or totals["missing_maxdem"]
        or totals["dem_max_violations"]
        or dca_err_ft is None or dca_err_ft >= 15.0
        or disney_err_ft is None or disney_err_ft >= 15.0
    )
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
