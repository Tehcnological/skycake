# SkyCake Independent Geospatial Verification Suite

Multi-oracle geospatial verification for SkyCake (`data/*/area.json`, `data/*/dem.bin`, `data/*/max.bin`, and `maps/*/terrain/`).

Production builds (`npm run data`, `npm run build`, `npm run app`) and GitHub Actions CI (`ci.yml`, `data.yml`) are **100% open source** and require neither ArcGIS Pro nor MATLAB. The optional ArcPy and MATLAB scripts serve strictly as independent offline reference oracles.

## Verification Layers

| Layer | Script | Tooling | Runs in CI? | Checks |
|---|---|---|---|---|
| **1. Pure TS CI Gate** | `verification/verify_ci.ts` | Node 22 + `tsx` (zero external GIS deps) | **Yes** | All 17 regions: zero self-intersecting rings, hole containment, explicit `SFC`/`AGL`/`MSL`/`UNLTD` vertical semantics, zero ghost Class G gaps, `EFLOOR` class resolution, separate representative `dem.bin` vs conservative `max.bin` invariants, WGS84 geodesic accuracy, and Cloudflare `< 24 MiB` size bounds |
| **2. Open-Source GIS Oracle** | `verification/verify_gdal.py` | GDAL / OGR (GEOS) + PROJ | Optional (Ubuntu `python3-gdal`) | Independent OGC `IsValid()` on every outer and hole ring across all 17 regions, nested-hole detection, SCD1 DEM/maxDem decode verification, DEM vs CIFP airport RMSE, and WGS84 ellipsoidal Vincenty checks |
| **3. Esri ArcGIS Pro Oracle** | `verification/verify_arcpy.py` | ArcGIS Pro 3.8 + ArcPy (`ArcInfo`, `DataReviewer`, `3D`, `Airports`, `Aeronautical`) | No (local QA only) | Independent `arcpy.management.CheckGeometry` (`OGC` and `ESRI`) via `FromWKT` (no implicit XY auto-repair), `PairwiseBuffer("GEODESIC")` area and vertex radial checks on DCA 60 NM / Disneyland TFR, and extension availability audit |
| **4. MATLAB R2026b Oracle** | `verification/verify_matlab.m` | MATLAB R2026b Mapping Toolbox + Aerospace Toolbox + Statistics Toolbox | No (local QA only) | Independent `wgs84Ellipsoid`, `distance`, `reckon`, and `egm96geoid` cross-checks on SkyCake's built DCA 60 NM ring, Disneyland TFR, airways, and DEM-vs-CIFP residual statistics (RMSE, IQR, P95) |

## Running

```powershell
# Layer 1: CI-safe TypeScript gate (all 17 regions)
npx tsx verification/verify_ci.ts

# Layer 2: Independent GDAL/OGR/GEOS + PROJ oracle (all 17 regions)
& "C:\Program Files\ArcGIS\Pro\bin\Python\envs\arcgispro-py3\python.exe" verification/verify_gdal.py

# Layer 3: Independent ArcGIS Pro ArcPy oracle (requires active ArcGIS Pro license)
& "C:\Program Files\ArcGIS\Pro\bin\Python\envs\arcgispro-py3\python.exe" verification/verify_arcpy.py

# Layer 4: Independent MATLAB R2026b Mapping/Aerospace Toolbox oracle
& "C:\Program Files\MATLAB\R2026b\bin\matlab.exe" -batch "run('verification/verify_matlab.m')"
```

## Constraints & Provenance

- No credentials, Esri portal tokens, Esri Living Atlas data, or bulky caches are stored here.
- Authoritative FAA definitions (14 CFR Part 71 / Part 91, FAA ADDS, FAA CIFP, FAA d-TPP, FAA DOF) and USGS elevation datasets (3DEP 1 arc-second, GMTED2010) adjudicate all discrepancies.
- Representative terrain (`dem.bin`) and conservative cell-maximum elevation (`max.bin`) are strictly separated. Coarse terrain products are never represented as sufficient for operational obstacle clearance. SkyCake is **not for navigation**.
