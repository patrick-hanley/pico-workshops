// Aircraft type lookup by ICAO hex, for replay. adsb.lol's heatmap slices carry only hex, callsign,
// position, altitude and speed, so the type (B738, A320, E75L, ...) comes from the open tar1090-db
// aircraft database (github.com/wiedehopf/tar1090-db, ~9 MB gzipped, ';'-separated:
// icao24;registration;typecode;flags;description;...). Downloaded once with curl (Node's own TLS is
// refused by some adsb.lol hosts, and curl is on every supported OS), cached in recordings/, refreshed
// after 30 days. Only the hexes we are asked about are kept in memory.
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { RECORD_DIR, USER_AGENT } from './recorder.ts'
import type { ReplayFrame } from './src/types.ts'

const DB_URL = 'https://raw.githubusercontent.com/wiedehopf/tar1090-db/csv/aircraft.csv.gz'
const DB_FILE = join(RECORD_DIR, 'aircraft-db.csv.gz')
const MAX_AGE_MS = 30 * 86_400_000

export interface DbEntry { type: string; reg?: string }

const known = new Map<string, DbEntry | null>() // hex -> entry (null = looked up, not in the database)
let dbText: Promise<string | null> | null = null

async function loadDb(): Promise<string | null> {
  try {
    const age = await stat(DB_FILE).then((s) => Date.now() - s.mtimeMs, () => Infinity)
    if (age > MAX_AGE_MS) {
      await mkdir(RECORD_DIR, { recursive: true })
      const tmp = `${DB_FILE}.part`
      await new Promise<void>((resolve, reject) =>
        execFile('curl', ['-sSfL', '-m', '180', '-A', USER_AGENT, '-o', tmp, DB_URL], (err, _o, stderr) => (err ? reject(new Error(stderr.trim() || err.message)) : resolve())))
      await import('node:fs/promises').then((fs) => fs.rename(tmp, DB_FILE))
    }
    return gunzipSync(await readFile(DB_FILE)).toString('utf8')
  } catch (err) {
    await rm(`${DB_FILE}.part`, { force: true })
    // An old cached copy is still better than nothing.
    try { return gunzipSync(await readFile(DB_FILE)).toString('utf8') } catch { /* none */ }
    console.warn('aircraft type database unavailable:', err instanceof Error ? err.message : err)
    return null
  }
}

// Types for the given lowercase hexes (those absent from the database are simply missing).
export async function lookupTypes(hexes: Iterable<string>): Promise<Map<string, DbEntry>> {
  const want = new Set<string>()
  for (const h of hexes) if (!known.has(h)) want.add(h)
  if (want.size) {
    dbText ??= loadDb()
    const text = await dbText
    if (!text) dbText = null // retry next time
    else {
      for (const line of text.split('\n')) {
        const i = line.indexOf(';')
        if (i < 0) continue
        const hex = line.slice(0, i).toLowerCase()
        if (!want.has(hex)) continue
        const f = line.split(';')
        known.set(hex, f[2] ? { type: f[2], reg: f[1] || undefined } : null)
        want.delete(hex)
        if (!want.size) break
      }
      for (const h of want) known.set(h, null)
    }
  }
  const out = new Map<string, DbEntry>()
  for (const h of hexes) { const e = known.get(h); if (e) out.set(h, e) }
  return out
}

// Fills in `type` on every flight that lacks one (heatmap data). Mutates and returns the frames.
export async function addTypes(frames: ReplayFrame[]): Promise<ReplayFrame[]> {
  const hexes = new Set<string>()
  for (const fr of frames) for (const f of fr.flights) if (!f.type && /^[0-9a-f]{6}$/.test(f.hex)) hexes.add(f.hex)
  const types = await lookupTypes(hexes)
  for (const fr of frames) for (const f of fr.flights) if (!f.type) { const e = types.get(f.hex); if (e) f.type = e.type }
  return frames
}
