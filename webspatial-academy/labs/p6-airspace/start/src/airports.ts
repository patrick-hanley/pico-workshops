// The world's commercial airports (OurAirports, public domain; regenerate with tools/gen-airports.mjs).
// Pure: lookup by code and a small ranked search for the airport picker. Unit-tested in airports.test.ts.
import raw from './data/airports.json' with { type: 'json' }

export interface Airport {
  icao: string     // KSFO
  iata: string     // SFO
  name: string     // San Francisco International Airport
  city: string     // San Francisco
  country: string  // ISO 3166-1 alpha-2
  lat: number
  lon: number
  large: boolean   // OurAirports "large_airport"
  tz: string       // IANA time zone, America/Los_Angeles
}

type Row = [string, string, string, string, string, number, number, 0 | 1, string]

export const AIRPORTS: Airport[] = (raw as Row[]).map((r) => ({
  icao: r[0], iata: r[1], name: r[2], city: r[3], country: r[4], lat: r[5], lon: r[6], large: r[7] === 1, tz: r[8],
}))

const byCode = new Map<string, Airport>()
for (const a of AIRPORTS) {
  if (!byCode.has(a.iata)) byCode.set(a.iata, a) // large airports come first and win a shared code
  if (!byCode.has(a.icao)) byCode.set(a.icao, a)
}

// By IATA (SFO) or ICAO (KSFO) code, any case.
export function airportByCode(code: string | null | undefined): Airport | undefined {
  return code ? byCode.get(code.trim().toUpperCase()) : undefined
}

export const SFO_AIRPORT = airportByCode('SFO')!

// What a new cup gets: the Bay Area first (the lab's home), then busy airports worldwide.
export const DEFAULT_AIRPORTS = ['SFO', 'OAK', 'SJC', 'LAX', 'JFK', 'LHR', 'HND', 'CDG', 'DXB', 'SIN', 'ORD', 'ATL']

export function defaultAirportFor(index: number, taken: string[] = []): Airport {
  const free = DEFAULT_AIRPORTS.filter((c) => !taken.includes(c))
  return airportByCode(free[0] ?? DEFAULT_AIRPORTS[index % DEFAULT_AIRPORTS.length])!
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Ranked search for the picker: exact code, then code prefix, then city / name word starts, then
// substring. Large airports rank above medium ones at the same level.
export function searchAirports(query: string, limit = 8): Airport[] {
  const q = fold(query.trim())
  if (!q) return DEFAULT_AIRPORTS.map((c) => airportByCode(c)!).slice(0, limit)
  const scored: { a: Airport; s: number }[] = []
  for (const a of AIRPORTS) {
    const iata = a.iata.toLowerCase(), icao = a.icao.toLowerCase()
    const city = fold(a.city), name = fold(a.name)
    let s = -1
    if (q === iata) s = 100
    else if (q === icao) s = 95
    else if (iata.startsWith(q) && q.length <= 3) s = 70
    else if (city === q) s = 65
    else if (city.startsWith(q)) s = 60
    else if (name.split(/[\s\-/]+/).some((w) => w.startsWith(q))) s = 50
    else if (city.includes(q) || name.includes(q)) s = 30
    if (s < 0) continue
    scored.push({ a, s: s + (a.large ? 5 : 0) })
  }
  scored.sort((x, y) => y.s - x.s || x.a.iata.localeCompare(y.a.iata))
  return scored.slice(0, limit).map((x) => x.a)
}

// "San Francisco International Airport" -> "San Francisco International", for labels.
export function shortName(a: Airport): string {
  return a.name.replace(/\s+(International\s+)?Airport$/i, (m) => (/International/i.test(m) ? ' International' : '')).trim()
}

// How far a time zone's wall clock is ahead of UTC at instant `t`, in ms (-25_200_000 for San Francisco in
// summer). Daylight saving is handled by Intl.
const zoneFormats = new Map<string, Intl.DateTimeFormat>()
export function utcOffsetMs(tz: string, t: number): number {
  let f = zoneFormats.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    zoneFormats.set(tz, f)
  }
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, Number(x.value)]))
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return wall - Math.floor(t / 1000) * 1000
}
