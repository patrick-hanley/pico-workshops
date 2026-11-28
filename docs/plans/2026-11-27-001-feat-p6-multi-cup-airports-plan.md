---
title: "p6 Airspace: many cups, one airport each, rims found automatically"
date: 2026-11-27
type: feat
status: active
scope: webspatial-academy/labs/p6-airspace/start
---

# p6 Airspace: many cups, one airport each, rims found automatically

## Goal Capsule

- Goal: the coffee-cup pages (`photo.html`, `preview.html`) show any number of cups, each standing in for an airport the user picks, with the airport's name under the cup. On `photo.html` the cups and their rims are found automatically; nobody clicks the lip.
- Done when: a photo with 1-4 cups gets one fitted rim per cup with no clicks, each cup replays its own airport's traffic, labels sit under the cups, the preview table can hold several labelled teacups, and tests, typecheck and build pass. Both pages get a design cleanup pass and the work is pushed.
- Out of scope: the WebSpatial headset scene (`AirspaceScene.tsx`, `HomeScene.tsx`, control window); it stays SFO-only.
- Constraint: the user is unavailable until morning, so every open choice below is decided here, not asked.

## Product Contract

- R1. A photo can hold a variable number of cups (0 found is handled; 1-8 supported).
- R2. Cups and rim ellipses are detected automatically on photo load. If detection misses a cup, one click on the cup adds it (the rim is still fitted automatically). A cup can be removed.
- R3. Each cup has its own airport, chosen from a searchable list of the world's commercial airports. Defaults: SFO, OAK, SJC, then other large airports.
- R4. The airport's name (IATA code + name) is shown under each cup; clicking it changes the airport.
- R5. Each cup replays the last N hours of traffic around its airport (same models, liveries, trails, sliders as today).
- R6. `preview.html` shows several teacups on the table, each labelled and each with its airport's live (or sample) traffic.
- R7. Choices (cups, airports) persist per photo in localStorage, as the three rim clicks did.
- R8. Both pages get a design cleanup (`/impeccable`), keeping behaviour and keyboard shortcuts.

## Planning Contract

### Key technical decisions

- KTD1. Detection: MediaPipe Tasks Vision `ObjectDetector` (`@mediapipe/tasks-vision@1.2.3`, EfficientDet-Lite2, COCO classes `cup`, `wine glass`, `bowl`), loaded with a dynamic import only on `photo.html`. Model fetched from Google's model bucket, WASM from the installed package. Rationale: COCO has a cup class, runs fully in the browser, no API keys. Rejected: TF.js COCO-SSD (weaker small-object accuracy), calling a hosted vision model (needs keys, sends the user's photo out).
- KTD2. Rim fit: a pure, unit-tested ellipse search (`src/rimFit.ts`) over Sobel edges inside the detected box: the ellipse's top touches the box top, its width is 55-100 % of the box width (the handle widens the box), its centre stays inside the box, and the score is the mean edge strength along the ellipse normal. Coarse grid then local refinement; small roll allowed. Output is the existing `CupView` shape, so the camera math in `photoCal.ts` is reused unchanged. Rejected: segmentation models (heavy, still need an ellipse fit).
- KTD3. Geography is parameterised by an origin airport instead of the hard-coded SFO: `toLocalMetres`, `toDiorama`, `inRegion` take an optional origin that defaults to SFO, so the headset scene and existing tests are untouched. Heatmap bearing uses a local projection so headings are right at any latitude.
- KTD4. History: `/history?airports=KSFO,KOAK` returns NDJSON lines tagged with the airport. Each half-hour slice is cached per airport (`<slice>.<ICAO>.v3.ndjson`; SFO keeps reading the old `v2` cache). When several airports miss a slice, it is downloaded once and decoded for all of them in one pass. The recorder stays SFO-only, so non-SFO airports end at the last published heatmap slice (about 30 min behind); documented.
- KTD5. Airports list: generated once from OurAirports (public domain) by `tools/gen-airports.mjs` into `src/data/airports.json`: large airports plus medium airports with scheduled service and an IATA code. Committed, so the pages work offline.
- KTD6. Rendering many cups in one photo: one renderer, one orthographic camera, one scene group per cup; each frame renders the cups far-to-near, reconfiguring the camera per cup and clearing depth between passes. Labels are HTML positioned under each cup's detected box.
- KTD7. Preview: cups placed in a row/arc on the table, table scaled to fit, each cup's 30 nm disc scaled down so neighbours overlap little; live feed polled per airport (`/adsb/v2/point/<lat>/<lon>/30`), staggered; sample data only for SFO. Labels are canvas-texture sprites lying on the table in front of each saucer.

### Considered and not built

- Recording live traffic for every picked airport (recorder would need to know user choices and multiply adsb.lol polling).
- Re-running detection on window resize (results are stored in photo fractions).

## Implementation Units

### U1. Origin-aware geography and multi-airport heatmap decode
Files: `src/geo.ts`, `src/heatmap.ts`, `src/airports.ts` (new), `src/data/airports.json` (new), `tools/gen-airports.mjs` (new). Tests: `src/geo.test.ts`, `src/heatmap.test.ts`, `src/airports.test.ts` (new).
Scenarios: origin defaults keep SFO results identical; JFK-origin `toDiorama` puts JFK at 0,0; `inRegion` around LHR; bearing due east is ~90° at 51°N; `decodeHeatmap` with two regions splits flights correctly; airport lookup by IATA/ICAO, search by city/name, unknown code returns undefined.

### U2. Per-airport history endpoint
Files: `history.ts`, `src/replay.ts`. Tests: `src/replay.test.ts` (tagged line encode/decode).
Scenarios: `airports` param validated (unknown code → 400); old `/history` without `airports` still returns SFO; one download serves several missing airports.

### U3. Rim fitting
Files: `src/rimFit.ts` (new). Tests: `src/rimFit.test.ts` with synthetic edge images (drawn ellipses with a handle, noise) checking centre/axes within a few percent; plus a rendered-teacup check via `tools/check-page.mjs`.

### U4. Multi-cup photo page
Files: `photo.html`, `src/photo3d.ts`, `src/cupDetect.ts` (new), `package.json`. Scenarios (headless browser): synthetic photo with 3 rendered teacups → 3 cups found with no clicks, labels under each, each cup draws traffic for its airport; click-to-add and remove; airport change refetches only that airport; reload restores cups.

### U5. Multi-cup preview
Files: `preview.html`, `src/preview3d.ts`. Scenarios: `?airports=SFO,OAK,SJC&demo` renders three labelled cups; add/remove via UI; live poll per airport.

### U6. Design cleanup and docs
Files: `photo.html`, `preview.html` styles, `README.md`, `HANDOFF.md`. Verified with screenshots at desktop and narrow widths.

## Verification Contract

`npm test`, `npm run build` (typecheck) in `start/`; headless screenshots of both pages with demo data and synthetic multi-cup photos; zero console errors.

## Definition of Done

All units landed, tests/build green, screenshots reviewed, README/HANDOFF updated, committed and pushed (fork if the upstream refuses the push).
