// GET /history?hours=3&step=10&ground=0 -> the last `hours` of SFO traffic as NDJSON, one packed frame
// (src/replay.ts encodeFrame) per line, oldest first, at most one frame per `step` seconds.
// Older traffic comes from adsb.lol's half-hour heatmap slices (published ~2 min after each half hour);
// the newest half hour, which has no slice yet, comes from our own recorder (recorder.ts).
import { gunzipSync } from 'node:zlib'
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { decodeHeatmap, sliceOf, sliceUrl } from './src/heatmap.ts'
import { decodeFrame, encodeFrame, selectFrames } from './src/replay.ts'
import { type ReplayFrame } from './src/types.ts'
import { RECORD_DIR, USER_AGENT, readRecorded } from './recorder.ts'
import { addTypes } from './aircraftdb.ts'

const MAX_HOURS = 24 // each hour is two ~17 MB downloads the first time (24 h ≈ 800 MB, then cached on disk)
const CACHE_DIR = join(RECORD_DIR, 'heatmap')
const PARALLEL = 3

// Region frames for one half-hour slice: from the disk cache, else downloaded (~17 MB) and cached.
// Returns null when the slice isn't published (yet).
// adsb.lol's main host answers 403 to Node's TLS handshake (any user agent) but serves curl fine
// (seen 2026-11-14; api.adsb.lol, used for the live feed, is unaffected). So when fetch is refused we
// download the slice with curl, which ships with macOS and Windows 10+. Returns null on 404.
async function curlDownload(url: string, tmp: string): Promise<Uint8Array | null> {
  const code = await new Promise<string>((resolve, reject) => {
    execFile('curl', ['-sS', '-m', '180', '-A', USER_AGENT, '-o', tmp, '-w', '%{http_code}', url], (err, stdout, stderr) =>
      err ? reject(new Error(`curl failed: ${stderr.trim() || err.message}`)) : resolve(stdout.trim()))
  })
  try {
    if (code === '404' || code === '502') return null // 502: the newest slice is not published yet (seen 2026-11-14)
    if (code !== '200') throw new Error(`HTTP ${code} (curl)`)
    return new Uint8Array(await readFile(tmp))
  } finally {
    await rm(tmp, { force: true })
  }
}

const inflight = new Map<string, Promise<ReplayFrame[] | null>>()
function loadSlice(day: string, slice: number): Promise<ReplayFrame[] | null> {
  const key = `${day}-${String(slice).padStart(2, '0')}`
  const cached = inflight.get(key)
  if (cached) return cached
  const job = (async () => {
    const file = join(CACHE_DIR, `${key}.v2.ndjson`) // v2: ground traffic held between reports
    const text = await readFile(file, 'utf8').catch(() => null)
    if (text !== null) return text.split('\n').flatMap((l) => (l ? [decodeFrame(l)!] : [])).filter(Boolean)
    await mkdir(CACHE_DIR, { recursive: true })
    const url = sliceUrl(day, slice)
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': USER_AGENT } })
    let bytes: Uint8Array | null
    if (res.status === 404) return null
    else if (res.status === 403) bytes = await curlDownload(url, join(CACHE_DIR, `${key}.part`)).catch((e) => { throw new Error(`heatmap ${key}: ${e.message}`) })
    else if (!res.ok) throw new Error(`heatmap ${key}: HTTP ${res.status}`)
    else bytes = new Uint8Array(await res.arrayBuffer())
    if (!bytes) return null
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes)
    const frames = decodeHeatmap(bytes)
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(file, frames.map(encodeFrame).join('\n'))
    return frames
  })()
  inflight.set(key, job)
  job.catch(() => {}).then((r) => { if (!r) inflight.delete(key) }) // retry missing/failed slices later
  return job
}

export async function readHistory(hours: number, stepSec: number, includeGround: boolean) {
  const to = Date.now()
  const from = to - Math.min(Math.max(hours, 0), MAX_HOURS) * 3_600_000
  const slices: { day: string; slice: number; start: number; end: number }[] = []
  for (let t = sliceOf(from).start; t < to; t += 1_800_000) slices.push(sliceOf(t))

  const results: (ReplayFrame[] | null)[] = new Array(slices.length).fill(null)
  const errors: string[] = []
  let next = 0
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < slices.length) {
      const i = next++
      try {
        results[i] = await loadSlice(slices[i].day, slices[i].slice)
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
  }))

  // Heatmap covers up to the end of the last published slice; the recorder fills in after that.
  let heatmapEnd = from
  const frames: ReplayFrame[] = []
  slices.forEach((s, i) => {
    const r = results[i]
    if (!r) return
    frames.push(...r)
    heatmapEnd = Math.max(heatmapEnd, s.end)
  })
  frames.push(...(await readRecorded(Math.max(from, heatmapEnd), to)))

  const picked = await addTypes(selectFrames(frames, from, to, Math.max(stepSec, 1) * 1000)) // heatmap frames have no aircraft type
  const lines = picked.map((f) => encodeFrame(includeGround ? f : { t: f.t, flights: f.flights.filter((a) => !a.onGround) }))
  return { lines, heatmapEnd, errors }
}

export async function historyMiddleware(req: IncomingMessage, res: ServerResponse) {
  const q = new URL(req.url ?? '/', 'http://x').searchParams
  const hours = Number(q.get('hours') ?? 1)
  const step = Number(q.get('step') ?? 10)
  if (!Number.isFinite(hours) || !Number.isFinite(step) || hours <= 0 || step <= 0) {
    res.statusCode = 400
    res.end(`hours (0-${MAX_HOURS}) and step (seconds) must be positive numbers`)
    return
  }
  try {
    const { lines, heatmapEnd, errors } = await readHistory(hours, step, q.get('ground') === '1')
    res.setHeader('content-type', 'application/x-ndjson')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-heatmap-end', String(heatmapEnd))
    if (errors.length) res.setHeader('x-history-errors', errors.join('; ').slice(0, 500))
    res.end(lines.join('\n'))
  } catch (err) {
    res.statusCode = 502
    res.end(err instanceof Error ? err.message : String(err))
  }
}
