// Worst-case check that every aircraft model stays inside the 0.4 m volume, placing the REAL model
// vertices exactly as AirspaceScene.tsx does, for every kind, heading, size setting and position
// (including 30 s of dead reckoning past the region edge).  Run: node tools/bounds-check.ts
import { readFileSync } from 'node:fs'
import { toDiorama, trackToYaw, REGION_RADIUS_M, SFO } from '../start/src/geo.ts'
import { MODEL_BOUNDS, MODEL_KINDS, clampToDisc, modelLength } from '../start/src/aircraft3d.ts'

const HALF = 0.2, GROUND_Y = -HALF + 0.012, MAX_ALT_M = HALF * 2 - 0.03

function vertices(kind: string): number[][] {
  const b = readFileSync(new URL(`../start/public/models/${kind}.glb`, import.meta.url))
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString('utf8'))
  const bin = b.subarray(20 + jsonLen + 8)
  const acc = json.accessors[json.meshes[0].primitives[0].attributes.POSITION]
  const bv = json.bufferViews[acc.bufferView]
  const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0), stride = bv.byteStride ?? 12
  const out = []
  for (let i = 0; i < acc.count; i++) out.push([0, 1, 2].map((c) => bin.readFloatLE(off + i * stride + c * 4)))
  return out
}

const rotY = (deg: number, [x, y, z]: number[]) => { const a = (deg * Math.PI) / 180; return [Math.cos(a) * x + Math.sin(a) * z, y, -Math.sin(a) * x + Math.cos(a) * z] }
const R = 6371000, rad = Math.PI / 180
let worst = 0, worstAt = '', cases = 0
const minLenMm: Record<string, number> = {}
for (const kind of MODEL_KINDS) {
  const V = vertices(kind)
  for (const s of [0.375, 0.7, 1]) for (const acS of [0.5, 1.5, 4]) for (const exag of [1, 12])
    for (const distM of [REGION_RADIUS_M * 0.9, REGION_RADIUS_M, REGION_RADIUS_M + 30 * 250]) for (let brg = 0; brg < 360; brg += 30) for (const trk of [0, 45, 90, 135]) {
      const lat = SFO.lat + (distM * Math.cos(brg * rad)) / R / rad
      const lon = SFO.lon + (distM * Math.sin(brg * rad)) / (R * Math.cos(SFO.lat * rad)) / rad
      const len = modelLength(kind, acS, s)
      const raw = toDiorama(lat, lon, 45000, exag)
      const p = { ...raw, ...clampToDisc(raw.x, raw.z, HALF - MODEL_BOUNDS[kind].r * len) }
      const y = Math.min(p.y, MAX_ALT_M) + MODEL_BOUNDS[kind].h * len
      const yaw = Math.round(trackToYaw(trk) * 180 / Math.PI)
      for (const v of V) {
        const r = rotY(yaw, v.map((c) => c * len))
        const w = [(p.x + r[0]) * s, GROUND_Y + (y + r[1]) * s, (p.z + r[2]) * s]
        const m = Math.max(Math.abs(w[0]), Math.abs(w[1]), Math.abs(w[2]))
        if (m > worst) { worst = m; worstAt = `${kind} s=${s} a=${acS} exag=${exag}` }
      }
      minLenMm[kind] = Math.min(minLenMm[kind] ?? 1e9, len * s * 1000)
      cases++
    }
}
console.log({ cases, worstAbsCoordM: +worst.toFixed(4), worstAt, limit: HALF, inside: worst <= HALF })
console.log('smallest on-table length (mm):', Object.fromEntries(Object.entries(minLenMm).map(([k, v]) => [k, +v.toFixed(1)])))
process.exit(worst <= HALF ? 0 : 1)
