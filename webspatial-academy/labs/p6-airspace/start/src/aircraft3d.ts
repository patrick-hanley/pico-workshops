// Pure 3D sizing helpers for the diorama volume (no JSON imports, so node --test can load them).
import { KIND_SCALE, type AircraftKind } from './aircraftKind.ts'
// ---------- 3D sizing (the diorama volume) ----------

export const FUSELAGE_M = 0.008      // airliner fuselage length at aircraftScale 1, dioramaScale 1
export const WINGSPAN_M = 0.0075
export const MIN_FUSELAGE_M = 0.004  // never smaller than this on the table, even at coffee-cup size
// Radius of the circle that contains the whole aircraft footprint (wingtip and nose/tail corners).
export const FOOTPRINT_RADIUS_M = Math.hypot(WINGSPAN_M / 2, FUSELAGE_M / 2)

// Aircraft model scale inside the diorama root (which is itself scaled by dioramaScale). Aircraft
// shrink with the diorama only by sqrt(scale), and never below MIN_FUSELAGE_M in world size.
export function effectiveAircraftScale(aircraftScale: number, dioramaScale: number): number {
  const s = aircraftScale / Math.sqrt(dioramaScale)
  return Math.max(s, MIN_FUSELAGE_M / (FUSELAGE_M * dioramaScale))
}

// Keeps an aircraft's centre within `limit` of the diorama centre (horizontal), pulling it in radially.
export function clampToDisc(x: number, z: number, limit: number): { x: number; z: number } {
  const r = Math.hypot(x, z)
  if (r <= limit || r === 0) return { x, z }
  const k = limit / r
  return { x: x * k, z: z * k }
}

// ---------- per-kind models (public/models/<kind>.glb, made by tools/models/gen-aircraft.mjs) ----------

export const MODEL_KINDS = ['heavy', 'airliner', 'regional', 'bizjet', 'light', 'heli'] as const
export type ModelKind = (typeof MODEL_KINDS)[number]

// Each model is 1 unit long (nose to tail). r = radius of the circle holding its whole footprint
// (wingtips, rotor), h = half its height; both in model units. Checked against the GLB files in
// aircraft3d.test.ts, so regenerate the models and this table together.
export const MODEL_BOUNDS: Record<AircraftKind, { r: number; h: number }> = {
  heavy: { r: 0.666, h: 0.109 },
  airliner: { r: 0.691, h: 0.134 },
  regional: { r: 0.612, h: 0.098 },
  bizjet: { r: 0.722, h: 0.125 },
  light: { r: 0.833, h: 0.152 },
  heli: { r: 0.881, h: 0.159 },
  vehicle: { r: 0.54, h: 0.15 }, // drawn as a box 0.4 x 0.3 x 1
}

const MIN_ANY_M = 0.003 // even a Cessna or a baggage cart stays 3 mm long on the table

// Model length in the diorama root's units (world length = this x dioramaScale).
export function modelLength(kind: AircraftKind, aircraftScale: number, dioramaScale: number): number {
  const len = FUSELAGE_M * KIND_SCALE[kind] * effectiveAircraftScale(aircraftScale, dioramaScale)
  return Math.max(len, MIN_ANY_M / dioramaScale)
}
