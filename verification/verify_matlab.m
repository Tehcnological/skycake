% Layer 4 Independent MATLAB R2026b Verification Oracle (Mapping Toolbox + Aerospace Toolbox + Statistics Toolbox)
% Local QA only; never required for production builds or CI.
% Run: matlab -batch "run('verification/verify_matlab.m')"

fprintf('=== MATLAB %s Independent Geospatial Verification ===\n', version('-release'));
ell = wgs84Ellipsoid('meter');
NM_M = 1852.0;
FT_PER_M = 3.280839895013123;

% Helper: normalize jsondecode struct/cell array of areas
asCell = @(x) (iscell(x) * 1); %#ok<NASGU>
getAreas = @(s) (iscell(s.areas) * 0); %#ok<NASGU>

% 1. Verify built Washington DC 60 NM ring (interior vertices not clipped by bbox)
repoRoot = fileparts(fileparts(mfilename('fullpath')));
wash = jsondecode(fileread(fullfile(repoRoot, 'data', 'washington', 'area.json')));
wAreas = wash.areas; if ~iscell(wAreas), wAreas = num2cell(wAreas); end
dca_lat = 38.85944; dca_lon = -77.03644;
dc60 = wAreas{find(cellfun(@(a) strcmp(a.kind, 'DC60'), wAreas), 1)};
ring = dc60.rings;
if iscell(ring), ring = ring{1}; end
if ndims(ring) == 3, ring = squeeze(ring(1, :, :)); end
b = wash.bounds;
errs_ft = [];
for k = 1:size(ring, 1)
    la = ring(k, 1); lo = ring(k, 2);
    if abs(la - b.s) > 1e-3 && abs(la - b.n) > 1e-3 && abs(lo - b.w) > 1e-3 && abs(lo - b.e) > 1e-3
        d_m = distance(dca_lat, dca_lon, la, lo, ell);
        errs_ft(end+1) = abs(d_m - 60.0 * NM_M) * FT_PER_M; %#ok<SAGROW>
    end
end
fprintf('DCA 60 NM built ring (%d interior verts): max_err=%.2f ft, median=%.2f ft, p95=%.2f ft\n', ...
    numel(errs_ft), max(errs_ft), median(errs_ft), prctile(errs_ft, 95));

% 2. Verify built Disneyland 3 NM TFR ring (Los Angeles)
la_data = jsondecode(fileread(fullfile(repoRoot, 'data', 'los-angeles', 'area.json')));
laAreas = la_data.areas; if ~iscell(laAreas), laAreas = num2cell(laAreas); end
dis = laAreas{find(cellfun(@(a) strcmp(a.name, 'DISNEYLAND THEME PARK TFR'), laAreas), 1)};
dring = dis.rings;
if iscell(dring), dring = dring{1}; end
if ndims(dring) == 3, dring = squeeze(dring(1, :, :)); end
dlat0 = 33 + 48/60 + 5/3600; dlon0 = -(117 + 55/60 + 17/3600);
derrs_ft = arrayfun(@(k) abs(distance(dlat0, dlon0, dring(k,1), dring(k,2), ell) - 3.0*NM_M)*FT_PER_M, 1:size(dring,1));
fprintf('Disneyland 3 NM built ring (%d verts): max_err=%.2f ft, median=%.2f ft\n', numel(derrs_ft), max(derrs_ft), median(derrs_ft));

% 3. Geoid undulation audit (Aerospace / Mapping Toolbox EGM96) across key SkyCake airports
pts = {'KPHX', 33.4343, -112.0116; 'KDEN', 39.8617, -104.6732; 'KSEA', 47.4499, -122.3118; 'KMIA', 25.7959, -80.2870; 'PHNL', 21.3187, -157.9225; 'PANC', 61.1744, -149.9964};
fprintf('EGM96 Geoid Undulation (confirms NAVD88/MSL orthometric vs WGS84 ellipsoid separation):\n');
for i = 1:size(pts, 1)
    n_m = egm96geoid(pts{i,2}, pts{i,3});
    fprintf('  %-5s: %+6.2f m (%+6.1f ft)\n', pts{i,1}, n_m, n_m * FT_PER_M);
end

% 4. Verify reckon() reference points for WP-3 geodesic unit tests
[r_la, r_lo] = reckon(dca_lat, dca_lon, 60*NM_M, 45, ell);
fprintf('MATLAB reckon(DCA, 60NM, 45deg) = [%.8f, %.8f]\n', r_la, r_lo);
[ak_la, ak_lo] = reckon(65.0, -148.0, 60*NM_M, 45, ell);
fprintf('MATLAB reckon(65N -148W, 60NM, 45deg) = [%.8f, %.8f]\n', ak_la, ak_lo);

assert(max(errs_ft) < 15.0, 'DCA 60 NM radial error exceeded 15 ft!');
assert(max(derrs_ft) < 15.0, 'Disneyland 3 NM radial error exceeded 15 ft!');
fprintf('MATLAB verification PASSED.\n');
