import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cupView } from './photoCal.ts'

test('level circle seen from 30 degrees: b/a = sin(30deg)', () => {
  const v = cupView({ x: 100, y: 300 }, { x: 300, y: 300 }, { x: 200, y: 350 })!
  assert.equal(v.cx, 200)
  assert.equal(v.cy, 300)
  assert.equal(v.a, 100)
  assert.ok(Math.abs(v.elev - Math.asin(0.5)) < 1e-9)
  assert.ok(Math.abs(v.roll) < 1e-9)
})

test('tilted long axis gives the roll and measures b across it', () => {
  const v = cupView({ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 40, y: 60 })!
  assert.ok(Math.abs(v.roll - Math.PI / 4) < 1e-9)
  // centre (50,50); p3 offset (-10,10) is perpendicular to the axis, length 14.14; a = 70.71
  assert.ok(Math.abs(v.b - 70.71 * Math.sin(Math.asin(14.142 / 70.711))) < 0.05)
})

test('degenerate clicks are rejected; extreme angles are clamped', () => {
  assert.equal(cupView({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 50 }), null)
  assert.equal(cupView({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }), null)
  const flat = cupView({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 1.5 })!
  assert.ok(flat.elev >= (8 * Math.PI) / 180 - 1e-9)
  const top = cupView({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 80 })!
  assert.ok(top.elev <= (88 * Math.PI) / 180 + 1e-9)
})
