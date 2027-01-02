% Layer 4 Independent MATLAB R2026b Verification Oracle (Mapping Toolbox + Aerospace Toolbox + Statistics Toolbox)
% Local QA only; never required for production builds or CI.
% Run: matlab -batch "run('verification/verify_matlab.m')"

fprintf('=== MATLAB %s Independent Geospatial Verification ===\n', version('-release'));
ell = wgs84Ellipsoid('meter');
NM_M = 1852.0;
FT_PER_M = 3.280839895013123;
repoRoot = fileparts(fileparts(mfilename('fullpath')));

% 1. Verify built Washington DC 60 NM ring (interior vertices not clipped by bbox)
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

% 3. Cross-check Victor/Jet airway leg geodesic spans across Phoenix and Denver
legCount = 0; legMaxNm = 0;
for rname = {'phoenix', 'denver'}
    rd = jsondecode(fileread(fullfile(repoRoot, 'data', rname{1}, 'area.json')));
    aws = rd.airways; if ~iscell(aws), aws = num2cell(aws); end
    for i = 1:numel(aws)
        legs = aws{i}.legs; if ~iscell(legs), legs = num2cell(legs); end
        for j = 1:numel(legs)
            pts = legs{j}.pts;
            if size(pts, 1) >= 2
                d_nm = distance(pts(1,1), pts(1,2), pts(end,1), pts(end,2), ell) / NM_M;
                legCount = legCount + 1;
                if d_nm > legMaxNm, legMaxNm = d_nm; end
            end
        end
    end
end
fprintf('Airway legs verified (Phoenix+Denver): %d legs, max WGS84 geodesic span=%.2f NM\n', legCount, legMaxNm);

% 4. DEM vs airport elevation residuals across all 17 regions (decoding lossless SCD1 in MATLAB)
dataDir = fullfile(repoRoot, 'data');
dirs = dir(dataDir);
allRes = [];
surfaceRes = [];
otherRes = [];
for k = 1:numel(dirs)
    if ~dirs(k).isdir || startsWith(dirs(k).name, '.'), continue; end
    jpath = fullfile(dataDir, dirs(k).name, 'area.json');
    if ~isfile(jpath), continue; end
    ad = jsondecode(fileread(jpath));
    demBytes = fileread_bytes(fullfile(dataDir, dirs(k).name, ad.dem.url));
    grid = decode_scd1_matlab(demBytes);
    apts = ad.airports; if ~iscell(apts), apts = num2cell(apts); end
    b = ad.bounds; [ny, nx] = size(grid);
    for m = 1:numel(apts)
        ap = apts{m};
        fi = max(0, min(nx - 1, ((ap.lon - b.w) / (b.e - b.w)) * (nx - 1)));
        fj = max(0, min(ny - 1, ((b.n - ap.lat) / (b.n - b.s)) * (ny - 1)));
        ii = min(floor(fi), nx - 2) + 1; jj = min(floor(fj), ny - 2) + 1;
        aa = fi - (ii - 1); cc = fj - (jj - 1);
        est = (double(grid(jj, ii))*(1-aa) + double(grid(jj, ii+1))*aa)*(1-cc) + ...
              (double(grid(jj+1, ii))*(1-aa) + double(grid(jj+1, ii+1))*aa)*cc;
        res = est - ap.elev;
        allRes(end+1) = res; %#ok<SAGROW>
        isSurfacePublic = (~isfield(ap, 'facility') || isempty(ap.facility) || strcmp(ap.facility, 'airport')) && ...
                          (~isfield(ap, 'use') || isempty(ap.use) || strcmp(ap.use, 'public'));
        if isSurfacePublic
            surfaceRes(end+1) = res; %#ok<SAGROW>
        else
            otherRes(end+1) = res; %#ok<SAGROW>
        end
    end
end
fprintf('DEM vs surface public/CIFP airports (%d total): RMSE=%.2f ft, median_abs=%.2f ft, IQR=%.2f ft, P95=%.2f ft\n', ...
    numel(surfaceRes), sqrt(mean(surfaceRes.^2)), median(abs(surfaceRes)), iqr(surfaceRes), prctile(abs(surfaceRes), 95));
if ~isempty(otherRes)
    fprintf('DEM vs heliports/private/other NASR facilities (%d total, incl. rooftop pads): RMSE=%.2f ft, median_abs=%.2f ft, IQR=%.2f ft, P95=%.2f ft\n', ...
        numel(otherRes), sqrt(mean(otherRes.^2)), median(abs(otherRes)), iqr(otherRes), prctile(abs(otherRes), 95));
end
fprintf('DEM vs all landing facilities (%d total): RMSE=%.2f ft, median_abs=%.2f ft, IQR=%.2f ft, P95=%.2f ft\n', ...
    numel(allRes), sqrt(mean(allRes.^2)), median(abs(allRes)), iqr(allRes), prctile(abs(allRes), 95));

% 5. Geoid undulation audit (Aerospace / Mapping Toolbox EGM96) across key SkyCake airports
pts = {'KPHX', 33.4343, -112.0116; 'KDEN', 39.8617, -104.6732; 'KSEA', 47.4499, -122.3118; 'KMIA', 25.7959, -80.2870; 'PHNL', 21.3187, -157.9225; 'PANC', 61.1744, -149.9964};
fprintf('EGM96 Geoid Undulation (NAVD88/MSL orthometric vs WGS84 ellipsoid separation):\n');
for i = 1:size(pts, 1)
    n_m = egm96geoid(pts{i,2}, pts{i,3});
    fprintf('  %-5s: %+6.2f m (%+6.1f ft)\n', pts{i,1}, n_m, n_m * FT_PER_M);
end

% 6. Verify national maps (maps/usa, maps/alaska) far.bin vs max-far.bin max >= dem and metadata
mapsDir = fullfile(repoRoot, 'maps');
for mname = {'usa', 'alaska'}
    mjpath = fullfile(mapsDir, mname{1}, 'area.json');
    if ~isfile(mjpath), continue; end
    md = jsondecode(fileread(mjpath));
    assert(isfield(md, 'maxDem'), sprintf('maps/%s missing maxDem metadata', mname{1}));
    farGrid = decode_scd1_matlab(fileread_bytes(fullfile(mapsDir, mname{1}, md.dem.url)));
    maxFarGrid = decode_scd1_matlab(fileread_bytes(fullfile(mapsDir, mname{1}, md.maxDem.url)));
    assert(isequal(size(farGrid), size(maxFarGrid)), sprintf('maps/%s far/max-far size mismatch', mname{1}));
    viol = sum(maxFarGrid(:) < farGrid(:));
    assert(viol == 0, sprintf('maps/%s has %d max-far < far violations', mname{1}, viol));
    fprintf('National map maps/%s: %dx%d far/max-far verified (0 max<dem violations, %d areas)\n', ...
        mname{1}, size(farGrid, 2), size(farGrid, 1), numel(md.areas));
end

% 7. Verify reckon() reference points for WGS84 & antimeridian geodesic unit tests
[r_la, r_lo] = reckon(dca_lat, dca_lon, 60*NM_M, 45, ell);
fprintf('MATLAB reckon(DCA, 60NM, 45deg) = [%.8f, %.8f]\n', r_la, r_lo);
[ak_la, ak_lo] = reckon(65.0, -148.0, 60*NM_M, 45, ell);
fprintf('MATLAB reckon(65N -148W, 60NM, 45deg) = [%.8f, %.8f]\n', ak_la, ak_lo);
[sh_la, sh_lo] = reckon(52.71222, 174.11361, 5*NM_M, 100, ell);
fprintf('MATLAB reckon(Shemya, 5NM, 100deg) = [%.8f, %.8f] (west-ext %.8f)\n', sh_la, sh_lo, sh_lo - 360);

assert(max(errs_ft) < 15.0, 'DCA 60 NM radial error exceeded 15 ft!');
assert(max(derrs_ft) < 15.0, 'Disneyland 3 NM radial error exceeded 15 ft!');
assert(~isempty(surfaceRes) && sqrt(mean(surfaceRes.^2)) < 40.0, ...
    'DEM vs surface public/CIFP airport RMSE unexpectedly exceeded 40 ft!');
fprintf('MATLAB verification PASSED.\n');

function raw = fileread_bytes(p)
    fid = fopen(p, 'rb');
    raw = fread(fid, Inf, '*uint8');
    fclose(fid);
end

function grid = decode_scd1_matlab(raw)
    if numel(raw) >= 8 && isequal(raw(1:4)', uint8('SCD1'))
        nx = double(typecast(raw(5:6), 'uint16'));
        ny = double(typecast(raw(7:8), 'uint16'));
        tmpDir = tempname;
        mkdir(tmpDir);
        gzPath = fullfile(tmpDir, 'dem.bin.gz');
        fid = fopen(gzPath, 'wb');
        fwrite(fid, raw(9:end), 'uint8');
        fclose(fid);
        outFiles = gunzip(gzPath, tmpDir);
        u8 = fileread_bytes(outFiles{1});
        rmdir(tmpDir, 's');
        zz = double(reshape(typecast(u8, 'uint16'), [nx, ny])');
        diff = (1 - 2 * mod(zz, 2)) .* floor((zz + 1) / 2);
        out = mod(cumsum(cumsum(diff, 2), 1), 65536);
        out(out >= 32768) = out(out >= 32768) - 65536;
        grid = int16(out);
    else
        grid = typecast(raw, 'int16');
    end
end
