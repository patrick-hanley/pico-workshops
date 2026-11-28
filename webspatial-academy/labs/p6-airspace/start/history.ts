// GET /history?from=<ms>&to=<ms>&step=30&airports=SFO -> any window up to 26 h, e.g. a previous day. Finished
// days come from adsb.lol's daily archive on GitHub (archive.ts), cached per airport in recordings/heatmap/.
// GET /history?hours=3&step=10&ground=0 -> the last `hours` of SFO traffic as NDJSON, one packed frame
// (src/replay.ts encodeFrame) per line, oldest first, at most one frame per `step` seconds.
// GET /history?...&airports=KSFO,KOAK -> the same for each airport (IATA or ICAO codes), every line tagged
// with the airport's ICAO code (src/replay.ts encodeTaggedFrame), one airport after another.
// Asking for an airport also tells the recorder (recorder.ts) to record it from now on, so the newest
// stretch, and everything when adsb.lol's history host is unreachable, comes from our own recordings.
// Older traffic comes from adsb.lol's half-hour heatmap slices (published ~2 min after each half hour);
// the newest half hour, which has no slice yet, comes from our own recorder (recorder.ts).
import { gunzipSync } from 'node:zlib'
import { execFile } from 'node:child_process'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { decodeHeatmapRegions, sliceOf, sliceUrl } from './src/heatmap.ts'
import { decodeFrame, encodeFrame, selectFrames, tagLine } from './src/replay.ts'
import { airportByCode, type Airport } from './src/airports.ts'
import { type ReplayFrame } from './src/types.ts'
import { archiveSlice } from './archive.ts'
import { RECORD_DIR, USER_AGENT, readLatest, readRecorded, recordedAirports, watchAirports } from './recorder.ts'
import { addTypes } from './aircraftdb.ts'

const MAX_HOURS = 26 // per request; each hour is two ~17 MB downloads the first time (a day ≈ 800 MB, then cached on disk)
const CACHE_DIR = join(RECORD_DIR, 'heatmap')
const PARALLEL = 3
const MAX_AIRPORTS = 8
const MAX_DECODE = 16 // airports decoded per downloaded slice (the requested ones plus recorded ones)
const SFO_ICAO = 'KSFO'

// Region frames for one half-hour slice: from the disk cache, else downloaded (~17 MB) and cached.
// Returns null when the slice isn't published (yet).
// adsb.lol's main host answers 403 to Node's TLS handshake (any user agent) but serves curl fine
// (seen 2026-11-14; api.adsb.lol, used for the live feed, is unaffected). So when fetch is refused we
// download the slice with curl, which ships with macOS and Windows 10+. Returns null on 404.
// adsb.lol can block a whole network from its history host ("access blocked", seen 2026-11-28). Then every
// slice fails the same way; stop asking for a while instead of paying a slow failure per slice.
const BLOCK_BACKOFF_MS = 30 * 60_000
let blockedUntil = 0
let blockedReason = ''

async function curlDownload(url: string, tmp: string): Promise<Uint8Array | null> {
  const code = await new Promise<string>((resolve, reject) => {
    execFile('curl', ['-sS', '-m', '180', '-A', USER_AGENT, '-o', tmp, '-w', '%{http_code}', url], (err, stdout, stderr) =>
      err ? reject(new Error(`curl failed: ${stderr.trim() || err.message}`)) : resolve(stdout.trim()))
  })
  try {
    if (code === '404' || code === '502') return null // 502: the newest slice is not published yet (seen 2026-11-14)
    if (code === '403') {
      const body = await readFile(tmp, 'utf8').catch(() => '')
      if (/access blocked/i.test(body)) {
        blockedUntil = Date.now() + BLOCK_BACKOFF_MS
        blockedReason = 'adsb.lol blocks this network from its history archive; replay uses local recordings only'
      }
    }
    if (code !== '200') throw new Error(`HTTP ${code} (curl)`)
    return new Uint8Array(await readFile(tmp))
  } finally {
    await rm(tmp, { force: true })
  }
}

// Cache file per slice and airport. SFO keeps the original v2 name so existing caches stay valid.
const cacheFile = (key: string, icao: string) => join(CACHE_DIR, icao === SFO_ICAO ? `${key}.v2.ndjson` : `${key}.${icao}.v3.ndjson`)

async function readCached(key: string, icao: string): Promise<ReplayFrame[] | null> {
  const text = await readFile(cacheFile(key, icao), 'utf8').catch(() => null)
  if (text === null) return null
  return text.split('\n').flatMap((l) => { const f = l ? decodeFrame(l) : null; return f ? [f] : [] })
}

// Downloads one ~17 MB slice and decodes it for every airport in `missing` in one pass, caching each.
// Returns null when the slice isn't published (yet).
// Raw bytes of one slice: finished UTC days come from adsb.lol's daily archive on GitHub (archive.ts),
// which works even where adsb.lol's own history host is blocked; today's slices from adsb.lol directly.
async function sliceBytes(day: string, slice: number, key: string, missing: Airport[]): Promise<Uint8Array | null> {
  if (day < new Date().toISOString().slice(0, 10)) {
    const fromArchive = await archiveSlice(day, slice, CACHE_DIR).catch(() => null)
    if (fromArchive) return fromArchive
  }
  if (Date.now() < blockedUntil) throw new Error(blockedReason)
  await mkdir(CACHE_DIR, { recursive: true })
  const url = sliceUrl(day, slice)
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': USER_AGENT } })
  let bytes: Uint8Array | null
  if (res.status === 404) return null
  else if (res.status === 403) bytes = await curlDownload(url, join(CACHE_DIR, `${key}.${missing.map((a) => a.icao).join('-')}.part`)).catch((e) => { throw new Error(`heatmap ${key}: ${e.message}`) })
  else if (!res.ok) throw new Error(`heatmap ${key}: HTTP ${res.status}`)
  else bytes = new Uint8Array(await res.arrayBuffer())
  return bytes
}

async function downloadAndDecode(day: string, slice: number, key: string, missing: Airport[]): Promise<Record<string, ReplayFrame[]> | null> {
  let bytes = await sliceBytes(day, slice, key, missing)
  if (!bytes) return null
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes)
  const decoded = decodeHeatmapRegions(bytes, Object.fromEntries(missing.map((a) => [a.icao, a])))
  await mkdir(CACHE_DIR, { recursive: true })
  for (const a of missing) { // write then rename, so a concurrent reader never sees half a file
    const file = cacheFile(key, a.icao)
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    await writeFile(tmp, decoded[a.icao].map(encodeFrame).join('\n'))
    await rename(tmp, file)
  }
  return decoded
}

// Region frames for one half-hour slice, per airport: from the disk cache, else downloaded once for all
// airports that miss it. An airport maps to null when the slice isn't published (yet).
const inflight = new Map<string, Promise<Record<string, ReplayFrame[]> | null>>()
async function loadSlice(day: string, slice: number, airports: Airport[]): Promise<Record<string, ReplayFrame[] | null>> {
  const key = `${day}-${String(slice).padStart(2, '0')}`
  const out: Record<string, ReplayFrame[] | null> = {}
  const missing: Airport[] = []
  for (const a of airports) {
    const cached = await readCached(key, a.icao)
    if (cached) out[a.icao] = cached
    else missing.push(a)
  }
  if (!missing.length) return out
  // Decode the slice for the other airports being recorded too, while it's in hand: with cups lined up by
  // local time, each airport reads a different stretch of UTC, so they reach each slice at different times.
  for (const icao of recordedAirports()) {
    const a = airportByCode(icao)
    if (a && missing.length < MAX_DECODE && !airports.includes(a) && !(await access(cacheFile(key, a.icao)).then(() => true, () => false))) missing.push(a)
  }
  const jobKey = `${key}:${missing.map((a) => a.icao).sort().join(',')}`
  let job = inflight.get(jobKey)
  if (!job) {
    job = downloadAndDecode(day, slice, key, missing)
    inflight.set(jobKey, job)
    job.catch(() => {}).finally(() => inflight.delete(jobKey)) // done: later calls read the disk cache
  }
  const got = await job
  for (const a of missing) out[a.icao] = got?.[a.icao] ?? null
  return out
}

// Traffic between `from` and `to` (epoch ms), per airport.
export async function readHistory(window: { from: number; to: number }, stepSec: number, includeGround: boolean, airports: Airport[] = [airportByCode(SFO_ICAO)!]) {
  const to = Math.min(window.to, Date.now())
  const from = Math.max(window.from, to - MAX_HOURS * 3_600_000)
  const slices: { day: string; slice: number; start: number; end: number }[] = []
  for (let t = sliceOf(from).start; t < to; t += 1_800_000) slices.push(sliceOf(t))

  const results: Record<string, ReplayFrame[] | null>[] = new Array(slices.length).fill(null).map(() => ({}))
  const errors: string[] = []
  let next = 0
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < slices.length) {
      const i = next++
      try {
        results[i] = await loadSlice(slices[i].day, slices[i].slice, airports)
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
  }))

  const perAirport: { icao: string; lines: string[] }[] = []
  let heatmapEnd = from
  for (const ap of airports) {
    // Heatmap covers up to the end of the last published slice; for SFO the recorder fills in after that.
    let end = from
    const frames: ReplayFrame[] = []
    slices.forEach((s, i) => {
      const r = results[i][ap.icao]
      if (!r) return
      frames.push(...r)
      end = Math.max(end, s.end)
    })
    frames.push(...(await readRecorded(Math.max(from, end), to, ap.icao)))
    heatmapEnd = Math.max(heatmapEnd, end)
    const picked = await addTypes(selectFrames(frames, from, to, Math.max(stepSec, 1) * 1000)) // heatmap frames have no aircraft type
    perAirport.push({ icao: ap.icao, lines: picked.map((f) => (includeGround ? f : { t: f.t, flights: f.flights.filter((a) => !a.onGround) })).map((f) => encodeFrame(f)) })
  }
  return { perAirport, lines: perAirport[0]?.lines ?? [], heatmapEnd, errors }
}

// "SFO,koak" -> airports, or a message saying what is wrong.
export function parseAirports(param: string | null): Airport[] | string {
  if (param === null) return [airportByCode(SFO_ICAO)!]
  const codes = [...new Set(param.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean))]
  if (!codes.length) return 'airports must list at least one IATA or ICAO code'
  if (codes.length > MAX_AIRPORTS) return `at most ${MAX_AIRPORTS} airports at a time`
  const out: Airport[] = []
  for (const c of codes) {
    const a = airportByCode(c)
    if (!a) return `unknown airport code: ${c}`
    if (!out.includes(a)) out.push(a)
  }
  return out
}

export async function historyMiddleware(req: IncomingMessage, res: ServerResponse) {
  const q = new URL(req.url ?? '/', 'http://x').searchParams
  const hours = Number(q.get('hours') ?? 1)
  const step = Number(q.get('step') ?? 10)
  const from = q.has('from') ? Number(q.get('from')) : Date.now() - hours * 3_600_000
  const to = q.has('to') ? Number(q.get('to')) : Date.now()
  if (!Number.isFinite(hours) || !Number.isFinite(step) || hours <= 0 || step <= 0 || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    res.statusCode = 400
    res.end(`give hours (up to ${MAX_HOURS}) or from/to (epoch ms, at most ${MAX_HOURS} h apart), and step in seconds`)
    return
  }
  const airports = parseAirports(q.get('airports'))
  if (typeof airports === 'string') {
    res.statusCode = 400
    res.end(airports)
    return
  }
  const tagged = q.has('airports')
  watchAirports(airports.map((a) => a.icao))
  try {
    const { perAirport, heatmapEnd, errors } = await readHistory({ from, to }, step, q.get('ground') === '1', airports)
    const lines = tagged ? perAirport.flatMap((p) => p.lines.map((l) => tagLine(p.icao, l))) : perAirport[0].lines
    res.setHeader('content-type', 'application/x-ndjson')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-heatmap-end', String(heatmapEnd))
    if (errors.length) res.setHeader('x-history-errors', [...new Set(errors)].join('; ').slice(0, 500))
    res.end(lines.join('\n'))
  } catch (err) {
    res.statusCode = 502
    res.end(err instanceof Error ? err.message : String(err))
  }
}

// GET /live?airports=KSFO,KOAK -> the newest recorded frame of each airport (at most a minute old), as
// tagged NDJSON lines like /history. The recorder is the only thing on this machine that calls adsb.lol,
// so pages that watch several airports never multiply its traffic. Asking also starts recording them.
export async function liveMiddleware(req: IncomingMessage, res: ServerResponse) {
  const airports = parseAirports(new URL(req.url ?? '/', 'http://x').searchParams.get('airports'))
  if (typeof airports === 'string') {
    res.statusCode = 400
    res.end(airports)
    return
  }
  watchAirports(airports.map((a) => a.icao))
  const frames = await Promise.all(airports.map(async (a) => [a.icao, await readLatest(a.icao)] as const))
  res.setHeader('content-type', 'application/x-ndjson')
  res.setHeader('cache-control', 'no-store')
  res.end(frames.flatMap(([icao, f]) => (f ? [tagLine(icao, encodeFrame(f))] : [])).join('\n'))
}
