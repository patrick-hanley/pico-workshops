import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type Flight, type ReplayFrame } from './types.ts'
import { encodeFrame, decodeFrame, selectFrames, frameIndexAt, lerpAngle, flightsAt, encodeTaggedFrame, decodeTaggedFrame, tagLine } from './replay.ts'

const plane = (over: Partial<Flight> = {}): Flight => ({
  hex: 'abc123', callsign: 'UAL1', type: 'B738', lat: 37.6, lon: -122.4, altFt: 5000,
  onGround: false, groundSpeedKt: 250, trackDeg: 90, verticalRateFpm: -800, ...over,
})

test('encode/decode round-trips a frame', () => {
  const frame: ReplayFrame = { t: 1_000, flights: [plane(), plane({ hex: 'def456', type: undefined, onGround: true, altFt: 0 })] }
  const back = decodeFrame(encodeFrame(frame))
  assert.ok(back)
  assert.equal(back.t, 1_000)
  assert.equal(back.flights.length, 2)
  assert.deepEqual(back.flights[0], plane())
  assert.equal(back.flights[1].type, undefined)
  assert.equal(back.flights[1].onGround, true)
})

test('category round-trips, and older 10-field recordings still decode', () => {
  const back = decodeFrame(encodeFrame({ t: 1, flights: [plane({ category: 'A3' })] }))!
  assert.equal(back.flights[0].category, 'A3')
  const old = decodeFrame('{"t":2,"f":[["abc123","UAL1","B738",37.6,-122.4,5000,250,90,-800,0]]}')!
  assert.equal(old.flights[0].category, undefined)
  assert.equal(old.flights[0].type, 'B738')
})

test('decodeFrame rejects garbage', () => {
  assert.equal(decodeFrame('not json'), null)
  assert.equal(decodeFrame('{"t":"x","f":[]}'), null)
  assert.deepEqual(decodeFrame('{"t":5,"f":[["short"]]}'), { t: 5, flights: [] })
})

test('selectFrames sorts, windows and downsamples', () => {
  const frames = [30, 0, 10, 12, 20, 50].map((s) => ({ t: s * 1000, flights: [] }))
  const out = selectFrames(frames, 5_000, 40_000, 10_000).map((f) => f.t / 1000)
  assert.deepEqual(out, [10, 20, 30])
})

test('frameIndexAt finds the frame at or before a time', () => {
  const frames = [0, 10, 20].map((s) => ({ t: s * 1000, flights: [] }))
  assert.equal(frameIndexAt(frames, -1), -1)
  assert.equal(frameIndexAt(frames, 0), 0)
  assert.equal(frameIndexAt(frames, 15_000), 1)
  assert.equal(frameIndexAt(frames, 99_000), 2)
})

test('lerpAngle takes the short way round', () => {
  assert.equal(lerpAngle(350, 10, 0.5), 0)
  assert.equal(lerpAngle(10, 350, 0.25), 5)
  assert.equal(lerpAngle(90, 270, 0), 90)
})

test('flightsAt blends positions and handles arrivals and departures', () => {
  const frames: ReplayFrame[] = [
    { t: 0, flights: [plane({ lat: 37.0, altFt: 1000 }), plane({ hex: 'gone01' })] },
    { t: 10_000, flights: [plane({ lat: 38.0, altFt: 3000 }), plane({ hex: 'new001' })] },
  ]
  const mid = flightsAt(frames, 5_000)
  const a = mid.find((f) => f.hex === 'abc123')!
  assert.ok(Math.abs(a.lat - 37.5) < 1e-9)
  assert.equal(a.altFt, 2000)
  assert.ok(mid.some((f) => f.hex === 'gone01'), 'departing aircraft shown until next frame')
  assert.ok(!mid.some((f) => f.hex === 'new001'), 'arriving aircraft not shown early')
  assert.ok(flightsAt(frames, 10_000).some((f) => f.hex === 'new001'))
  assert.deepEqual(flightsAt(frames, -5), [])
})

test('flightsAt does not blend across a recording gap', () => {
  const frames: ReplayFrame[] = [
    { t: 0, flights: [plane({ lat: 37.0 })] },
    { t: 600_000, flights: [plane({ lat: 38.0 })] },
  ]
  assert.equal(flightsAt(frames, 300_000)[0].lat, 37.0)
})

test('tagged frames carry their airport; untagged lines read as SFO', () => {
  const frame = { t: 5, flights: [] }
  const line = encodeTaggedFrame('KOAK', frame)
  assert.deepEqual(decodeTaggedFrame(line), { airport: 'KOAK', frame })
  assert.equal(tagLine('EGLL', encodeFrame(frame)), encodeTaggedFrame('EGLL', frame))
  assert.equal(decodeTaggedFrame(encodeFrame(frame))?.airport, 'KSFO')
  assert.deepEqual(decodeFrame(line), frame, 'the plain decoder ignores the tag')
  assert.equal(decodeTaggedFrame('nope'), null)
})
