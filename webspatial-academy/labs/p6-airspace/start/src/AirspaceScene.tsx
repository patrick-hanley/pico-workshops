import { memo, useEffect, useRef, useState } from 'react'
import {
  BoxEntity,
  CylinderEntity,
  Entity,
  Material,
  ModelAsset,
  Reality,
  World,
  WebSpatialRuntime,
  useSpatialReady,
} from '@webspatial/react-sdk'
import { DEFAULT_SETTINGS, type FlightSnapshot, type ViewSettings } from './types'
import { DIORAMA_WIDTH_M } from './geo'
import { openBus } from './bus'
import { FlatMap } from './FlatMap'
import {
  AIRPORTS,
  ALT_BANDS,
  RUNWAYS,
  SELECTED_COLOR,
  flightsAt,
  groundPoint,
  runwayBox,
  shorelineSegments,
  visibleFlights,
} from './aircraft'
import { MODEL_KINDS, type ModelKind } from './aircraft3d'
import { Aircraft } from './AircraftEntity'
import { HOME_ASSETS, HomeWorld } from './HomeScene'

// ---------------------------------------------------------------------------------------------
// Frame notes (checked in the SDK source, see the report):
// * Entity `rotation` is Euler DEGREES, not radians: core-sdk composeSRT() feeds it straight to
//   DOMMatrix.rotate(rx, ry, rz) (core-sdk/src/utils.ts:45 "@param rotation degree").
//   geo.trackToYaw() returns radians, so we convert with RAD2DEG below.
// * Positions are metres. The origin/axes are set by the native runtime, not by JS; the kit's
//   docs (curriculum/L3.md, p5 LanternScene) say origin = centre of the container box, y up,
//   z toward the viewer, which is what geo.ts assumes (z = south = toward the viewer).
// * The volume is a 0.4 m cube, so its floor is at y = -0.2. The table plane sits just above.
// ---------------------------------------------------------------------------------------------

const RAD2DEG = 180 / Math.PI
const HALF = DIORAMA_WIDTH_M / 2 // 0.2 m
const GROUND_Y = -HALF + 0.012 // root entity height: table plane 12 mm above the volume floor
const TICK_MS = 333 // ~3 Hz: each changed transform is one bridge call per entity

// The shoreline file is clipped to a lat/lon box whose corners reach past the round table: keep
// only segments that lie on the ground disc.
const onDisc = (p: { x: number; z: number }) => Math.hypot(p.x, p.z) <= HALF - 0.004
const SHORE = shorelineSegments(0.005).filter((seg) => onDisc(seg.a) && onDisc(seg.b))

export function AirspaceScene() {
  const ready = useSpatialReady()
  const has3D = ready && WebSpatialRuntime.supports('Reality')

  const [snapshot, setSnapshot] = useState<FlightSnapshot | null>(null)
  const [settings, setSettings] = useState<ViewSettings>(DEFAULT_SETTINGS)
  const [selectedHex, setSelectedHex] = useState<string | null>(null)
  const bus = useRef<ReturnType<typeof openBus> | null>(null)

  useEffect(() => {
    const b = openBus((m) => {
      if (m.type === 'snapshot') setSnapshot(m.snapshot)
      else if (m.type === 'settings') setSettings(m.settings)
      else if (m.type === 'select') setSelectedHex(m.hex)
    })
    bus.current = b
    b.post({ type: 'hello' })
    return () => {
      b.close()
      bus.current = null
    }
  }, [])

  const select = (hex: string | null) => {
    setSelectedHex(hex)
    bus.current?.post({ type: 'select', hex })
  }

  if (!has3D) {
    return (
      <main className="scene-flat">
        <p className="scene-note">
          {snapshot
            ? 'Flat preview: the 3D diorama needs the PICO OS 6 WebSpatial runtime.'
            : 'Waiting for the control window… (open this from the main SFO Airspace window)'}
        </p>
        <FlatMap snapshot={snapshot} settings={settings} selectedHex={selectedHex} onSelect={select} />
      </main>
    )
  }

  return <Diorama snapshot={snapshot} settings={settings} selectedHex={selectedHex} />
}

function Diorama({
  snapshot,
  settings,
  selectedHex,
}: {
  snapshot: FlightSnapshot | null
  settings: ViewSettings
  selectedHex: string | null
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(id)
  }, [])

  const s = settings.dioramaScale
  const home = settings.view === 'home'
  // The home scene always hides ground traffic: at the cup, "ground" is the coffee surface.
  const flights = snapshot ? visibleFlights(flightsAt(snapshot, now), settings.showGround && !home) : []
  // A kind whose model file fails to load falls back to box-built aircraft (never seen on PICO yet).
  const [failed, setFailed] = useState<ReadonlySet<ModelKind>>(new Set())

  return (
    // 100vw/100vh, not 100%: see p5 LanternScene (a 0-height container shows empty glass).
    <Reality style={{ width: '100vw', height: '100vh' }}>
      <Material type="unlit" id="ground" color="#10161d" />
      <Material type="unlit" id="rim" color="#2c3a48" />
      <Material type="unlit" id="shore" color="#5aa9e6" />
      <Material type="unlit" id="runway" color="#e8e8e8" />
      <Material type="unlit" id="airport" color="#b69cff" />
      <Material type="unlit" id="stalk" color="#56606b" />
      <Material type="unlit" id="sel" color={SELECTED_COLOR} />
      {ALT_BANDS.map((b) => (
        <Material key={b.id} type="unlit" id={b.id} color={b.color} />
      ))}
      {/* One asset per aircraft kind, shared by every aircraft of that kind. */}
      {MODEL_KINDS.map((kind) => (
        <ModelAsset
          key={kind}
          id={kind}
          src={`${import.meta.env.BASE_URL}models/${kind}.glb`}
          onError={(err) => {
            console.error(`Aircraft model ${kind}.glb failed to load; using box aircraft`, err)
            setFailed((prev) => new Set(prev).add(kind))
          }}
        />
      ))}
      {home &&
        HOME_ASSETS.map((name) => (
          <ModelAsset
            key={name}
            id={name}
            src={`${import.meta.env.BASE_URL}models/${name}.glb`}
            onError={(err) => console.error(`Home scene model ${name}.glb failed to load`, err)}
          />
        ))}
      <World>
        <Entity position={{ x: 0, y: GROUND_Y, z: 0 }} scale={{ x: s, y: s, z: s }}>
          {home ? (
            <HomeWorld
              flights={flights}
              exaggeration={settings.altitudeExaggeration}
              aircraftScale={settings.aircraftScale}
              dioramaScale={s}
              failed={failed}
              selectedHex={selectedHex}
            />
          ) : (
            <>
              <StaticMap />
              {flights.map((f) => (
                <Aircraft
                  key={f.hex}
                  f={f}
                  exaggeration={settings.altitudeExaggeration}
                  aircraftScale={settings.aircraftScale}
                  dioramaScale={s}
                  failed={failed}
                  selected={f.hex === selectedHex}
                />
              ))}
            </>
          )}
        </Entity>
      </World>
    </Reality>
  )
}

// Ground, rim, shoreline, runways, airports: created once, never updated.
const StaticMap = memo(function StaticMap() {
  return (
    <>
      {/* Cylinders are y-aligned: a flat disc whose top face is the table plane (y = 0). */}
      <CylinderEntity radius={HALF - 0.001} height={0.003} position={{ x: 0, y: -0.0025, z: 0 }} materials={['rim']} />
      <CylinderEntity radius={HALF - 0.004} height={0.002} position={{ x: 0, y: -0.001, z: 0 }} materials={['ground']} />
      {SHORE.map((seg, i) => {
        const dx = seg.b.x - seg.a.x
        const dz = seg.b.z - seg.a.z
        return (
          <BoxEntity
            key={i}
            width={0.0007}
            height={0.0004}
            depth={Math.hypot(dx, dz) + 0.0007}
            position={{ x: (seg.a.x + seg.b.x) / 2, y: 0.0002, z: (seg.a.z + seg.b.z) / 2 }}
            rotation={{ x: 0, y: Math.atan2(dx, dz) * RAD2DEG, z: 0 }}
            materials={['shore']}
          />
        )
      })}
      {RUNWAYS.map((r) => {
        const box = runwayBox(r)
        return (
          <BoxEntity
            key={r.name}
            width={0.0009}
            height={0.0006}
            depth={box.length}
            position={{ ...box.center, y: 0.0003 }}
            rotation={{ x: 0, y: box.yawDeg, z: 0 }}
            materials={['runway']}
          />
        )
      })}
      {AIRPORTS.map((a) => {
        const p = groundPoint(a)
        return (
          <CylinderEntity
            key={a.code}
            radius={0.002}
            height={0.003}
            position={{ x: p.x, y: 0.0015, z: p.z }}
            materials={['airport']}
          />
        )
      })}
    </>
  )
})
