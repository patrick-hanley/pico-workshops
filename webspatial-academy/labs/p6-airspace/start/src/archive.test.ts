import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTarHeader } from '../archive.ts'

function header(name: string, size: number, type = '0') {
  const h = new Uint8Array(512)
  h.set(new TextEncoder().encode(name), 0)
  h.set(new TextEncoder().encode(size.toString(8).padStart(11, '0') + '\0'), 124)
  h[156] = type.charCodeAt(0)
  return h
}

test('parseTarHeader reads name, octal size and type', () => {
  assert.deepEqual(parseTarHeader(header('./heatmap/28.bin.ttf', 18128847)), { name: './heatmap/28.bin.ttf', size: 18128847, type: '0' })
  assert.deepEqual(parseTarHeader(header('./heatmap/', 0, '5')), { name: './heatmap/', size: 0, type: '5' })
})

test('parseTarHeader ends at the zero block and on short reads', () => {
  assert.equal(parseTarHeader(new Uint8Array(512)), null)
  assert.equal(parseTarHeader(new Uint8Array(100)), null)
})
