import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SFO, REGION_RADIUS_M, DIORAMA_WIDTH_M, MODEL_PER_WORLD,
  toDiorama, toLocalMetres, trackToYaw, inRegion, advance,
} from './geo.ts'

const OAK = { lat: 37.721278, lon: -122.220722 }
const near = (a: number, b: number, tol: number, msg?: string) =>
  assert.ok(Math.abs(a - b) <= tol, msg ?? `${a} not within ${tol} of ${b}`)

// Independent great-circle distance for cross-checking.
function haversineM(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

test('SFO maps to the diorama origin', () => {
  const p = toDiorama(SFO.lat, SFO.lon, 0, 6)
  near(p.x, 0, 1e-9); near(p.y, 0, 1e-9); near(p.z, 0, 1e-9)
})

test('OAK lies north-east of SFO at ~17.3 km', () => {
  const p = toDiorama(OAK.lat, OAK.lon, 0, 1)
  assert.ok(p.x > 0, 'east => x > 0')
  assert.ok(p.z < 0, 'north => z < 0')
  const realM = Math.hypot(p.x, p.z) / MODEL_PER_WORLD
  const ref = haversineM(SFO.lat, SFO.lon, OAK.lat, OAK.lon)
  near(ref, 17_300, 17_300 * 0.03, `haversine SFO-OAK = ${ref}`)
  near(realM, ref, ref * 0.03, `diorama SFO-OAK = ${realM} m vs ${ref} m`)
})

test('region edge (30 nm) maps to |x| = 0.2 m', () => {
  assert.equal(DIORAMA_WIDTH_M / 2, 0.2)
  // Walk 30 nm due east / west using the same projection.
  const dLon = REGION_RADIUS_M / (6_371_000 * Math.cos((SFO.lat * Math.PI) / 180)) * (180 / Math.PI)
  near(toDiorama(SFO.lat, SFO.lon + dLon, 0, 1).x, 0.2, 1e-6)
  near(toDiorama(SFO.lat, SFO.lon - dLon, 0, 1).x, -0.2, 1e-6)
  assert.ok(inRegion(SFO.lat, SFO.lon + dLon * 0.999))
  assert.ok(!inRegion(SFO.lat, SFO.lon + dLon * 1.01))
  assert.ok(inRegion(OAK.lat, OAK.lon))
})

test('altitude 10,000 ft at exaggeration 6', () => {
  const y = toDiorama(SFO.lat, SFO.lon, 10_000, 6).y
  const expected = 10_000 * 0.3048 * (0.4 / (2 * 30 * 1852)) * 6 // ≈ 0.0658 m
  near(y, expected, 1e-9)
  near(y, 0.0658, 0.0001)
  near(toDiorama(SFO.lat, SFO.lon, 10_000, 1).y * 6, y, 1e-12)
})

test('trackToYaw(90) turns the -z nose to face east (+x)', () => {
  const yaw = trackToYaw(90)
  near(yaw, -Math.PI / 2, 1e-12)
  // Rotate nose (0,0,-1) about +y by yaw: x' = -sin(yaw), z' = -cos(yaw)
  near(-Math.sin(yaw), 1, 1e-12)
  near(-Math.cos(yaw), 0, 1e-12)
  // track 0 keeps nose north (-z)
  near(-Math.cos(trackToYaw(0)), -1, 1e-12)
})

test('advance 1 min at 480 kt east moves ≈ 8 nm', () => {
  const p = advance(SFO.lat, SFO.lon, 90, 480, 60)
  const { east, north } = toLocalMetres(p.lat, p.lon)
  near(east / 1852, 8, 0.01)
  near(north, 0, 1)
  const q = advance(SFO.lat, SFO.lon, 0, 480, 60)
  near(toLocalMetres(q.lat, q.lon).north / 1852, 8, 0.01)
})

test('an origin other than SFO centres the diorama on that airport', () => {
  const JFK = { lat: 40.63945, lon: -73.77932 }
  const p = toDiorama(JFK.lat, JFK.lon, 0, 6, JFK)
  near(p.x, 0, 1e-9); near(p.z, 0, 1e-9)
  // LGA is ~17.6 km north-west of JFK
  const lga = toDiorama(40.77724, -73.87261, 0, 1, JFK)
  assert.ok(lga.x < 0 && lga.z < 0, 'north-west')
  near(Math.hypot(lga.x, lga.z) / MODEL_PER_WORLD, haversineM(JFK.lat, JFK.lon, 40.77724, -73.87261), 400)
  assert.ok(inRegion(40.77724, -73.87261, JFK))
  assert.ok(!inRegion(SFO.lat, SFO.lon, JFK))
})

test('longitude differences wrap across the antimeridian', () => {
  const origin = { lat: -17.75539, lon: 177.44337 } // Nadi, Fiji
  const east = toLocalMetres(-17.75539, -179.9, origin).east
  assert.ok(east > 0 && east < 300_000, `east ${east}`)
})
