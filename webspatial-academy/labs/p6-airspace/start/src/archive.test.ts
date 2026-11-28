import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findHeatmap, isTarHeader, parseTarHeader } from '../archive.ts'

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

// A real ustar header: magic and checksum, so isTarHeader accepts it.
function ustar(name: string, size: number, type = '0') {
  const h = header(name, size, type)
  h.set(new TextEncoder().encode('ustar\0' + '00'), 257)
  h.fill(32, 148, 156)
  const sum = h.reduce((a, b) => a + b, 0)
  h.set(new TextEncoder().encode(sum.toString(8).padStart(6, '0') + '\0 '), 148)
  return h
}

// An in-memory tar: entries in order, each body filled with a byte that isn't a header.
function tar(entries: { name: string; size: number; type?: string }[]) {
  const blocks: Uint8Array[] = []
  const where: Record<string, number> = {}
  let off = 0
  for (const e of entries) {
    blocks.push(ustar(e.name, e.size, e.type))
    where[e.name] = off + 512
    const body = new Uint8Array(Math.ceil(e.size / 512) * 512).fill(0x5a)
    blocks.push(body)
    off += 512 + body.length
  }
  blocks.push(new Uint8Array(1024))
  const all = new Uint8Array(off + 1024)
  let at = 0
  for (const b of blocks) { all.set(b, at); at += b.length }
  return { bytes: all, where }
}

const heatmap = () => [{ name: './heatmap/', size: 0, type: '5' }, ...Array.from({ length: 48 }, (_, i) => ({ name: `./heatmap/${String((i * 7) % 48).padStart(2, '0')}.bin.ttf`, size: 300_000 + i * 1000 }))]
const traces = (n: number) => [{ name: './traces/', size: 0, type: '5' }, ...Array.from({ length: n }, (_, i) => ({ name: `./traces/${(i % 256).toString(16).padStart(2, '0')}/trace_full_${i}.json`, size: 2000 + ((i * 7919) % 60_000) }))]

async function check(entries: { name: string; size: number; type?: string }[]) {
  const t = tar(entries)
  let reads = 0
  const slices = await findHeatmap(async (o, l) => { reads += l; return t.bytes.subarray(o, o + l) }, t.bytes.length)
  assert.equal(Object.keys(slices).length, 48)
  for (const [k, ref] of Object.entries(slices)) assert.equal(ref.offset, t.where[`./heatmap/${String(k).padStart(2, '0')}.bin.ttf`])
  return { reads, size: t.bytes.length }
}

test('isTarHeader wants the magic and a matching checksum', () => {
  assert.ok(isTarHeader(ustar('./README.txt', 10)))
  const bad = ustar('./README.txt', 10)
  bad[0] ^= 1
  assert.ok(!isTarHeader(bad))
  assert.ok(!isTarHeader(header('./README.txt', 10)))
})

test('findHeatmap: heatmap first (most days)', async () => {
  await check([{ name: './', size: 0, type: '5' }, { name: './README.txt', size: 2745 }, ...heatmap(), ...traces(500)])
})

test('findHeatmap: heatmap after a long run of traces, read without fetching the traces', async () => {
  const { reads, size } = await check([{ name: './', size: 0, type: '5' }, { name: './README.txt', size: 2745 }, ...traces(4000), ...heatmap()])
  assert.ok(size > 100e6, `tar is ${size}`)
  assert.ok(reads < size / 2, `read ${reads} of ${size}`)
})
