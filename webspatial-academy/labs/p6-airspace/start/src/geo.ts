// Maps an airport's region (SFO unless an origin is given) onto a tabletop diorama. Pure functions,
// unit-tested in geo.test.ts.
// Diorama frame (before dioramaScale): metres, origin at the airport reference point on the table,
// x = east, y = up, z = south (so north points away from the viewer).

export const SFO = { lat: 37.619806, lon: -122.374821 }  // FAA reference point, 13 ft
export const REGION_RADIUS_NM = 30
export const REGION_RADIUS_M = REGION_RADIUS_NM * 1852
export const DIORAMA_WIDTH_M = 0.4                        // tabletop footprint at dioramaScale 1
export const COFFEE_CUP_SCALE = 0.15 / DIORAMA_WIDTH_M     // 0.375

// Metres in the diorama per metre in the real world.
export const MODEL_PER_WORLD = DIORAMA_WIDTH_M / (2 * REGION_RADIUS_M)

const EARTH_R = 6_371_000
const FT = 0.3048

export interface Vec3 { x: number; y: number; z: number }
export interface LatLon { lat: number; lon: number }

// Local east/north offset from `origin` in real metres (equirectangular; error < 0.1% over 60 nm).
// Longitude differences wrap, so an origin near the antimeridian still works.
export function toLocalMetres(lat: number, lon: number, origin: LatLon = SFO): { east: number; north: number } {
  const rad = Math.PI / 180
  const dLon = ((((lon - origin.lon) % 360) + 540) % 360) - 180
  const east = dLon * rad * EARTH_R * Math.cos(origin.lat * rad)
  const north = (lat - origin.lat) * rad * EARTH_R
  return { east, north }
}

// Diorama position in metres at dioramaScale 1, centred on `origin`.
export function toDiorama(lat: number, lon: number, altFt: number, altitudeExaggeration: number, origin: LatLon = SFO): Vec3 {
  const { east, north } = toLocalMetres(lat, lon, origin)
  return {
    x: east * MODEL_PER_WORLD,
    y: altFt * FT * MODEL_PER_WORLD * altitudeExaggeration,
    z: -north * MODEL_PER_WORLD,
  }
}

// Yaw in radians about +y so the aircraft's nose (built along -z, i.e. north) points along track.
// Track is clockwise from north; a positive yaw about +y turns -z toward -x (west), so negate.
export function trackToYaw(trackDeg: number): number {
  return -(trackDeg * Math.PI) / 180
}

export function inRegion(lat: number, lon: number, origin: LatLon = SFO): boolean {
  const { east, north } = toLocalMetres(lat, lon, origin)
  return Math.hypot(east, north) <= REGION_RADIUS_M
}

// Dead-reckon a position forward by dtSec along track at ground speed (for smooth motion between polls).
export function advance(lat: number, lon: number, trackDeg: number, groundSpeedKt: number, dtSec: number) {
  const d = groundSpeedKt * 0.514444 * dtSec
  const t = (trackDeg * Math.PI) / 180
  const rad = Math.PI / 180
  return {
    lat: lat + (d * Math.cos(t)) / EARTH_R / rad,
    lon: lon + (d * Math.sin(t)) / (EARTH_R * Math.cos(lat * rad)) / rad,
  }
}
