"""
Layer 3 Independent Esri ArcGIS Pro / ArcPy Oracle (local QA only; never required for production builds or CI).
Uses arcpy.FromWKT (preserving exact vertices without implicit XY auto-repair) + CheckGeometry(OGC and ESRI)
across all 17 SkyCake regions (`data/*`) and both national maps (`maps/usa`, `maps/alaska`),
plus PairwiseBuffer(GEODESIC) cross-check for DCA 60 NM and Disneyland 3 NM.
Fails on ANY OGC or ESRI geometry issue or geodesic radial error >= 15 ft.
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
MAPS = ROOT / "maps"


def ring_wkt(ring):
    pts = list(ring)
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    return "(" + ", ".join(f"{lo} {la}" for la, lo in pts) + ")"


def main():
    try:
        import arcpy
    except RuntimeError as e:
        print(json.dumps({"status": "license_not_initialized", "error": str(e)}, indent=2))
        sys.exit(2)

    exts = ["3D", "Airports", "Aeronautical", "DataInteroperability", "DataReviewer", "Spatial", "ImageAnalyst", "GeoStats", "Network"]
    sr4326 = arcpy.SpatialReference(4326)
    ogc_issues = {}
    esri_issues = {}
    total_polys = 0
    total_holes = 0

    targets = [("data", d) for d in sorted(DATA.iterdir()) if d.is_dir() and (d / "area.json").exists()]
    if MAPS.exists():
        targets += [("maps", d) for d in sorted(MAPS.iterdir()) if d.is_dir() and (d / "area.json").exists()]

    for scope, rdir in targets:
        rname = f"{scope}_{rdir.name}"
        ad = json.loads((rdir / "area.json").read_text(encoding="utf-8"))
        fc_name = f"sc_{rname.replace('-', '_')}"
        fc = f"memory/{fc_name}"
        if arcpy.Exists(fc):
            arcpy.management.Delete(fc)
        arcpy.management.CreateFeatureclass("memory", fc_name, "POLYGON", spatial_reference=sr4326)
        arcpy.management.AddField(fc, "AREA_ID", "TEXT", field_length=120)
        with arcpy.da.InsertCursor(fc, ["SHAPE@", "AREA_ID"]) as cur:
            for a in ad["areas"]:
                holes_by_ring = a.get("holes") or []
                for idx, r in enumerate(a["rings"]):
                    hs = holes_by_ring[idx] if idx < len(holes_by_ring) else []
                    total_polys += 1
                    total_holes += len(hs)
                    wkt = "POLYGON(" + ", ".join([ring_wkt(r)] + [ring_wkt(h) for h in hs]) + ")"
                    cur.insertRow([arcpy.FromWKT(wkt, sr4326), a["id"]])
        for mode, store in [("OGC", ogc_issues), ("ESRI", esri_issues)]:
            chk = f"memory/chk_{mode}_{fc_name}"
            if arcpy.Exists(chk):
                arcpy.management.Delete(chk)
            arcpy.management.CheckGeometry(fc, chk, mode)
            rows = [{"fid": fid, "problem": prob} for fid, prob in arcpy.da.SearchCursor(chk, ["FEATURE_ID", "PROBLEM"])]
            if rows:
                store[f"{scope}/{rdir.name}"] = rows
            arcpy.management.Delete(chk)
        arcpy.management.Delete(fc)

    # Independent ArcPy Geodesic distance verification on built DCA 60 NM ring (interior vertices)
    wash = json.loads((DATA / "washington" / "area.json").read_text(encoding="utf-8"))
    dc60 = next(a for a in wash["areas"] if a["kind"] == "DC60")
    b = wash["bounds"]
    dca_pt = arcpy.PointGeometry(arcpy.Point(-77.03644, 38.85944), sr4326)
    dca_errs_ft = []
    for la, lo in dc60["rings"][0]:
        if abs(la - b["s"]) > 1e-3 and abs(la - b["n"]) > 1e-3 and abs(lo - b["w"]) > 1e-3 and abs(lo - b["e"]) > 1e-3:
            vpt = arcpy.PointGeometry(arcpy.Point(lo, la), sr4326)
            _, dist_m = dca_pt.angleAndDistanceTo(vpt, "GEODESIC")
            dca_errs_ft.append(abs(dist_m - 60.0 * 1852.0) * 3.280839895)

    # Independent ArcPy Geodesic distance verification on built Disneyland 3 NM TFR ring
    la_ad = json.loads((DATA / "los-angeles" / "area.json").read_text(encoding="utf-8"))
    dis = next(a for a in la_ad["areas"] if a["name"] == "DISNEYLAND THEME PARK TFR")
    dis_pt = arcpy.PointGeometry(arcpy.Point(-(117 + 55 / 60 + 17 / 3600), 33 + 48 / 60 + 5 / 3600), sr4326)
    dis_errs_ft = []
    for la, lo in dis["rings"][0]:
        vpt = arcpy.PointGeometry(arcpy.Point(lo, la), sr4326)
        _, dist_m = dis_pt.angleAndDistanceTo(vpt, "GEODESIC")
        dis_errs_ft.append(abs(dist_m - 3.0 * 1852.0) * 3.280839895)

    # Geodesic buffer area check
    pt_fc, buf_fc = "memory/dca_pt", "memory/dca_buf"
    for x in (pt_fc, buf_fc):
        if arcpy.Exists(x):
            arcpy.management.Delete(x)
    arcpy.management.CreateFeatureclass("memory", "dca_pt", "POINT", spatial_reference=sr4326)
    with arcpy.da.InsertCursor(pt_fc, ["SHAPE@"]) as cur:
        cur.insertRow([dca_pt])
    arcpy.analysis.PairwiseBuffer(pt_fc, buf_fc, "60 NauticalMiles", method="GEODESIC")
    geod_area_nm2 = next(arcpy.da.SearchCursor(buf_fc, ["SHAPE@"]))[0].getArea("GEODESIC", "SQUAREMETERS") / (1852.0 ** 2)
    arcpy.management.Delete(pt_fc)
    arcpy.management.Delete(buf_fc)

    dca_max = round(max(dca_errs_ft), 2) if dca_errs_ft else None
    dis_max = round(max(dis_errs_ft), 2) if dis_errs_ft else None

    report = {
        "oracle": f"ArcGIS Pro {arcpy.GetInstallInfo().get('Version')} ({arcpy.ProductInfo()})",
        "extensions": {e: arcpy.CheckExtension(e) for e in exts},
        "total_polygons_checked": total_polys,
        "total_holes_checked": total_holes,
        "ogc_issue_regions": len(ogc_issues),
        "esri_issue_regions": len(esri_issues),
        "ogc_issues": ogc_issues,
        "esri_issues": esri_issues,
        "dca_60nm_built_max_err_ft": dca_max,
        "disneyland_3nm_built_max_err_ft": dis_max,
        "dca_60nm_geodesic_buffer_nm2": round(geod_area_nm2, 2),
    }
    print(json.dumps(report, indent=2))
    if ogc_issues or esri_issues or dca_max is None or dca_max >= 15.0 or dis_max is None or dis_max >= 15.0:
        sys.exit(1)


if __name__ == "__main__":
    main()
