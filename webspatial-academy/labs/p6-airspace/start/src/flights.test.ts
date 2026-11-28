import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { type Flight } from './types.ts'
import { normalizeAdsb, extrapolate, fetchLiveFlights, LIVE_URL } from './flights.ts'
import { SFO, toLocalMetres } from './geo.ts'

const sample = JSON.parse(readFileSync(new URL('./data/sfo-sample.json', import.meta.url), 'utf8'))

const base: Flight = {
  hex: 'abc123', callsign: 'TST1', type: 'B738', lat: SFO.lat, lon: SFO.lon,
  altFt: 5000, onGround: false, groundSpeedKt: 480, trackDeg: 90, verticalRateFpm: 1200,
}

test('normalizeAdsb on the real fixture', () => {
  const flights = normalizeAdsb(sample)
  assert.equal(flights.length, 97)
  assert.equal(flights.filter((f) => f.onGround).length, 70)
  assert.equal(new Set(flights.map((f) => f.hex)).size, flights.length)
  for (const f of flights) {
    assert.ok(Number.isFinite(f.lat) && Number.isFinite(f.lon), f.hex)
    assert.ok(Number.isFinite(f.altFt) && Number.isFinite(f.groundSpeedKt))
    assert.ok(Number.isFinite(f.trackDeg) && Number.isFinite(f.verticalRateFpm))
    assert.ok(f.callsign.length > 0)
    assert.equal(f.callsign, f.callsign.trim())
    if (f.onGround) assert.equal(f.altFt, 0)
  }
  const dal = flights.find((f) => f.hex === 'a13af4')!
  assert.equal(dal.callsign, 'DAL365')
  assert.equal(dal.type, 'B763')
  assert.equal(dal.altFt, 14250)
  assert.equal(dal.verticalRateFpm, -1856)
})

test('normalizeAdsb callsign fallback, defaults, region filter and dedupe', () => {
  const out = normalizeAdsb({ ac: [
    { hex: 'aaa001', flight: '  UAL1  ', lat: 37.7, lon: -122.3, alt_baro: 3000, gs: 200, track: 10, baro_rate: 500 },
    { hex: 'aaa001', flight: 'DUP', lat: 37.7, lon: -122.3, alt_baro: 3000 },
    { hex: 'aaa002', flight: '   ', r: 'N12345', lat: 37.6, lon: -122.4, alt_baro: 'ground' },
    { hex: 'aaa003', lat: 37.6, lon: -122.4, alt_baro: 1000 },
    { hex: 'aaa004', lat: 39.0, lon: -122.4, alt_baro: 30000 },       // ~83 nm north: outside
    { hex: 'aaa005', lat: '37.6', lon: -122.4 },                          // string lat
    { hex: 'aaa006', lon: -122.4 },                                       // missing lat
  ] })
  assert.deepEqual(out.map((f) => f.hex), ['aaa001', 'aaa002', 'aaa003'])
  assert.equal(out[0].callsign, 'UAL1')
  assert.equal(out[1].callsign, 'N12345')
  assert.equal(out[1].onGround, true)
  assert.equal(out[1].altFt, 0)
  assert.equal(out[2].callsign, 'aaa003')
  assert.equal(out[2].groundSpeedKt, 0)
  assert.equal(out[2].trackDeg, 0)
  assert.equal(out[2].verticalRateFpm, 0)
})

test('normalizeAdsb on malformed input returns []', () => {
  for (const bad of [null, undefined, {}, 42, 'x', { ac: null }, { ac: {} }, { ac: [null, 1, {}] },
    { ac: [{ hex: 'a', lon: -122.4 }] }]) {
    assert.deepEqual(normalizeAdsb(bad), [], JSON.stringify(bad))
  }
})

test('extrapolate dead-reckons position and altitude', () => {
  const f = extrapolate(base, 60 / 2) // 30 s (the cap)
  const { east, north } = toLocalMetres(f.lat, f.lon)
  const expectedM = 480 * 0.514444 * 30
  assert.ok(Math.abs(east - expectedM) < 1, `east ${east}`)
  assert.ok(Math.abs(north) < 1)
  assert.equal(f.altFt, 5000 + 600)
  assert.equal(base.lat, SFO.lat, 'input not mutated')
})

test('extrapolate caps dt at 30 s', () => {
  assert.deepEqual(extrapolate(base, 300), extrapolate(base, 30))
})

test('extrapolate leaves ground aircraft and dt <= 0 unchanged', () => {
  const g = { ...base, onGround: true, altFt: 0 }
  assert.equal(extrapolate(g, 10), g)
  assert.equal(extrapolate(base, 0), base)
  assert.equal(extrapolate(base, -5), base)
})

test('extrapolate clamps altitude at 0', () => {
  const f = extrapolate({ ...base, altFt: 100, verticalRateFpm: -3000 }, 20)
  assert.equal(f.altFt, 0)
})

const fakeFetch = (status: number, body: unknown, seen?: string[]) =>
  (async (url: string | URL | Request) => {
    seen?.push(String(url))
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

test('LIVE_URL is the proxied point query', () => {
  assert.equal(LIVE_URL, '/adsb/v2/point/37.619806/-122.374821/30')
})

test('fetchLiveFlights ok', async () => {
  const seen: string[] = []
  const flights = await fetchLiveFlights(undefined, fakeFetch(200, sample, seen))
  assert.equal(flights.length, 97)
  assert.deepEqual(seen, [LIVE_URL])
})

test('fetchLiveFlights throws on HTTP 500', async () => {
  await assert.rejects(fetchLiveFlights(undefined, fakeFetch(500, { error: 'x' })), /500/)
})

test('fetchLiveFlights throws on empty response', async () => {
  await assert.rejects(fetchLiveFlights(undefined, fakeFetch(200, { ac: [] })), /no valid aircraft/)
})

test('fetchLiveFlights honours an aborted signal', async () => {
  const ctrl = new AbortController()
  ctrl.abort()
  const abortAware = (async (_u: unknown, init?: RequestInit) => {
    init?.signal?.throwIfAborted()
    return new Response('{}')
  }) as typeof fetch
  await assert.rejects(fetchLiveFlights(ctrl.signal, abortAware))
})
