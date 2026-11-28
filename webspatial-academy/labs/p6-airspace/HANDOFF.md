# SFO Airspace: where we are (handoff, 2026-09-26)

Read this first when resuming. The app lives in `start/`; helper scripts in `tools/`.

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
- Tests: `cd start && npm test` (41 tests, 40 pass + 1 skipped unless `HEATMAP_SAMPLE=<slice file>`).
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
