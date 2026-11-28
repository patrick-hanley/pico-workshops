// adsb.lol v2 -> Flight[]. Pure: no React, no DOM, no JSON imports (unit-tested in flights.test.ts).
import { type Flight, type FlightSnapshot } from './types.ts'
import { SFO, REGION_RADIUS_NM, advance, inRegion, type LatLon } from './geo.ts'

// Through the Vite dev-server proxy (api.adsb.lol sends no CORS header).
export const liveUrl = (origin: LatLon) => `/adsb/v2/point/${origin.lat}/${origin.lon}/${REGION_RADIUS_NM}`
export const LIVE_URL = liveUrl(SFO)

const FETCH_TIMEOUT_MS = 8000
const MAX_EXTRAPOLATE_SEC = 30

type Raw = Record<string, unknown>

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined

const str = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s.length ? s : undefined
}

function normalizeOne(a: Raw, origin: LatLon): Flight | null {
  const hex = str(a.hex)?.toLowerCase()
  const lat = num(a.lat)
  const lon = num(a.lon)
  if (!hex || lat === undefined || lon === undefined) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  if (!inRegion(lat, lon, origin)) return null

  const onGround = a.alt_baro === 'ground'
  const altFt = onGround ? 0 : Math.max(0, num(a.alt_baro) ?? num(a.alt_geom) ?? 0)

  return {
    hex,
    callsign: str(a.flight) ?? str(a.r) ?? hex,
    type: str(a.t),
    category: str(a.category),
    lat,
    lon,
    altFt,
    onGround,
    groundSpeedKt: num(a.gs) ?? 0,
    trackDeg: num(a.track) ?? 0,
    verticalRateFpm: onGround ? 0 : (num(a.baro_rate) ?? num(a.geom_rate) ?? 0),
  }
}

export function normalizeAdsb(json: unknown, origin: LatLon = SFO): Flight[] {
  if (!json || typeof json !== 'object') return []
  const ac = (json as { ac?: unknown }).ac
  if (!Array.isArray(ac)) return []
  const byHex = new Map<string, Flight>()
  for (const a of ac) {
    if (!a || typeof a !== 'object') continue
    const f = normalizeOne(a as Raw, origin)
    if (f && !byHex.has(f.hex)) byHex.set(f.hex, f)
  }
  return [...byHex.values()]
}

// Dead-reckon forward for smooth motion between polls.
export function extrapolate(f: Flight, dtSec: number): Flight {
  if (f.onGround || !(dtSec > 0)) return f
  const dt = Math.min(dtSec, MAX_EXTRAPOLATE_SEC)
  const { lat, lon } = advance(f.lat, f.lon, f.trackDeg, f.groundSpeedKt, dt)
  const altFt = Math.max(0, f.altFt + (f.verticalRateFpm * dt) / 60)
  return { ...f, lat, lon, altFt }
}

export async function fetchLiveFlights(signal?: AbortSignal, fetchImpl: typeof fetch = fetch, origin: LatLon = SFO): Promise<Flight[]> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const res = await fetchImpl(liveUrl(origin), { signal: combined, headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`adsb.lol HTTP ${res.status}`)
  const flights = normalizeAdsb(await res.json(), origin)
  if (flights.length === 0) throw new Error('adsb.lol returned no valid aircraft')
  return flights
}

// ---------- live feed policy (used by useFlightFeed) ----------

export const STALE_MS = 60_000
const MAX_BACKOFF_MS = 60_000

// What to show after a failed poll. Pure, exported for tests.
export function onPollError(last: FlightSnapshot | null, lastLiveAt: number | null, error: string, now: number, fixture: Flight[]): FlightSnapshot {
  // Any real traffic beats a sample from another day: keep the last live snapshot, flagged with its age.
  if (last?.source === 'live' && lastLiveAt !== null) {
    const age = Math.round((now - lastLiveAt) / 1000)
    const ageText = age < 120 ? `${age} s` : `${Math.round(age / 60)} min`
    const stale = now - lastLiveAt >= STALE_MS ? ' (stale)' : ''
    return { ...last, error: `${error} · showing traffic from ${ageText} ago${stale}` }
  }
  // Never had live data: fixture, timestamped "now" so extrapolation doesn't run it off the map.
  return { flights: fixture, fetchedAt: now, source: 'fixture', error }
}

// Next poll delay: normal interval after success, doubling (to 60 s) after consecutive failures.
export function nextDelay(intervalMs: number, failures: number): number {
  return failures === 0 ? intervalMs : Math.min(MAX_BACKOFF_MS, intervalMs * 2 ** failures)
}
