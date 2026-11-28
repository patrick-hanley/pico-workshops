// adsb.lol's daily archive on GitHub: every finished UTC day is published (about 3-4 h after midnight UTC)
// as a release of github.com/adsblol/globe_history_<year>, a tar split into ~2 GB parts. The first entries
// of the first part are that day's 48 heatmap slices (heatmap/00.bin.ttf .. 47.bin.ttf, ~17 MB each), the
// same format adsb.lol serves live. We never download the whole tar: we walk its headers with small range
// requests to find each slice, then fetch only the slices we need.
// Server side only (used by history.ts). Data: adsb.lol, ODbL.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { USER_AGENT } from './recorder.ts'

export interface SliceRef { offset: number; size: number }
type Index = { url: string; slices: Record<number, SliceRef> }

const TAGS = (day: string) => [`v${day.replaceAll('-', '.')}-planes-readsb-prod-0`]
const PARTS = (tag: string) => [`${tag}.tar.aa`, `${tag}.tar`]
const releaseUrl = (day: string, tag: string, file: string) =>
  `https://github.com/adsblol/globe_history_${day.slice(0, 4)}/releases/download/${tag}/${file}`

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

async function range(url: string, start: number, length: number): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { range: `bytes=${start}-${start + length - 1}`, 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) })
  if (res.status !== 206 && res.status !== 200) throw new Error(`GitHub archive: HTTP ${res.status}`)
  const buf = new Uint8Array(await res.arrayBuffer())
  return res.status === 200 ? buf.subarray(start, start + length) : buf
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

const INDEX_DIR = (cacheDir: string) => join(cacheDir, 'archive')

// Where each heatmap slice of `day` (YYYY-MM-DD, UTC) sits in the archive, or null if the day is not
// published (yet). Cached on disk: the offsets never change.
const building = new Map<string, Promise<Index | null>>()
export function archiveIndex(day: string, cacheDir: string): Promise<Index | null> {
  let job = building.get(day)
  if (job) return job
  job = (async () => {
    const file = join(INDEX_DIR(cacheDir), `${day}.json`)
    const cached = await readFile(file, 'utf8').then((t) => JSON.parse(t) as Index).catch(() => null)
    if (cached) return cached
    for (const tag of TAGS(day)) {
      for (const part of PARTS(tag)) {
        const url = releaseUrl(day, tag, part)
        const direct = await resolve(url)
        if (!direct) continue
        const slices: Record<number, SliceRef> = {}
        let off = 0
        let seenHeatmap = false
        for (let i = 0; i < 400; i++) { // README, licences, heatmap dir, 48 slices; stop once past heatmap/
          const h = parseTarHeader(await range((await resolve(url)) ?? direct, off, 512))
          if (!h) break
          const body = off + 512
          const m = /(?:^|\/)heatmap\/(\d\d)\.bin\.ttf$/.exec(h.name)
          if (m) { slices[Number(m[1])] = { offset: body, size: h.size }; seenHeatmap = true }
          else if (seenHeatmap && !/heatmap\/?$/.test(h.name) && h.type !== 'x' && h.type !== 'L') break
          off = body + Math.ceil(h.size / 512) * 512
        }
        if (!Object.keys(slices).length) continue
        const index: Index = { url, slices }
        await mkdir(INDEX_DIR(cacheDir), { recursive: true })
        await writeFile(`${file}.tmp`, JSON.stringify(index))
        await rename(`${file}.tmp`, file)
        return index
      }
    }
    return null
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
  const url = await resolve(index.url)
  if (!url) return null
  return range(url, ref.offset, ref.size)
}
