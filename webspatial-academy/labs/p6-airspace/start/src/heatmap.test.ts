import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeHeatmap, decodeHeatmapRegions, holdGroundTraffic, sliceOf, sliceUrl } from './heatmap.ts'
import { type Flight } from './types.ts'
import { inRegion } from './geo.ts'

test('sliceOf maps UTC times to half-hour slices', () => {
  const s = sliceOf(Date.parse('2026-09-25T02:45:10Z'))
  assert.equal(s.day, '2026-09-25')
  assert.equal(s.slice, 5)
  assert.equal(new Date(s.start).toISOString(), '2026-09-25T02:30:00.000Z')
  assert.equal(s.end - s.start, 1_800_000)
  assert.equal(sliceOf(Date.parse('2026-09-24T23:59:59Z')).slice, 47)
  assert.equal(sliceUrl('2026-09-25', 5), 'https://adsb.lol/globe_history/2026/09/25/heatmap/05.bin.ttf')
})

// Synthetic slice: index record, marker, callsign, two positions 10 s apart heading due east and climbing.
function record(hex: number, lat: number, lon: number, alt = 0, gs = 0, callsign?: string) {
  const b = new Uint8Array(16)
  const dv = new DataView(b.buffer)
  dv.setInt32(0, hex, true)
  dv.setInt32(4, lat, true)
  dv.setInt32(8, lon, true)
  if (callsign) b.set(new TextEncoder().encode(callsign.padEnd(8, '\0')), 8)
  else {
    dv.setInt16(12, alt, true)
    dv.setInt16(14, gs, true)
  }
  return b
}
const marker = (t: number) => record(0x0e7f7c9d, Number(BigInt(t) >> 32n), Number(BigInt(t) & 0xffffffffn) | 0, 10000)

test('decodeHeatmap decodes markers, callsigns, positions and derives track and climb', () => {
  const t0 = Date.parse('2026-09-25T02:30:00Z')
  const hex = 0xa1b2c3
  const parts = [
    record(1, 2, 3), // index table entry, ignored
    marker(t0),
    record(hex, 37_600_000, -122_400_000, 200, 2500), // 5000 ft, 250 kt
    record(hex, (1 << 30) | 1200, 0, 0, 0, 'UAL123'),
    record(0x123456, 10_000_000, 10_000_000, 400, 3000), // outside the region
    record(0x654321, 37_610_000, -122_380_000, -124, 0), // unknown altitude: dropped
    marker(t0 + 10_000),
    record(hex, 37_600_000, -122_390_000, 204, 2500), // ~880 m east, +100 ft
  ]
  const bytes = new Uint8Array(parts.length * 16)
  parts.forEach((p, i) => bytes.set(p, i * 16))
  const frames = decodeHeatmap(bytes)
  assert.equal(frames.length, 2)
  assert.equal(frames[0].t, t0)
  const [a0] = frames[0].flights
  const [a1] = frames[1].flights
  assert.equal(frames[0].flights.length, 1)
  assert.equal(a0.hex, 'a1b2c3')
  assert.equal(a0.callsign, 'UAL123')
  assert.equal(a0.altFt, 5000)
  assert.equal(a0.groundSpeedKt, 250)
  assert.ok(Math.abs(a1.trackDeg - 90) < 1, `track ${a1.trackDeg}`)
  assert.ok(a1.verticalRateFpm > 0, 'climbing')
})

test('decodeHeatmapRegions splits one slice between airports and gets headings right far from SFO', () => {
  const t0 = Date.parse('2026-09-25T02:30:00Z')
  const parts = [
    marker(t0),
    record(0x000001, 37_600_000, -122_400_000, 200, 2500), // near SFO (and within 30 nm of OAK)
    record(0x000002, 51_470_000, -460_000, 120, 2000), // at Heathrow
    record(0x000003, 10_000_000, 10_000_000, 400, 3000), // nowhere
    marker(t0 + 10_000),
    record(0x000001, 37_600_000, -122_390_000, 204, 2500),
    record(0x000002, 51_470_000, -440_000, 124, 2000), // ~1.4 km due east at 51.5 N
  ]
  const bytes = new Uint8Array(parts.length * 16)
  parts.forEach((p, i) => bytes.set(p, i * 16))
  const out = decodeHeatmapRegions(bytes, {
    KSFO: { lat: 37.619806, lon: -122.374821 },
    KOAK: { lat: 37.72008, lon: -122.22118 },
    EGLL: { lat: 51.47075, lon: -0.45991 },
  })
  const hexes = (k: string) => [...new Set(out[k].flatMap((f) => f.flights.map((a) => a.hex)))]
  assert.deepEqual(hexes('KSFO'), ['000001'])
  assert.deepEqual(hexes('KOAK'), ['000001'], 'an aircraft can belong to two nearby airports')
  assert.deepEqual(hexes('EGLL'), ['000002'])
  const lhr = out.EGLL[1].flights[0]
  assert.ok(Math.abs(lhr.trackDeg - 90) < 1, `track at LHR ${lhr.trackDeg}`)
  assert.equal(lhr.altFt, 124 * 25)
})

test('southern-hemisphere positions are positions, not callsign records', () => {
  const t0 = Date.parse('2026-09-25T02:30:00Z')
  const parts = [marker(t0), record(0x7c1234, -33_946_000, 151_177_000, 120, 1800)] // at Sydney
  const bytes = new Uint8Array(parts.length * 16)
  parts.forEach((p, i) => bytes.set(p, i * 16))
  const out = decodeHeatmapRegions(bytes, { YSSY: { lat: -33.94609, lon: 151.17722 } })
  assert.equal(out.YSSY[0]?.flights[0]?.hex, '7c1234')
})

// The real slice saved during research (15 MB); skipped when it is not on this machine.
const REAL = process.env.HEATMAP_SAMPLE ?? ''
test('decodeHeatmap on a real adsb.lol slice', { skip: !REAL || !existsSync(REAL) }, () => {
  let buf = readFileSync(REAL)
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf)
  const frames = decodeHeatmap(buf)
  const positions = frames.reduce((n, f) => n + f.flights.length, 0)
  const hexes = new Set(frames.flatMap((f) => f.flights.map((a) => a.hex)))
  assert.ok(frames.length >= 170 && frames.length <= 180, `frames ${frames.length}`)
  assert.ok(positions > 9000, `positions ${positions}`)
  assert.ok(hexes.size > 150, `aircraft ${hexes.size}`)
  assert.ok(frames.every((f) => f.flights.every((a) => inRegion(a.lat, a.lon))))
  const named = [...hexes].filter((h) => frames.some((f) => f.flights.some((a) => a.hex === h && a.callsign !== h)))
  assert.ok(named.length / hexes.size > 0.8, 'most aircraft have callsigns')
})

test('holdGroundTraffic keeps parked aircraft between reports, for up to 60 s', () => {
  const parked: Flight = { hex: 'park01', callsign: 'SWA1', lat: 37.61, lon: -122.38, altFt: 0, onGround: true, groundSpeedKt: 0, trackDeg: 0, verticalRateFpm: 0 }
  const flying: Flight = { ...parked, hex: 'fly001', onGround: false, altFt: 3000 }
  const frames = [0, 10, 20, 80, 90].map((s) => ({ t: s * 1000, flights: [] as Flight[] }))
  frames[0].flights.push(parked, flying)
  holdGroundTraffic(frames)
  const has = (i: number, hex: string) => frames[i].flights.some((a) => a.hex === hex)
  assert.ok(has(1, 'park01') && has(2, 'park01'), 'held while recent')
  assert.ok(!has(3, 'park01'), 'dropped after 60 s without a report')
  assert.ok(!has(1, 'fly001'), 'airborne aircraft are not held')
})
