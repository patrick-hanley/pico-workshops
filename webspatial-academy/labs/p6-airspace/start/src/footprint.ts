// Where an airport's ground traffic actually is: the centre and size of the area its parked and taxiing
// aircraft cover. The photo page scales each airport so this area fills its cup's opening, centred on it
// (an airport's reference point is often off to one side of its ramps and runways).
// Pure; unit-tested in footprint.test.ts.
import { toLocalMetres, type LatLon } from './geo.ts'
import type { ReplayFrame } from './types.ts'

export interface Footprint {
  east: number    // centre of the ground traffic, metres east of the airport's reference point
  north: number   // ... and north
  radius: number  // metres from that centre that hold nearly all of it
  samples: number // ground positions it was measured from (0: a guess)
}

const MIN_SAMPLES = 40
const MIN_RADIUS_M = 600
const MAX_RADIUS_M = 4_500
const DEFAULT_RADIUS_M = 1_800 // no ground traffic seen yet: about a big airport's ramps and runways
const MAX_POINTS = 6_000

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

// Ground positions within `maxM` of the reference point (ignores the odd bad position or a nearby airfield).
export function groundPoints(frames: ReplayFrame[], origin: LatLon, maxM = 8_000): { east: number; north: number }[] {
  let total = 0
  for (const f of frames) for (const a of f.flights) if (a.onGround) total++
  const stride = Math.max(1, Math.ceil(total / MAX_POINTS))
  const out: { east: number; north: number }[] = []
  let k = 0
  for (const f of frames) {
    for (const a of f.flights) {
      if (!a.onGround || k++ % stride) continue
      const p = toLocalMetres(a.lat, a.lon, origin)
      if (Math.hypot(p.east, p.north) <= maxM) out.push(p)
    }
  }
  return out
}

// Centre: the median position (robust to a few stragglers). Radius: the distance that holds 97% of them.
export function footprintOf(points: { east: number; north: number }[]): Footprint {
  if (points.length < MIN_SAMPLES) return { east: 0, north: 0, radius: DEFAULT_RADIUS_M, samples: 0 }
  const east = median(points.map((p) => p.east))
  const north = median(points.map((p) => p.north))
  const d = points.map((p) => Math.hypot(p.east - east, p.north - north)).sort((a, b) => a - b)
  const r = d[Math.min(d.length - 1, Math.floor(d.length * 0.97))]
  return { east, north, radius: Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, r)), samples: points.length }
}
