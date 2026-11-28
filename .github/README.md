<!-- Generated from webspatial-academy/labs/p6-airspace/README.md by tools/sync-landing.mjs. Edit that file. -->
# Airspace in your cups

> A lab in [PICO Workshops](https://github.com/RayyanZahid/pico-workshops) (Claude for Spatial Computing, SF, 2026). Code: [`webspatial-academy/labs/p6-airspace`](/webspatial-academy/labs/p6-airspace) · [the workshops README](/README.md)

Take a photo of your coffee cups and each one becomes an airport, with that airport's real air traffic
flying over it as 3D aircraft, in its airline's colours, at its real relative size. Watch it live, or
replay any of the last 14 days at up to 1200x.

![Three cups seen from above, each an airport: Tokyo Haneda, San Francisco and London Heathrow at 5 PM local time, with aircraft and their trails flying over each cup](/webspatial-academy/labs/p6-airspace/docs/media/cups-hero-v2.gif)

Cups and their rims are found for you: drop in a photo and the airports appear. Click a code under a cup
to change its airport (any of ~3,200 commercial airports). This lab started as a WebSpatial headset
diorama of San Francisco's airspace; that app is still here, [below](#the-headset-diorama).

```bash
cd webspatial-academy/labs/p6-airspace/start
npm run dev          # then open one of these:
```

| Page | What it shows |
|---|---|
| http://localhost:5306/photo.html | Your photo, one airport per cup |
| http://localhost:5306/preview.html | Teacups on a wooden table, one airport per cup, no photo needed |
| http://localhost:5306/ | The WebSpatial headset app (SFO), for the PICO emulator |

## Same moment, or the same hour everywhere

Replay can line the cups up two ways. **Same moment** plays every cup at one instant: at 5:09 PM in San
Francisco it is 1:09 AM in London, and Heathrow's cup is nearly empty (and what is there is parked). **Local time** plays each cup at the
same hour on its own clock, so every airport's evening rush plays together. Each cup's label shows the time
on its own clock.

| Same moment: LHR at 1:09 AM, 11 aircraft | Local time: LHR at 5:09 PM, 63 aircraft |
|---|---|
| ![The same three cups at one instant: Heathrow's cup, at 1:09 AM local time, has almost no traffic](/webspatial-academy/labs/p6-airspace/docs/media/line-up-same-moment.jpg) | ![The three cups lined up by local time: Heathrow's cup at 5:09 PM is busy](/webspatial-academy/labs/p6-airspace/docs/media/line-up-local-time.jpg) |

Each airport then reads its own stretch of the day, shifted by the difference between its time zone and yours
(daylight saving included). Time zones come from `src/data/airports.json`.

## Teacups on a table

No photo needed: `preview.html` sets 1 to 8 teacups on a table, each with its airport's traffic flying around
and over it. Orbit with the mouse; click the code in front of a saucer to change its airport.

![San Francisco, London Heathrow and Tokyo Haneda as three teacups on a wooden table, aircraft circling each at 5 PM local time](/webspatial-academy/labs/p6-airspace/docs/media/table-preview-v2.gif)

- **Cups:** **Add a cup** in the side panel (up to 8); click the code in front of a saucer to pick another
  airport (search by code, city or name), or remove the cup with its ×. Your cups are remembered.
- **Keys:** drag to orbit and scroll to zoom, space plays or pauses the replay, `O` starts or stops the slow
  turn, `H` hides the controls.
- **Options:** `?airports=SFO,OAK,SJC` (the default), `?demo` (offline: SFO's recorded sample minute, turned a
  little for each other cup), `?size=2.5` (plane size), `?alt=6` (altitude stretch). Without `?demo` it shows
  live traffic from the dev server, and the sample until that arrives. Code: `start/src/preview3d.ts`.

## Replay any of the last 14 days

<img src="/webspatial-academy/labs/p6-airspace/docs/media/replay-panel.png" alt="The replay panel: Live or Replay, the date and time, the day picker, Same moment or Local time, play and speed, and the scrubber" width="267" align="right">

- **Day:** the last 24 hours, or any of the 14 days before, midnight to midnight in your time zone.
- **Speed:** real time up to 1200x; each option says how long a day takes (120x: a day in 12 min).
- **Scrub** to any time. The thin bar above the slider shows how much of the day has loaded: the page loads a
  day in 2-hour chunks and starts playing after the first.
- **Space** plays and pauses. Both pages remember the mode, day, speed and line-up.
- The first load of a day downloads about 800 MB from adsb.lol's archive (about two minutes); after that it
  is cached. See [where the traffic comes from](#where-the-traffic-comes-from).

<br clear="right">

## Your own photo

`photo.html`: drop in a photo with one or more cups in it. Every cup is found, rim included, and becomes an
airport (SFO, OAK, SJC, then other big airports). The opening is the airport, to scale: each airport is sized so
the area its parked and taxiing aircraft cover fills the opening, centred on where they actually are (often not
the airport's official reference point). Ground traffic stays inside the rim; arrivals and departures keep the
same scale, with altitude-coloured trails, and fade out a couple of cup-widths away so they don't cross the
other cups. Missed a cup?
Click it once and its rim is fitted from there. Remove a cup with the × on its label. Cups and airports are
remembered per photo; **Find cups again** (`R`) starts over.

- **Keys:** space pauses the replay, `H` hides the controls, `T` trails, `G` ground traffic (parked and taxiing
  aircraft, on by default).
- **Sliders:** plane size (1: an A320 is 0.13 of the opening's radius, other types by their real length), spread
  (1: the airport's ground traffic fills the opening; lower shrinks it, higher spreads it past the rim), altitude
  stretch, turn the map (match the compass to the photo).
- **Calibration:** `src/footprint.ts` measures each airport's ground area (median position of its ground
  traffic, and the radius that holds 97% of it) from the day being played, and remembers it per airport so the
  next visit starts calibrated; SFO's ground traffic comes out within ~2.2 km of a centre ~800 m west of its
  reference point.
- **How the cups are found:** MediaPipe's object detector (EfficientDet-Lite2, COCO `cup` / `wine glass` /
  `bowl`) runs in the browser; the photo never leaves your machine. The model (~12 MB) and its WASM runtime
  load from Google's and jsDelivr's CDNs the first time. Then `src/rimFit.ts` searches each cup's box for the
  ellipse that runs along the strongest edges and whose ends meet the cup's sides (the lip, not the coffee).
  Code: `src/cupDetect.ts`, `src/rimFit.ts`; labels and the airport picker: `src/cupUi.ts`; page: `src/photo3d.ts`.
- **Options:** `?img=/photos/x.jpg` (a file in `start/public/photos/`), `?airports=SFO,LHR` (cups left to right),
  `?mode=live|replay`, `?day=recent|YYYY-MM-DD`, `?speed=600`, `?size=`, `?spread=`, `?alt=`, `?debug` (draws the fitted rims).

## Where the traffic comes from

- **Airports:** `start/src/data/airports.json`, every large airport plus every medium one with scheduled service
  that has an IATA code (OurAirports, public domain). Regenerate with `node tools/gen-airports.mjs`.
- **The dev server is the only thing that calls adsb.lol.** Its recorder (`start/recorder.ts`) records SFO plus
  every airport a page has asked about in the last 3 days (`recordings/airports.json`), one request at a time,
  at most one every 2.5 s, and backs off (90 s, doubling to 15 min) when adsb.lol answers HTTP 429. Recordings:
  `recordings/YYYY-MM-DD.ndjson` (SFO) and `recordings/YYYY-MM-DD.<ICAO>.ndjson`, pruned after 3 days.
- **`GET /live?airports=KSFO,KOAK`** returns each airport's newest recorded frame (at most a minute old);
  **`GET /history?hours=24&airports=KSFO,KOAK`** returns the recording, one tagged NDJSON line per frame. Without
  `airports`, `/history` still returns SFO only, untagged, for the headset app.
- **Previous days come from adsb.lol's daily archive on GitHub** (`github.com/adsblol/globe_history_<year>`,
  one release per UTC day, published 3-4 h after midnight UTC). Each release's tar (two ~2 GB parts) holds that
  day's 48 half-hour heatmap slices: on some days among the first entries, on others after ~2.6 GB of aircraft
  traces. `start/archive.ts` reads the first headers, and if the heatmap isn't there, samples the tar at 31
  points and bisects to where it starts, all with small range requests (~40 MB; index cached in
  `recordings/heatmap/archive/`) and downloads only the slices a request needs (~17 MB each, so a whole
  day is ~800 MB the first time, about two minutes). Each slice is decoded once for all requested airports (and
  every other airport being recorded, so cups lined up by local time don't download it again) and cached per
  airport (~12 MB per airport-day, kept 30 days). The page loads a day in 2-hour chunks and starts
  playing after the first one. `GET /history?from=<ms>&to=<ms>&step=30&airports=...` takes any window up to 26 h.
- For today (not archived yet), `/history` tries adsb.lol's live heatmap host (decoded once per slice for all
  requested airports, cached in `recordings/heatmap/`). On 2026-11-27 adsb.lol blocked this machine's network
  from that archive ("access blocked"); the server notices and uses local recordings only for 30 min at a time.
  So replay holds what the dev server (or `npm run record`) has recorded: leave it running to build up history.

## Realistic planes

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

## Commands (in `start/`)

- `npm test`: unit tests (Node's built-in runner)
- `npm run build`: typecheck + production build
- `npm run record`: record traffic without the app (one recorder per machine; `caffeinate -i npm run record` on a laptop)
- `node ../tools/sync-landing.mjs`: after editing this README, copy it to the repo's `.github/README.md` (the fork's GitHub front page)

Recordings live in `start/recordings/` (git-ignored, pruned after 3 days). Data: adsb.lol (ODbL);
shoreline: Natural Earth.

## The headset diorama

The original lab: live and replayed air traffic within 30 nm of SFO as a tabletop diorama, a WebSpatial
**volume** (0.4 m cube, shrinkable to a 15 cm coffee-cup footprint) opened from a flat control window.

```
start/   the app    npm run dev:xr -> http://localhost:5306/   (emulator)   npm run dev (desktop only)
```

### Run it in the PICO emulator (Apple Silicon Mac or x86 Windows)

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

### What's in it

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

### Home scene (coffee cup)

In the control window tick **Home scene: SFO is a coffee cup on the table**. The volume swaps the map
for a wooden table with a photoreal teacup standing in for SFO; the same live or replayed traffic
flies around and over it (arrivals descend toward the cup, departures climb out of it). Ground traffic
is hidden, "ground level" is the coffee surface, and aircraft keep their own materials (selected one
turns white). Code: `src/HomeScene.tsx`, shared aircraft in `src/AircraftEntity.tsx`.

### Verified vs not

Verified on an Intel Mac (web-only track): unit tests, build, live/offline/replay behaviour in headless
Chrome, and the 3D geometry numerically (everything stays inside the 0.4 m volume at all settings).
**Not yet seen rendered in the PICO emulator**: the first emulator run is the real test of the 3D view.

## Credits

- Air traffic: [adsb.lol](https://adsb.lol) (ODbL), live and from its daily archive on GitHub.
- Airports: [OurAirports](https://ourairports.com/data/) (public domain); time zones from
  [mwgg/Airports](https://github.com/mwgg/Airports) (MIT). Shoreline: Natural Earth.
- Aircraft types: [tar1090-db](https://github.com/wiedehopf/tar1090-db).
- Photo in the screenshots: [Coffee and Friends](https://commons.wikimedia.org/wiki/File:Coffee_and_Friends_(Unsplash).jpg)
  by Nathan Dumlao, CC0. Recorded from Thu, Nov 26, 2026 traffic.
