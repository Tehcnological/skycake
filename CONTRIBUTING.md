# Contributing

Issues are welcome. Pull requests are welcome too, with one condition on licensing below.

## Copyright and the contributor agreement

**Version 2.0 of the agreement is withdrawn while it is revised, and cannot be accepted now.** Until a revised version is published here, outside pull requests cannot be merged; please open an issue describing the change instead.

skycake is published under the MPL-2.0 (versions before 2026-12-14 under the AGPL-3.0-only). Outside pull requests need the [Contributor License Agreement](CLA.md), adapted from the Harmony Individual CLA. You keep the copyright in your contribution and grant Christopher DeFoe, and any later holder of the agreement, a license to it, including the right to relicense it under open source or proprietary terms; it also stays available under the MPL-2.0.

On your first pull request, CLA assistant comments with a link. Read the agreement, sign in with GitHub there and agree, and the `license/cla` check passes. Your acceptance covers your later pull requests, in this and Christopher DeFoe's other projects that use the agreement, until its version changes. Without that, please open an issue describing the change instead of a pull request.

## Before you start

- Bugs and feature requests: open an issue with the template. For airspace or a procedure drawn wrong, say which area, airport or procedure, and what the FAA chart shows.
- Security problems: see [SECURITY.md](SECURITY.md). Do not open a public issue.
- Larger changes: open an issue first, so we can agree on the approach before you write it.

## Making a change

Needs Node 22 or newer.

```sh
npm install
npm run typecheck
npm test
npm run build   # dist/, committed
npm run app     # SkyCake Viewer into www/, not committed
npm run demo    # http://localhost:5179/demo/, and /www/ after npm run app
```

- Commit `dist/` with every change to `src/`. Sites install skycake straight from GitHub without building, and CI fails if `dist/` is stale. Do not add a `prepare` script.
- Data: public domain FAA and USGS sources only, built by `scripts/build-area.ts`. Never copy code, shaders, assets, data or text from other airspace products. Use official FAA and USGS endpoints; a standard browser User-Agent header is fine when a public government endpoint blocks bare curl. Each data file stays well under 25 MiB.
- `data/` is rebuilt every 28 days by the Data cycle workflow; don't hand-edit it.
- On-screen words are short, and sites can replace any of them through `labels`. Free roam's are real defaults; walkthrough and quiz words default to "Placeholder: ...", since the sites write them.
- Add or update a test in `src/*.test.ts` for logic that can run outside a browser (scenes, search, procedures, gestures).
- If you change the public API (`mount`, `Options`, `Labels`, `Scene` or exports), update the README.

## Pull requests

One change per pull request, against `main`. CI (`build-and-test`) must pass; a first-time contributor's run starts after a maintainer approves it. The PR template lists the checks.
