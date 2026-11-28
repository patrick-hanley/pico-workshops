import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type Flight, type FlightSnapshot } from './types.ts'
import { nextDelay, onPollError, STALE_MS } from './flights.ts'

const fixture: Flight[] = [{ hex: 'fix001', callsign: 'FIX1', lat: 37.6, lon: -122.4, altFt: 0, onGround: true, groundSpeedKt: 0, trackDeg: 0, verticalRateFpm: 0 }]
const live: FlightSnapshot = { flights: [{ ...fixture[0], hex: 'live01' }], fetchedAt: 1_000, source: 'live' }

test('a brief failure keeps the last live traffic, flagged', () => {
  const s = onPollError(live, 1_000, 'adsb.lol HTTP 429', 6_000, fixture)
  assert.equal(s.source, 'live')
  assert.equal(s.flights[0].hex, 'live01')
  assert.equal(s.fetchedAt, 1_000, 'keeps the original timestamp so motion continues smoothly')
  assert.match(s.error!, /429.*5 s ago/)
})

test('old live data is kept and marked stale rather than replaced by the fixture', () => {
  const s = onPollError(live, 1_000, 'down', 1_000 + STALE_MS + 180_000, fixture)
  assert.equal(s.source, 'live')
  assert.match(s.error!, /4 min ago \(stale\)/)
})

test('falls back to the fixture only when live data never arrived', () => {
  assert.equal(onPollError(null, null, 'down', 5_000, fixture).source, 'fixture')
  const fromFixture: FlightSnapshot = { flights: fixture, fetchedAt: 0, source: 'fixture' }
  assert.equal(onPollError(fromFixture, null, 'down', 5_000, fixture).source, 'fixture')
})

test('backs off after failures, capped at 60 s', () => {
  assert.equal(nextDelay(5_000, 0), 5_000)
  assert.equal(nextDelay(5_000, 1), 10_000)
  assert.equal(nextDelay(5_000, 3), 40_000)
  assert.equal(nextDelay(5_000, 10), 60_000)
})
