// adsb.lol's daily archive on GitHub: every finished UTC day is published (about 3-4 h after midnight UTC)
// as a release of github.com/adsblol/globe_history_<year>, one tar split into ~2 GB parts (.tar.aa, .tar.ab).
// Somewhere in it are that day's 48 heatmap slices (heatmap/00.bin.ttf .. 47.bin.ttf, ~17 MB each), the
// same format adsb.lol serves live. Where they sit changes from day to day: some days they are among the
// first entries, other days they come after ~2.6 GB of per-aircraft traces. We never download the whole
// tar. We read the first headers; if the heatmap isn't there, we sample the tar at a few dozen points to
// find where it starts, then walk its headers from there with small range requests.
// Server side only (used by history.ts). Data: adsb.lol, ODbL.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { USER_AGENT } from './recorder.ts'

export interface SliceRef { offset: number; size: number } // offset into the whole tar (all parts joined)
interface Part { url: string; size: number }
type Index = { parts: Part[]; slices: Record<number, SliceRef> }
// One read of the whole tar, across part boundaries.
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>

const TAG = (day: string) => `v${day.replaceAll('-', '.')}-planes-readsb-prod-0`
const SUFFIXES = ['aa', 'ab', 'ac', 'ad', 'ae', 'af']
const releaseUrl = (day: string, file: string) =>
  `https://github.com/adsblol/globe_history_${day.slice(0, 4)}/releases/download/${TAG(day)}/${file}`

// GitHub answers a release download with a redirect to a signed URL that lasts a few minutes; range
// requests go to that URL. Cache it briefly per asset.
const signed = new Map<string, { url: string; until: number }>()
async function resolve(url: string): Promise<string | null> {
  const hit = signed.get(url)
  if (hit && hit.until > Date.now()) return hit.url
  const res = await fetch(url, { method: 'HEAD', redirect: 'manual', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) })
  if (res.status === 404) return null
  const loc = res.headers.get('location')
  const out = res.status >= 300 && res.status < 400 && loc ? loc : res.ok ? url : null
  if (!out) throw new Error(`GitHub archive: HTTP ${res.status}`)
  signed.set(url, { url: out, until: Date.now() + 3 * 60_000 })
  return out
}

// bytes [start, start + length) of one asset; also returns the asset's total size (from Content-Range).
async function range(url: string, start: number, length: number): Promise<{ bytes: Uint8Array; total: number }> {
  const direct = await resolve(url)
  if (!direct) throw new Error('GitHub archive: asset disappeared')
  const res = await fetch(direct, { headers: { range: `bytes=${start}-${start + length - 1}`, 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) })
  if (res.status === 416) return { bytes: new Uint8Array(0), total: Number(/\/(\d+)/.exec(res.headers.get('content-range') ?? '')?.[1] ?? start) }
  if (res.status !== 206 && res.status !== 200) throw new Error(`GitHub archive: HTTP ${res.status}`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (res.status === 200) return { bytes: buf.subarray(start, start + length), total: buf.length }
  return { bytes: buf, total: Number(/\/(\d+)/.exec(res.headers.get('content-range') ?? '')?.[1] ?? NaN) }
}

// The day's parts and their sizes, or null if the day isn't published (yet).
async function partsOf(day: string): Promise<Part[] | null> {
  const parts: Part[] = []
  for (const s of SUFFIXES) {
    const url = releaseUrl(day, `${TAG(day)}.tar.${s}`)
    if (!(await resolve(url))) break
    parts.push({ url, size: (await range(url, 0, 1)).total })
  }
  if (!parts.length) { // an unsplit day
    const url = releaseUrl(day, `${TAG(day)}.tar`)
    if (await resolve(url)) parts.push({ url, size: (await range(url, 0, 1)).total })
  }
  return parts.length && parts.every((p) => Number.isFinite(p.size)) ? parts : null
}

function readerFor(parts: Part[]): ReadAt {
  return async (offset, length) => {
    const out = new Uint8Array(length)
    let got = 0
    let base = 0
    for (const p of parts) {
      const a = Math.max(offset + got, base)
      const b = Math.min(offset + length, base + p.size)
      if (a < b && a === offset + got) {
        const { bytes } = await range(p.url, a - base, b - a)
        out.set(bytes, got)
        got += bytes.length
        if (bytes.length < b - a) break
      }
      base += p.size
    }
    return out.subarray(0, got)
  }
}

const text = (b: Uint8Array, from: number, len: number) => new TextDecoder('latin1').decode(b.subarray(from, from + len)).replace(/\0.*$/s, '').trim()

// Pure: one 512-byte tar header -> entry name, size and type (ustar; pax and GNU long-name entries are
// returned as such so the walker can skip them).
export function parseTarHeader(h: Uint8Array): { name: string; size: number; type: string } | null {
  if (h.length < 512 || h.every((x) => x === 0)) return null
  const name = text(h, 0, 100)
  const prefix = text(h, 345, 155)
  const sizeField = text(h, 124, 12)
  const size = parseInt(sizeField || '0', 8)
  const type = String.fromCharCode(h[156] || 48)
  return { name: prefix ? `${prefix}/${name}` : name, size: Number.isFinite(size) ? size : 0, type }
}

// Pure: is this 512-byte block a real ustar header (magic and checksum), not file data that looks like one?
export function isTarHeader(h: Uint8Array): boolean {
  if (h.length < 512 || text(h, 257, 5) !== 'ustar') return false
  let sum = 0
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]
  return sum === parseInt(text(h, 148, 8), 8)
}

const HEATMAP = /(?:^|\/)heatmap\/(\d\d)\.bin\.ttf$/
const isHeatmapEntry = (name: string) => /(?:^|\/)heatmap\/?$/.test(name) || HEATMAP.test(name)
const PROBES = 32
const PROBE_BYTES = 1 << 20
const NEAR = 4 << 20

// Walks headers from `start` (a header boundary), collecting heatmap slices. Small entries are read from
// one buffered block; big ones are jumped over. Stops once past the heatmap, or after `maxOther` entries
// that aren't heatmap before any heatmap is seen.
async function walk(read: ReadAt, start: number, total: number, maxOther: number) {
  const slices: Record<number, SliceRef> = {}
  let seen = false
  let other = 0
  let off = start
  let buf: Uint8Array = new Uint8Array(0)
  let bufAt = 0
  for (let i = 0; i < 100_000 && off + 512 <= total; i++) {
    if (off < bufAt || off + 512 > bufAt + buf.length) { buf = await read(off, Math.min(256 << 10, total - off)); bufAt = off }
    const block = buf.subarray(off - bufAt, off - bufAt + 512)
    const h = parseTarHeader(block)
    if (!h) break
    const body = off + 512
    const m = HEATMAP.exec(h.name)
    if (m) { slices[Number(m[1])] = { offset: body, size: h.size }; seen = true }
    else if (h.type === 'x' || h.type === 'L' || h.type === 'g' || isHeatmapEntry(h.name)) { /* pax, long name, the directory */ }
    else if (seen || ++other > maxOther) break
    off = body + Math.ceil(h.size / 512) * 512
  }
  return { slices, end: off }
}

// The first real header at or after `at` within PROBE_BYTES, as { offset, name }, or null (inside a big file).
async function firstHeader(read: ReadAt, at: number, total: number) {
  const start = Math.floor(at / 512) * 512
  const b = await read(start, Math.min(PROBE_BYTES, total - start))
  for (let i = 0; i + 512 <= b.length; i += 512) {
    const h = b.subarray(i, i + 512)
    if (isTarHeader(h)) return { offset: start + i, name: parseTarHeader(h)!.name }
  }
  return null
}

// Where each heatmap slice sits in a tar of `total` bytes. Exported for tests (with an in-memory reader).
export async function findHeatmap(read: ReadAt, total: number): Promise<Record<number, SliceRef>> {
  const early = await walk(read, 0, total, 64)
  if (Object.keys(early.slices).length) return early.slices
  // Sample the tar: the heatmap is one directory, so its slices are contiguous. Between a probe that lands
  // on some other entry (L) and the next probe that lands in the heatmap or inside a big file (U), narrow
  // the gap by bisection, then walk headers from L.
  const probes: { at: number; hit: { offset: number; name: string } | null }[] = []
  for (let k = 1; k < PROBES; k++) {
    const at = Math.floor((total * k) / PROBES)
    probes.push({ at, hit: await firstHeader(read, at, total) })
  }
  const other = (p: { hit: { name: string } | null }) => !!p.hit && !isHeatmapEntry(p.hit.name)
  const starts = [{ at: early.end, hit: { offset: early.end, name: '' } }, ...probes]
  for (let i = 0; i < starts.length; i++) {
    if (!other(starts[i]) || (starts[i + 1] && other(starts[i + 1]))) continue // only other -> heatmap-or-big-file
    let lo = starts[i].hit!.offset
    let hi = starts[i + 1]?.at ?? total
    while (hi - lo > NEAR) {
      const mid = await firstHeader(read, (lo + hi) / 2, total)
      if (mid && !isHeatmapEntry(mid.name) && mid.offset < hi) lo = mid.offset
      else hi = Math.floor((lo + hi) / 2)
    }
    const found = await walk(read, lo, total, 2_000)
    if (Object.keys(found.slices).length) return found.slices
  }
  return {}
}

const INDEX_DIR = (cacheDir: string) => join(cacheDir, 'archive')

// Where each heatmap slice of `day` (YYYY-MM-DD, UTC) sits in the archive, or null if the day is not
// published (yet). Cached on disk: the offsets never change.
const building = new Map<string, Promise<Index | null>>()
export function archiveIndex(day: string, cacheDir: string): Promise<Index | null> {
  let job = building.get(day)
  if (job) return job
  job = (async () => {
    const file = join(INDEX_DIR(cacheDir), `${day}.v2.json`)
    const cached = await readFile(file, 'utf8').then((t) => JSON.parse(t) as Index).catch(() => null)
    if (cached) return cached
    const parts = await partsOf(day)
    if (!parts) return null
    const total = parts.reduce((s, p) => s + p.size, 0)
    const slices = await findHeatmap(readerFor(parts), total)
    if (!Object.keys(slices).length) throw new Error(`GitHub archive ${day}: no heatmap found in the tar`)
    const index: Index = { parts, slices }
    await mkdir(INDEX_DIR(cacheDir), { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify(index))
    await rename(`${file}.tmp`, file)
    return index
  })()
  building.set(day, job)
  job.finally(() => building.delete(day)).catch(() => {})
  return job
}

// The raw (gzipped) bytes of one heatmap slice from the archive, or null if that day isn't published.
export async function archiveSlice(day: string, slice: number, cacheDir: string): Promise<Uint8Array | null> {
  const index = await archiveIndex(day, cacheDir)
  const ref = index?.slices[slice]
  if (!index || !ref) return null
  return readerFor(index.parts)(ref.offset, ref.size)
}
