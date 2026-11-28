// Pure helpers shared by the flat map (SVG) and the 3D diorama, so both views agree.
import type { Flight, FlightSnapshot } from './types'
import { DIORAMA_WIDTH_M, toDiorama, toLocalMetres, type Vec3 } from './geo'
import { extrapolate } from './flights'
import coastline from './data/sfbay-coastline.json'

// ---------- altitude bands ----------

export interface AltBand {
  id: string
  label: string
  maxFt: number // upper bound, exclusive
  color: string
}

export const ALT_BANDS: AltBand[] = [
  { id: 'gnd', label: 'Ground', maxFt: 1, color: '#9aa3ad' },
  { id: 'b0', label: '< 5k ft', maxFt: 5_000, color: '#b8f000' },
  { id: 'b1', label: '5–10k', maxFt: 10_000, color: '#ffd23f' },
  { id: 'b2', label: '10–20k', maxFt: 20_000, color: '#ff8a3d' },
  { id: 'b3', label: '20–30k', maxFt: 30_000, color: '#ff4fa3' },
  { id: 'b4', label: '30k+', maxFt: Infinity, color: '#5ab0ff' },
]

export const SELECTED_COLOR = '#ffffff'

export function altBand(f: Flight): AltBand {
  if (f.onGround) return ALT_BANDS[0]
  // Airborne at 0 ft (e.g. a helicopter reporting no altitude) is still airborne: lowest air band.
  return ALT_BANDS.find((b) => b.id !== 'gnd' && f.altFt < b.maxFt) ?? ALT_BANDS[ALT_BANDS.length - 1]
}

// ---------- flights ----------

export function visibleFlights(flights: Flight[], showGround: boolean): Flight[] {
  return showGround ? flights : flights.filter((f) => !f.onGround)
}

/** Dead-reckon every flight in a snapshot to `now` (epoch ms). */
export function flightsAt(snapshot: FlightSnapshot, now: number): Flight[] {
  const dt = snapshotDt(snapshot, now)
  return snapshot.flights.map((f) => extrapolate(f, dt))
}

const M_PER_NM = 1852
export function distanceNm(f: Flight): number {
  const { east, north } = toLocalMetres(f.lat, f.lon)
  return Math.hypot(east, north) / M_PER_NM
}

export function sortByDistance(flights: Flight[]): Flight[] {
  return flights
    .map((f) => ({ f, d: distanceNm(f) }))
    .sort((a, b) => a.d - b.d)
    .map((x) => x.f)
}

// ---------- fixed map features ----------

export interface LatLon {
  lat: number
  lon: number
}

export interface Runway {
  name: string
  a: LatLon
  b: LatLon
}

export const RUNWAYS: Runway[] = [
  { name: '10L/28R', a: { lat: 37.628742, lon: -122.39341 }, b: { lat: 37.613538, lon: -122.35716 } },
  { name: '10R/28L', a: { lat: 37.626298, lon: -122.393124 }, b: { lat: 37.61172, lon: -122.358367 } },
  { name: '1L/19R', a: { lat: 37.607898, lon: -122.38295 }, b: { lat: 37.626476, lon: -122.37063 } },
  { name: '1R/19L', a: { lat: 37.606333, lon: -122.381061 }, b: { lat: 37.627346, lon: -122.367124 } },
]

export const AIRPORTS = [
  { code: 'OAK', lat: 37.720085, lon: -122.221184 },
  { code: 'SJC', lat: 37.362452, lon: -121.929188 },
]

/** Diorama-plane point (y = 0) for a lat/lon, in metres at dioramaScale 1. */
export function groundPoint(p: LatLon): Vec3 {
  return toDiorama(p.lat, p.lon, 0, 1)
}

export interface Segment {
  a: Vec3
  b: Vec3
}

/** Runway as a diorama segment plus its length and yaw about +y in DEGREES (box long axis = z). */
export function runwayBox(r: Runway) {
  const a = groundPoint(r.a)
  const b = groundPoint(r.b)
  const dx = b.x - a.x
  const dz = b.z - a.z
  return {
    center: { x: (a.x + b.x) / 2, y: 0, z: (a.z + b.z) / 2 },
    length: Math.hypot(dx, dz),
    // Rotating (0,0,1) by +θ about y gives (sin θ, 0, cos θ); solve for the segment direction.
    yawDeg: (Math.atan2(dx, dz) * 180) / Math.PI,
  }
}

type Coastline = { features: { geometry: { coordinates: number[][][] } }[] }

const R = DIORAMA_WIDTH_M / 2
const inside = (p: Vec3) => Math.hypot(p.x, p.z) <= R

/** Shoreline polylines in diorama metres (y = 0), clipped to the 30 nm circle. */
export const SHORELINE: Vec3[][] = (() => {
  const out: Vec3[][] = []
  for (const feat of (coastline as unknown as Coastline).features) {
    for (const line of feat.geometry.coordinates) {
      let cur: Vec3[] = []
      for (const [lon, lat] of line) {
        const p = groundPoint({ lat, lon })
        if (inside(p)) cur.push(p)
        else if (cur.length) {
          if (cur.length > 1) out.push(cur)
          cur = []
        }
      }
      if (cur.length > 1) out.push(cur)
    }
  }
  return out
})()

/** Shoreline decimated into segments at least `minLen` metres long (fewer 3D entities). */
export function shorelineSegments(minLen = 0.004): Segment[] {
  const segs: Segment[] = []
  for (const line of SHORELINE) {
    let a = line[0]
    for (let i = 1; i < line.length; i++) {
      const b = line[i]
      const last = i === line.length - 1
      if (Math.hypot(b.x - a.x, b.z - a.z) >= minLen || last) {
        segs.push({ a, b })
        a = b
      }
    }
  }
  return segs
}

// ---------- formatting ----------

export const footprintCm = (dioramaScale: number) => Math.round(DIORAMA_WIDTH_M * 100 * dioramaScale)

export function sizeLabel(dioramaScale: number): string {
  const cm = footprintCm(dioramaScale)
  if (cm <= 15) return `${cm} cm · coffee cup`
  if (cm >= 40) return `${cm} cm · table`
  return `${cm} cm`
}

export const fmtAlt = (f: Flight) => (f.onGround ? 'GND' : `${Math.round(f.altFt).toLocaleString('en-US')} ft`)
export const fmtSpeed = (f: Flight) => `${Math.round(f.groundSpeedKt)} kt`

// Seconds to dead-reckon a snapshot forward to `now`, sped up (or frozen) during replay.
export function snapshotDt(snapshot: FlightSnapshot, now: number): number {
  return (Math.max(0, now - snapshot.fetchedAt) / 1000) * (snapshot.timeScale ?? 1)
}

