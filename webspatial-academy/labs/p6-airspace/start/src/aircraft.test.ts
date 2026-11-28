import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FOOTPRINT_RADIUS_M, FUSELAGE_M, MIN_FUSELAGE_M, clampToDisc, effectiveAircraftScale } from './aircraft3d.ts'

test('aircraft stay at least 4 mm long at every size setting', () => {
  for (const d of [0.375, 0.5, 0.7, 1]) {
    for (const a of [0.5, 1, 1.5, 4]) {
      const worldLength = FUSELAGE_M * effectiveAircraftScale(a, d) * d
      assert.ok(worldLength >= MIN_FUSELAGE_M - 1e-12, `d=${d} a=${a} -> ${worldLength}`)
    }
  }
  // Default settings at table size are unchanged by the floor.
  assert.equal(effectiveAircraftScale(1.5, 1), 1.5)
})

test('clampToDisc keeps wingtips inside the 0.4 m volume', () => {
  const HALF = 0.2
  for (const a of [0.5, 1.5, 4]) {
    const halfSpan = FOOTPRINT_RADIUS_M * effectiveAircraftScale(a, 1)
    const p = clampToDisc(0.234, 0.05, HALF - halfSpan)
    assert.ok(Math.hypot(p.x, p.z) + halfSpan <= HALF + 1e-12)
    assert.ok(Math.abs(Math.atan2(p.z, p.x) - Math.atan2(0.05, 0.234)) < 1e-12, 'direction preserved')
  }
  assert.deepEqual(clampToDisc(0.1, 0, 0.19), { x: 0.1, z: 0 })
})

import { readFileSync } from 'node:fs'
import { MODEL_BOUNDS, MODEL_KINDS, modelLength } from './aircraft3d.ts'

// Reads POSITION min/max straight from a GLB's JSON chunk.
function glbBounds(file: string) {
  const b = readFileSync(file)
  const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'))
  const pos = json.accessors[json.meshes[0].primitives[0].attributes.POSITION]
  return { min: pos.min as number[], max: pos.max as number[] }
}

test('MODEL_BOUNDS matches the model files and each model is 1 unit long', () => {
  for (const kind of MODEL_KINDS) {
    const { min, max } = glbBounds(new URL(`../public/models/${kind}.glb`, import.meta.url).pathname)
    const len = max[2] - min[2]
    assert.ok(len >= 1 - 1e-6 && len < 1.4, `${kind} length ${len}`)
    const r = Math.hypot(Math.max(-min[0], max[0]), Math.max(-min[2], max[2]))
    const h = Math.max(-min[1], max[1])
    assert.ok(MODEL_BOUNDS[kind].r >= r - 1e-3, `${kind} r ${MODEL_BOUNDS[kind].r} < ${r}`)
    assert.ok(MODEL_BOUNDS[kind].h >= h - 1e-3, `${kind} h ${MODEL_BOUNDS[kind].h} < ${h}`)
  }
})

test('every kind stays at least 3 mm long, widebodies are the biggest', () => {
  for (const d of [0.375, 1]) for (const a of [0.5, 4]) for (const k of [...MODEL_KINDS, 'vehicle' as const]) {
    assert.ok(modelLength(k, a, d) * d >= 0.003 - 1e-12, `${k} d=${d} a=${a}`)
  }
  assert.ok(modelLength('heavy', 1.5, 1) > modelLength('airliner', 1.5, 1))
  assert.ok(modelLength('airliner', 1.5, 1) > modelLength('light', 1.5, 1))
})
