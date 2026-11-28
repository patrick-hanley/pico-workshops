import { test } from 'node:test'
import assert from 'node:assert/strict'
import { footprintOf, groundPoints } from './footprint.ts'
import type { Flight, ReplayFrame } from './types.ts'

const origin = { lat: 37.6, lon: -122.4 }
const M_PER_DEG = 111_320
const at = (east: number, north: number, onGround = true): Flight => ({
  hex: `${east},${north}`, callsign: '', lat: origin.lat + north / M_PER_DEG, lon: origin.lon + east / (M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180)),
  altFt: onGround ? 0 : 3000, onGround, groundSpeedKt: 0, trackDeg: 0, verticalRateFpm: 0,
} as Flight)

test('the footprint is centred on the ground traffic, not the reference point, and holds nearly all of it', () => {
  const flights: Flight[] = []
  for (let i = 0; i < 200; i++) { const a = (i / 200) * 2 * Math.PI, r = 300 + (i % 10) * 150; flights.push(at(-800 + r * Math.cos(a), 400 + r * Math.sin(a))) }
  flights.push(at(5000, 5000, false)) // airborne: ignored
  flights.push(at(20_000, 0))         // a far-off ground report: ignored
  const fp = footprintOf(groundPoints([{ t: 0, flights }] as ReplayFrame[], origin))
  assert.ok(Math.abs(fp.east + 800) < 120 && Math.abs(fp.north - 400) < 120, `centre ${fp.east},${fp.north}`)
  assert.ok(fp.radius > 1500 && fp.radius < 1700, `radius ${fp.radius}`)
  assert.equal(fp.samples, 200)
})

test('too little ground traffic gives a default, centred on the reference point', () => {
  const fp = footprintOf(groundPoints([{ t: 0, flights: [at(100, 100)] }] as ReplayFrame[], origin))
  assert.deepEqual(fp, { east: 0, north: 0, radius: 1800, samples: 0 })
})
