# SFO Airspace: where we are (handoff, 2026-11-27)

Read this first when resuming. The app lives in `start/`; helper scripts in `tools/`.

## Done: line up cups by local time (2026-11-28)

- Replay panel: **Line up the cups by Same moment / Local time**. Local time reads each airport at
  simTime + (your UTC offset - its UTC offset), so all cups show the same hour on their own clocks. Labels show
  each airport's local time. Airports now carry an IANA zone (`tools/gen-airports.mjs` adds it from mwgg/Airports).
- `/history` decodes each downloaded slice for every recorded airport too, so shifted windows don't re-download.
- Fixed: days whose tar puts the heatmap after the traces (Nov 25) were not found and fell back to the blocked
  host. `archive.ts` now samples and bisects; index cache is now `<day>.v2.json` (old `<day>.json` unused).
- Verified: Nov 26 with SFO, LHR, HND; at 5:29 PM local, LHR shows 34 aircraft (2 in Same moment, 1:29 AM there).

## Done: replay any of the last 14 days (2026-11-27)

- Both pages: Live / Replay panel (`src/trafficControl.ts`): Last 24 hours or a previous day, 1x-1200x, scrub,
  loads in 2 h chunks. Data for finished days: `start/archive.ts` reads adsb.lol's daily GitHub release with
  range requests (works although adsb.lol's own history host blocks this network).
- Verified: Nov 26 (local day) for SFO, OAK and LHR loads fully and plays on both pages; 68 tests, build.

## Done: many cups, one airport each (2026-11-27)

Plan: `docs/plans/2026-11-27-001-feat-p6-multi-cup-airports-plan.md` (repo root). Details in README, sections
"Presentation preview", "Your own photo of your cups" and "Data for any airport".

- `photo.html`: cups and rims found automatically (MediaPipe detector + `src/rimFit.ts`), click a missed cup to
  add it, per-cup airport picker, labels under the cups (placed to avoid covering other cups), Live/Replay.
- `preview.html`: 1-8 teacups on the table, labelled, each with its airport's traffic.
- Any airport: `src/airports.ts` (+ `tools/gen-airports.mjs`), origin-aware `src/geo.ts`, multi-airport heatmap
  decode, `/history?airports=`, new `/live`, recorder records every requested airport.
- Verified (Intel Mac, headless Chrome): 65 unit tests pass (+1 skipped), `npm run build` passes, cups found
  on 7 of 8 public test photos (the 8th, three cups held up seen from above, finds 1 of 3; a click adds each other),
  rims land on the lip or within a few % of it, picker / remove / add / persistence exercised through the page.
- NOT verified: live traffic for non-SFO airports end to end. adsb.lol rate-limited this machine (HTTP 429) while
  this was built, and has blocked its network from the heatmap archive (403 "access blocked"). The recorder now
  backs off; once 429s stop, OAK/SJC/... recordings fill in and `/live` serves them.

## Done and verified (Intel Mac, web-only track: no PICO emulator here)

- Live feed via Vite proxy `/adsb` -> api.adsb.lol (identifying User-Agent required, else 403). Keeps
  last live data on errors (marked with age), backs off on 429, fixture only if live never arrived,
  pauses polling during replay.
- Control window (`src/ControlPanel.tsx`): size 15-40 cm, aircraft size, altitude exaggeration,
  ground toggle, flight list, selection synced to the diorama over BroadcastChannel.
- Replay 1-6 h at 1/10/60/300x (`src/useReplay.ts`, `src/replay.ts`): adsb.lol heatmap slices
  (`src/heatmap.ts`, `history.ts`, cached in `start/recordings/heatmap/*.v2.ndjson`) + our recorder
  (`recorder.ts`, `npm run record`, one per machine via `recordings/.lock`) for the newest half hour.
- 3D volume (`src/AirspaceScene.tsx`): verified by analysis only (bounds: `tools/bounds-check.ts`,
  27,648 cases inside the 0.4 m cube). SDK rotation is DEGREES. Never seen rendered.
- Flat map (`src/FlatMap.tsx`): NEW real top-down silhouettes per aircraft kind
  (`src/silhouettes.ts`), kind from `src/aircraftKind.ts` (ICAO type prefix, then ADS-B `category`).
  Verified in headless Chrome: 125 aircraft, all 7 kinds, 0 console errors.
- Tests: `cd start && npm test` (now 65 pass + 1 skipped unless `HEATMAP_SAMPLE=<slice file>`).
  `npm run build` passes.

## Done: real airplane models (2026-09-26)

- Six generated low-poly GLBs in `start/public/models/` (heavy, airliner, regional, bizjet, light,
  heli; 176-360 tris, 15-29 KB each), all 0 errors / 0 warnings in the Khronos glTF validator.
  Generator, renders and validator runner: `tools/models/` (see its CREDITS.md).
- `AirspaceScene.tsx`: one `<ModelAsset>` per kind, each aircraft one `<ModelEntity>` tinted by
  altitude band, sized by kind; box aircraft only if a model fails to load; vehicles are boxes.
- `aircraftKind.ts`: turboprops (B350, BE20, PC12, C208, TBM, P46T...) are `light`; E35L is `bizjet`.
- Verified here: 43 tests pass (+1 skipped), build, models served as `model/gltf-binary`,
  `node tools/bounds-check.ts` (15,552 cases with real model vertices, all inside the 0.4 m cube,
  smallest aircraft 3 mm), no app errors with the PICO user agent.
- NOT verified: that PICO actually loads/tints the models (ModelAsset/ModelEntity never run on PICO
  in this kit). First emulator run: open the diorama and look; on failure the console says
  "Aircraft model X.glb failed to load; using box aircraft".

## Other open items

- Rebuild the zip after any change:
  `cd ~/pico-workshops/webspatial-academy/labs && rm ~/Downloads/p6-airspace.zip && zip -qr ~/Downloads/p6-airspace.zip p6-airspace -x 'p6-airspace/start/node_modules/*' 'p6-airspace/start/dist/*' 'p6-airspace/start/recordings/*' '*.DS_Store'`
- `install-p6.sh` (for the Apple Silicon Mac) has only been syntax-checked, not run end to end.
- Kit curriculum bug to report: `curriculum/L3.md` and `TROUBLESHOOTING.md` say entity rotation is
  radians; the SDK uses degrees.

## Restarting the background processes

Node is at `~/.local/node/bin` (on PATH via `~/.zshrc`). From `start/`:

```bash
npm run dev          # app on http://localhost:5306/ (desktop); dev:xr for the emulator
npm run record       # separate terminal; `caffeinate -i npm run record` so the Mac doesn't sleep
```

Browser checks: `node ../tools/check-page.mjs http://localhost:5306/ --wait 5000 --shot out.png --eval "<js>"`.
