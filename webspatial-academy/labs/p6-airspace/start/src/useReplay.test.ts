import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceReplay } from './useReplay.ts'

const frames = [0, 10, 20, 300, 310].map((s) => ({ t: s * 1000, flights: [] }))

test('advanceReplay moves forward within the recording', () => {
  assert.equal(advanceReplay(frames, 0, 5_000), 5_000)
})

test('advanceReplay jumps over a gap instead of freezing in it', () => {
  // 20 s -> 300 s is a 280 s gap: landing inside it skips to the frame after it.
  assert.equal(advanceReplay(frames, 18_000, 12_000), 300_000)
})

test('advanceReplay clamps to the end, then reports the end', () => {
  assert.equal(advanceReplay(frames, 305_000, 60_000), 310_000)
  assert.equal(advanceReplay(frames, 310_000, 1_000), null)
  assert.equal(advanceReplay([], 0, 1_000), null)
})
