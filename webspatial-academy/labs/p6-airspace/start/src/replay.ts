// Replay core: the recording line format, downsampling, and blending between recorded frames.
// Pure (no React, no DOM, no fs) so the recorder, the dev-server endpoint and the UI share it.
import { type Flight, type ReplayFrame } from './types.ts'

// One NDJSON line per frame. Flights are packed as arrays to keep ~3 MB per recorded hour.
// [hex, callsign, type, lat, lon, altFt, gs, track, vrate, onGround, category?]; category was added later,
// so older recordings have 10 fields.
type Packed = [string, string, string | null, number, number, number, number, number, number, 0 | 1, (string | null)?]

const r5 = (n: number) => Math.round(n * 1e5) / 1e5
const r1 = (n: number) => Math.round(n * 10) / 10

export function encodeFrame(frame: ReplayFrame): string {
  const f: Packed[] = frame.flights.map((a) => [
    a.hex, a.callsign, a.type ?? null, r5(a.lat), r5(a.lon), Math.round(a.altFt),
    r1(a.groundSpeedKt), r1(a.trackDeg), Math.round(a.verticalRateFpm), a.onGround ? 1 : 0, a.category ?? null,
  ])
  return JSON.stringify({ t: frame.t, f })
}

export function decodeFrame(line: string): ReplayFrame | null {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  return frameFromJson(raw)
}

// Multi-airport history (GET /history?airports=...) tags each line with the airport's ICAO code:
// {"ap":"KOAK","t":...,"f":[...]}. Untagged lines decode as SFO's.
export function encodeTaggedFrame(airport: string, frame: ReplayFrame): string {
  return tagLine(airport, encodeFrame(frame))
}

// Tags an already encoded frame line.
export const tagLine = (airport: string, line: string) => `{"ap":${JSON.stringify(airport)},${line.slice(1)}`

export function decodeTaggedFrame(line: string): { airport: string; frame: ReplayFrame } | null {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  const frame = frameFromJson(raw)
  if (!frame) return null
  const ap = (raw as { ap?: unknown }).ap
  return { airport: typeof ap === 'string' ? ap : 'KSFO', frame }
}

function frameFromJson(raw: unknown): ReplayFrame | null {
  const o = raw as { t?: unknown; f?: unknown }
  if (!o || typeof o.t !== 'number' || !Array.isArray(o.f)) return null
  const flights: Flight[] = []
  for (const p of o.f as Packed[]) {
    if (!Array.isArray(p) || p.length < 10) continue
    const [hex, callsign, type, lat, lon, altFt, groundSpeedKt, trackDeg, verticalRateFpm, g, category] = p
    flights.push({ hex, callsign, type: type ?? undefined, ...(category ? { category } : {}), lat, lon, altFt, groundSpeedKt, trackDeg, verticalRateFpm, onGround: g === 1 })
  }
  return { t: o.t, flights }
}

// Frames in [from, to], sorted, with no two closer than stepMs (also collapses duplicate recorders).
export function selectFrames(frames: ReplayFrame[], from: number, to: number, stepMs: number): ReplayFrame[] {
  const out: ReplayFrame[] = []
  for (const f of [...frames].sort((a, b) => a.t - b.t)) {
    if (f.t < from || f.t > to) continue
    if (out.length && f.t - out[out.length - 1].t < stepMs) continue
    out.push(f)
  }
  return out
}

// Index of the last frame with t <= time (binary search), or -1 before the first frame.
export function frameIndexAt(frames: ReplayFrame[], time: number): number {
  let lo = 0
  let hi = frames.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (frames[mid].t <= time) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k

// Shortest-way blend of two headings in degrees, result in [0, 360).
export function lerpAngle(a: number, b: number, k: number): number {
  const d = ((((b - a) % 360) + 540) % 360) - 180
  return (((a + d * k) % 360) + 360) % 360
}

// Traffic at an arbitrary time: blends each aircraft between the frames around `time`.
// Aircraft only in the earlier frame are shown until the next frame (then they have left);
// aircraft only in the later frame appear when it arrives. Gaps longer than maxGapMs are not blended.
export function flightsAt(frames: ReplayFrame[], time: number, maxGapMs = 60_000): Flight[] {
  const i = frameIndexAt(frames, time)
  if (i < 0) return []
  const a = frames[i]
  const b = frames[i + 1]
  if (!b || b.t - a.t > maxGapMs) return a.flights
  const k = (time - a.t) / (b.t - a.t)
  const next = new Map(b.flights.map((f) => [f.hex, f]))
  return a.flights.map((fa) => {
    const fb = next.get(fa.hex)
    if (!fb) return fa
    return {
      ...fa,
      lat: lerp(fa.lat, fb.lat, k),
      lon: lerp(fa.lon, fb.lon, k),
      altFt: lerp(fa.altFt, fb.altFt, k),
      groundSpeedKt: lerp(fa.groundSpeedKt, fb.groundSpeedKt, k),
      trackDeg: lerpAngle(fa.trackDeg, fb.trackDeg, k),
      onGround: k < 0.5 ? fa.onGround : fb.onGround,
    }
  })
}
