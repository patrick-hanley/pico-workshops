# p6 · SFO Airspace

Live and replayed air traffic within 30 nm of SFO as a tabletop diorama: a WebSpatial **volume**
(0.4 m cube, shrinkable to a 15 cm coffee-cup footprint) opened from a flat control window.

```
start/   the app    npm run dev:xr -> http://localhost:5306/   (emulator)   npm run dev (desktop only)
```

## Run it in the PICO emulator (Apple Silicon Mac or x86 Windows)

From the kit root (`webspatial-academy/`), with the emulator set up (`setup/SETUP.md` steps 10–13):

```bash
pico-cli emulator start
cd labs/p6-airspace/start
npm run dev:xr                 # keep running; also records traffic for replay
# second terminal, kit root:
node setup/launch.mjs 6        # adb reverse tcp:5306 + opens http://localhost:5306/ in the emulator
```

In the emulator's browser: click the **monitor icon left of the star**, then **Install**. In the
installed app, press **Open 3D diorama**. Give the volume up to 60 s on a cold launch; if it stays
flat, close and reopen the app once.

## What's in it

| Feature | Where |
|---|---|
| Live feed: adsb.lol via the Vite proxy, 5 s polls, keeps last live data on errors, backs off on 429 | `src/flights.ts`, `src/useFlightFeed.ts`, `vite.config.ts` |
| Control window: size (15–40 cm), aircraft size, altitude exaggeration, ground traffic, flight list | `src/ControlPanel.tsx` |
| Diorama volume: `<Reality>` ground, shoreline, runways, per-type aircraft models (rotation in **degrees**) | `src/AirspaceScene.tsx`, `src/aircraft3d.ts`, `public/models/` |
| Aircraft kinds (ICAO type, then ADS-B category) and flat-map silhouettes | `src/aircraftKind.ts`, `src/silhouettes.ts` |
| Model generator, bounds check, page checker | `tools/` |
| Flat map (desktop fallback and preview) | `src/FlatMap.tsx` |
| Window-to-volume sync (`BroadcastChannel`) | `src/bus.ts` |
| Replay 1–6 h at 1–300×: adsb.lol heatmap history + local recorder | `src/useReplay.ts`, `src/replay.ts`, `src/heatmap.ts`, `history.ts`, `recorder.ts` |

## Commands (in `start/`)

- `npm test`: unit tests (Node's built-in runner)
- `npm run build`: typecheck + production build
- `npm run record`: record traffic without the app (one recorder per machine; `caffeinate -i npm run record` on a laptop)

Recordings live in `start/recordings/` (git-ignored, pruned after 3 days). Data: adsb.lol (ODbL);
shoreline: Natural Earth.

## Verified vs not

Verified on an Intel Mac (web-only track): unit tests, build, live/offline/replay behaviour in headless
Chrome, and the 3D geometry numerically (everything stays inside the 0.4 m volume at all settings).
**Not yet seen rendered in the PICO emulator**: the first emulator run is the real test of the 3D view.

## Home scene (coffee cup)

In the control window tick **Home scene: SFO is a coffee cup on the table**. The volume swaps the map
for a wooden table with a photoreal teacup standing in for SFO; the same live or replayed traffic
flies around and over it (arrivals descend toward the cup, departures climb out of it). Ground traffic
is hidden, "ground level" is the coffee surface, and aircraft keep their own materials (selected one
turns white). Code: `src/HomeScene.tsx`, shared aircraft in `src/AircraftEntity.tsx`.

### Presentation preview (no emulator)

`cd start && npm run dev`, then open **http://localhost:5306/preview.html**. It is the same Home scene
in a plain browser (three.js): orbit with the mouse, space pauses the slow auto-rotate, `H` hides the text.
Options: `?demo` (offline sample traffic, 27 aircraft, loops), `?size=2.5` (plane size), `?alt=6` (altitude
exaggeration). Without `?demo` it uses live adsb.lol traffic and falls back to the sample. Code: `start/src/preview3d.ts`.

### Your own photo, with 24 h of traffic (no emulator)

`cd start && npm run dev`, open **http://localhost:5306/photo.html**, drop in a photo that has a coffee cup
in it, then click three points on the rim of the cup's opening: the left edge, the right edge, then a
point on the near edge. The opening becomes SFO and the last 24 hours of traffic replays over the photo
as 3D aircraft with altitude-coloured trails (arrivals descend into the cup, departures climb out).
The three clicks are remembered per photo; `R` re-marks them. Space pauses, `H` hides the controls,
`T` toggles trails, `G` toggles ground traffic (parked and taxiing aircraft, off by default; they pile up in the
cup, because that is where SFO is).

- Sliders: plane size, spread (how big the 30 nm map is in the photo), altitude stretch, rotate map
  (turn the compass to match the photo). Speeds 10x to 200x (the max); 100x, the default, plays 24 h in about 14 minutes and 200x in 7.
- Data: adsb.lol heatmap slices through the dev server's `/history`. The first 24 h load downloads
  about 800 MB (48 slices) and then comes from `recordings/heatmap/`. adsb.lol's main host refuses Node's
  TLS handshake (403), so `history.ts` falls back to `curl`, which must be on PATH.
- Options: `?hours=12`, `?img=/photos/x.jpg` (file in `start/public/photos/`), `?cal=x1,y1,x2,y2,x3,y3`
  (rim points as 0-1 fractions), `?debug` (draws the fitted rim ellipse). Math: `src/photoCal.ts`.

### Realistic planes (photo and preview pages)

Each aircraft is drawn as its real type, in its airline's colours, at its real relative size:
- **Type:** live data carries it; replay data does not, so `start/aircraftdb.ts` looks each hex up in the open
  tar1090-db aircraft database (downloaded once with curl to `recordings/aircraft-db.csv.gz`, refreshed after
  30 days). About 99% of aircraft in a 2 h replay resolved. Unknown types fall back by ADS-B category.
- **Shape and size:** `src/aircraftTypes.ts` maps ICAO types to 11 model families (`public/models/types/`,
  made by `tools/models/gen-types.mjs`) plus the real length, so an A380 is 1.9x an A320 and a Cessna 172 is a
  fifth of one.
- **Colour:** `src/liveries.ts` maps the callsign prefix (UAL, DAL, SWA, ...) to body, tail, wing and engine
  colours (about 70 airlines). General aviation and unknown operators get white with a stable accent colour.
  These are dominant colours, not exact paint schemes.
- The headset (WebSpatial) scene still uses the older generic models: it can only tint a whole model.
