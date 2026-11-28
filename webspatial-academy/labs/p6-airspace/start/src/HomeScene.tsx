import { Entity, ModelEntity } from '@webspatial/react-sdk'
import type { Flight } from './types'
import { Aircraft } from './AircraftEntity'
import type { ModelKind } from './aircraft3d'

// "Home" view of the airspace: the same traffic, but SFO is a photoreal teacup on a wooden table and
// the planes arrive and depart over it. Models are authored in real metres (teacup.glb: cup + saucer
// scan from Poly Haven, CC0, plus a coffee surface; table.glb: 0.4 m round top), see
// tools/models/build-teacup.mjs.
export const HOME_ASSETS = ['teacup', 'table'] as const

const CUP_SCALE = 0.55 // teacup is ~10.7 cm across at 1:1; at 0.55 the saucer is ~8 cm
const COFFEE_Y = 0.0555 * CUP_SCALE // coffee surface height above the table: "ground level" for traffic
const CUP_YAW_DEG = -90 // turn the cup so its handle points east (toward the viewer's right)

export function HomeWorld({
  flights,
  exaggeration,
  aircraftScale,
  dioramaScale,
  failed,
  selectedHex,
}: {
  flights: Flight[]
  exaggeration: number
  aircraftScale: number
  dioramaScale: number
  failed: ReadonlySet<ModelKind>
  selectedHex: string | null
}) {
  return (
    <>
      {/* No `materials` prop: these keep the PBR materials and textures baked into the GLB. */}
      <ModelEntity model="table" />
      <Entity rotation={{ x: 0, y: CUP_YAW_DEG, z: 0 }}>
        <ModelEntity model="teacup" scale={{ x: CUP_SCALE, y: CUP_SCALE, z: CUP_SCALE }} position={{ x: 0, y: 0.0005, z: 0 }} />
      </Entity>
      {flights.map((f) => (
        <Aircraft
          key={f.hex}
          f={f}
          exaggeration={exaggeration}
          aircraftScale={aircraftScale}
          dioramaScale={dioramaScale}
          failed={failed}
          selected={f.hex === selectedHex}
          baseY={COFFEE_Y}
          natural
        />
      ))}
    </>
  )
}
