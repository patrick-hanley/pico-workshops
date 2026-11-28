import { BoxEntity, CylinderEntity, Entity, ModelEntity } from '@webspatial/react-sdk'
import type { Flight } from './types'
import { DIORAMA_WIDTH_M, toDiorama, trackToYaw } from './geo'
import { altBand } from './aircraft'
import { FUSELAGE_M, MODEL_BOUNDS, WINGSPAN_M, clampToDisc, modelLength, type ModelKind } from './aircraft3d'
import { aircraftKind } from './aircraftKind'

const RAD2DEG = 180 / Math.PI
const HALF = DIORAMA_WIDTH_M / 2 // 0.2 m
const MAX_ALT_M = HALF * 2 - 0.03 // tallest traffic, above the table, at dioramaScale 1
const Q = 0.00005 // quantise positions to 0.05 mm so unchanged aircraft send nothing

// Aircraft geometry at aircraftScale 1, in metres. Nose along -z.
const FUSE = { w: 0.0013, h: 0.0013, d: FUSELAGE_M }
const WING = { w: WINGSPAN_M, h: 0.0004, d: 0.0017 }
const STAB = { w: 0.003, h: 0.0003, d: 0.001 }
const FIN = { w: 0.0003, h: 0.0022, d: 0.0014 }

const q = (v: number) => Math.round(v / Q) * Q

export function Aircraft({
  f,
  exaggeration,
  aircraftScale,
  dioramaScale,
  failed,
  selected,
  baseY = 0,
  natural = false,
}: {
  f: Flight
  exaggeration: number
  aircraftScale: number
  dioramaScale: number
  failed: ReadonlySet<ModelKind>
  selected: boolean
  // Home scene: raise all traffic by baseY (the cup mouth is "ground level"), and keep each
  // model's own materials instead of tinting by altitude band.
  baseY?: number
  natural?: boolean
}) {
  const kind = aircraftKind(f.type, f.category)
  const len = modelLength(kind, aircraftScale, dioramaScale) // nose-to-tail, in diorama-root metres
  const bounds = MODEL_BOUNDS[kind]
  const raw = toDiorama(f.lat, f.lon, f.altFt, exaggeration)
  // Keep the whole aircraft inside the volume: traffic at the region edge (or dead-reckoned past it)
  // is pulled in so its wingtips and rotor stay within the 0.4 m footprint.
  const p = { ...raw, ...clampToDisc(raw.x, raw.z, HALF - bounds.r * len) }
  const y = baseY + Math.min(p.y, MAX_ALT_M - baseY) // clamp so extreme exaggeration never leaves the volume
  const lift = bounds.h * len // keep ground traffic on top of the table, not in it
  const pos = { x: q(p.x), y: q(y + lift), z: q(p.z) }
  const yawDeg = Math.round(trackToYaw(f.trackDeg) * RAD2DEG) // geo gives radians; SDK wants degrees
  const band = [selected ? 'sel' : altBand(f).id]
  const mat = natural && !selected && kind !== 'vehicle' && !failed.has(kind) ? undefined : band
  const stalkH = natural ? 0 : q(y)
  const L = q(len)

  let body
  if (kind === 'vehicle') {
    body = <BoxEntity width={0.4 * L} height={0.3 * L} depth={L} materials={band} />
  } else if (failed.has(kind)) {
    // Fallback: the original four-box aircraft, authored FUSELAGE_M long, scaled to this kind's length.
    const k = L / FUSELAGE_M
    body = (
      <Entity scale={{ x: k, y: k, z: k }}>
        <BoxEntity width={FUSE.w} height={FUSE.h} depth={FUSE.d} materials={mat} />
        <BoxEntity width={WING.w} height={WING.h} depth={WING.d} position={{ x: 0, y: 0, z: 0.0003 }} materials={mat} />
        <BoxEntity width={STAB.w} height={STAB.h} depth={STAB.d} position={{ x: 0, y: 0.0002, z: 0.0034 }} materials={mat} />
        <BoxEntity width={FIN.w} height={FIN.h} depth={FIN.d} position={{ x: 0, y: 0.0011, z: 0.0034 }} materials={mat} />
      </Entity>
    )
  } else {
    // Models are 1 unit long with the nose along -z, like the box aircraft, so the same yaw applies.
    body = <ModelEntity model={kind} materials={mat} scale={{ x: L, y: L, z: L }} />
  }

  return (
    <Entity position={pos}>
      <Entity rotation={{ x: 0, y: yawDeg, z: 0 }}>{body}</Entity>
      {stalkH > 0.001 && (
        // Unit-height cylinder stretched by scale.y, so altitude changes are a transform update
        // rather than a new geometry.
        <CylinderEntity
          radius={0.00025}
          height={1}
          position={{ x: 0, y: -(stalkH / 2) - lift, z: 0 }}
          scale={{ x: 1, y: stalkH, z: 1 }}
          materials={[selected ? 'sel' : 'stalk']}
        />
      )}
    </Entity>
  )
}
