// Decodes adsb.lol (readsb/tar1090) heatmap slices into replay frames for the SFO region.
// A slice is https://adsb.lol/globe_history/YYYY/MM/DD/heatmap/NN.bin.ttf: 30 min of every aircraft on
// Earth, one snapshot per 10 s. Format (readsb globe_index.c handleHeatmap), 16-byte little-endian records
// {int32 hex, int32 lat, int32 lon, int16 alt, int16 gs}:
//   - a leading index table, then per 10 s a marker record: hex == 0x0e7f7c9d, time ms = lat<<32 | uint(lon)
//   - callsign record: lat & (1 << 30); bytes 8..15 are the 8-char callsign
//   - position record: hex & 0xffffff is the ICAO address (bit 0x1000000 = non-ICAO, shown with '~'),
//     lat/lon in 1e-6 deg, alt in 25 ft (-123 ground, -124 unknown), gs in 0.1 kt (-1 unknown)
// The heatmap has no track, vertical rate or aircraft type: track and rate are derived from successive
// positions; type stays unknown.
import { type Flight, type ReplayFrame } from './types.ts'
import { inRegion, toLocalMetres } from './geo.ts'

const MARKER = 0x0e7f7c9d
const CALLSIGN_BIT = 1 << 30
const MIN_MOVE_M = 90 // below this, keep the previous heading (GPS jitter on the ground)
const GROUND_HOLD_MS = 60_000 // parked aircraft report rarely; keep them visible between reports

// Slice number for a UTC time: two per hour, 00..47.
export function sliceOf(t: number): { day: string; slice: number; start: number; end: number } {
  const d = new Date(t)
  const day = d.toISOString().slice(0, 10)
  const slice = d.getUTCHours() * 2 + (d.getUTCMinutes() >= 30 ? 1 : 0)
  const start = Date.parse(`${day}T00:00:00Z`) + slice * 1_800_000
  return { day, slice, start, end: start + 1_800_000 }
}

export function sliceUrl(day: string, slice: number): string {
  const [y, m, dd] = day.split('-')
  return `https://adsb.lol/globe_history/${y}/${m}/${dd}/heatmap/${String(slice).padStart(2, '0')}.bin.ttf`
}

function bearingDeg(from: { lat: number; lon: number }, to: { lat: number; lon: number }): { deg: number; dist: number } {
  const a = toLocalMetres(from.lat, from.lon)
  const b = toLocalMetres(to.lat, to.lon)
  const de = b.east - a.east
  const dn = b.north - a.north
  return { deg: ((Math.atan2(de, dn) * 180) / Math.PI + 360) % 360, dist: Math.hypot(de, dn) }
}

// `bytes` must already be gunzipped. Returns frames in time order, region only.
export function decodeHeatmap(bytes: Uint8Array): ReplayFrame[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = Math.floor(bytes.byteLength / 16)
  const callsigns = new Map<string, string>()
  const raw: { t: number; hex: string; lat: number; lon: number; altFt: number; onGround: boolean; gs: number }[] = []
  let t: number | null = null
  const text = new TextDecoder('latin1')

  for (let k = 0; k < n; k++) {
    const o = k * 16
    const h = dv.getInt32(o, true)
    const lat = dv.getInt32(o + 4, true)
    const lon = dv.getInt32(o + 8, true)
    if (h === MARKER) {
      t = Number((BigInt(lat) << 32n) | BigInt(lon >>> 0))
      continue
    }
    if (t === null) continue // index table before the first marker
    const hu = h >>> 0
    const hex = (hu & 0x1000000 ? '~' : '') + (hu & 0xffffff).toString(16).padStart(6, '0')
    if (lat & CALLSIGN_BIT) {
      const cs = text.decode(bytes.subarray(o + 8, o + 16)).replace(/\0.*$/s, '').trim()
      if (cs) callsigns.set(hex, cs)
      continue
    }
    const la = lat / 1e6
    const lo = lon / 1e6
    if (!inRegion(la, lo)) continue
    const alt = dv.getInt16(o + 12, true)
    if (alt === -124) continue // unknown altitude: can't place it in 3D
    const gs = dv.getInt16(o + 14, true)
    raw.push({ t, hex, lat: la, lon: lo, altFt: alt === -123 ? 0 : Math.max(0, alt * 25), onGround: alt === -123, gs: gs === -1 ? 0 : gs / 10 })
  }

  raw.sort((a, b) => a.t - b.t)
  const prev = new Map<string, { t: number; lat: number; lon: number; altFt: number; track: number; rate: number }>()
  const frames = new Map<number, Flight[]>()
  for (const r of raw) {
    const p = prev.get(r.hex)
    let track = p?.track ?? 0
    let rate = 0
    if (p) {
      const { deg, dist } = bearingDeg(p, r)
      if (dist >= MIN_MOVE_M) track = deg
      const dt = (r.t - p.t) / 1000
      rate = r.onGround || dt <= 0 || dt > 60 ? 0 : ((r.altFt - p.altFt) / dt) * 60
      rate = 0.5 * rate + 0.5 * p.rate // smooth 25 ft altitude steps
    }
    prev.set(r.hex, { t: r.t, lat: r.lat, lon: r.lon, altFt: r.altFt, track, rate })
    const list = frames.get(r.t) ?? []
    list.push({
      hex: r.hex, callsign: callsigns.get(r.hex) ?? r.hex, lat: r.lat, lon: r.lon, altFt: r.altFt,
      onGround: r.onGround, groundSpeedKt: r.gs, trackDeg: track, verticalRateFpm: Math.round(rate),
    })
    frames.set(r.t, list)
  }
  // Callsigns arrive at least once a minute; backfill ones first seen after an aircraft's early positions.
  const out = [...frames.entries()].sort((a, b) => a[0] - b[0]).map(([ft, flights]) => ({ t: ft, flights }))
  for (const f of out) for (const a of f.flights) if (a.callsign === a.hex) a.callsign = callsigns.get(a.hex) ?? a.hex
  holdGroundTraffic(out)
  return out
}

// Aircraft on the ground appear in only some 10 s snapshots, so the ground count flickers. Carry each
// parked aircraft's last position forward into frames that miss it, for up to GROUND_HOLD_MS.
export function holdGroundTraffic(frames: ReplayFrame[]): void {
  const last = new Map<string, { t: number; f: Flight }>()
  for (const frame of frames) {
    const present = new Set(frame.flights.map((a) => a.hex))
    for (const [hex, seen] of last) {
      if (present.has(hex)) continue
      if (!seen.f.onGround || frame.t - seen.t > GROUND_HOLD_MS) last.delete(hex)
      else frame.flights.push(seen.f)
    }
    for (const a of frame.flights) if (!last.has(a.hex) || present.has(a.hex)) last.set(a.hex, { t: present.has(a.hex) ? frame.t : last.get(a.hex)!.t, f: a })
  }
}
