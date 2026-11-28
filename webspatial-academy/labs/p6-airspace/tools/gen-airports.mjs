// Builds start/src/data/airports.json from OurAirports (public domain, https://ourairports.com/data/).
// Keeps large airports, plus medium airports with scheduled service, that have both an ICAO-style
// code and an IATA code. Run from the lab folder:  node tools/gen-airports.mjs
// Each entry: [icao, iata, name, city, country, lat, lon, large (1/0), IANA time zone]
// Time zones come from mwgg/Airports (MIT, https://github.com/mwgg/Airports); an airport it lacks takes the
// zone of the nearest airport it has.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const URL_CSV = 'https://davidmegginson.github.io/ourairports-data/airports.csv'
const URL_TZ = 'https://raw.githubusercontent.com/mwgg/Airports/master/airports.json'
const out = fileURLToPath(new URL('../start/src/data/airports.json', import.meta.url))

function parseCsv(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}

const res = await fetch(URL_CSV, { headers: { 'user-agent': 'p6-airspace-lab airport list generator' } })
if (!res.ok) throw new Error(`OurAirports HTTP ${res.status}`)
const [head, ...rows] = parseCsv(await res.text())
const col = Object.fromEntries(head.map((h, i) => [h, i]))
const keep = []
for (const r of rows) {
  const type = r[col.type]
  const iata = r[col.iata_code]?.trim()
  const icao = (r[col.icao_code] || r[col.gps_code] || r[col.ident])?.trim()
  if (!iata || !/^[A-Z]{3}$/.test(iata) || !icao || !/^[A-Z0-9]{4}$/.test(icao)) continue
  if (!(type === 'large_airport' || (type === 'medium_airport' && r[col.scheduled_service] === 'yes'))) continue
  const lat = Math.round(Number(r[col.latitude_deg]) * 1e5) / 1e5
  const lon = Math.round(Number(r[col.longitude_deg]) * 1e5) / 1e5
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
  keep.push({ type, e: [icao, iata, r[col.name].trim(), (r[col.municipality] || '').trim(), r[col.iso_country], lat, lon, type === 'large_airport' ? 1 : 0] })
}
const tzRes = await fetch(URL_TZ, { headers: { 'user-agent': 'p6-airspace-lab airport list generator' } })
if (!tzRes.ok) throw new Error(`mwgg/Airports HTTP ${tzRes.status}`)
const zoned = Object.values(await tzRes.json()).filter((a) => a.tz)
const byIcao = new Map(zoned.map((a) => [a.icao, a.tz]))
const byIata = new Map(zoned.filter((a) => a.iata).map((a) => [a.iata, a.tz]))
const nearest = (lat, lon) => {
  let best = null, bestD = Infinity
  for (const a of zoned) {
    const d = (a.lat - lat) ** 2 + ((a.lon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2
    if (d < bestD) { bestD = d; best = a.tz }
  }
  return best
}
let guessed = 0
for (const k of keep) {
  const [icao, iata, , , , lat, lon] = k.e
  let tz = byIcao.get(icao) ?? byIata.get(iata)
  if (!tz) { tz = nearest(lat, lon); guessed++ }
  k.e.push(tz)
}
console.log(`${guessed} time zones taken from the nearest airport`)
keep.sort((a, b) => (a.type === b.type ? a.e[1].localeCompare(b.e[1]) : a.type === 'large_airport' ? -1 : 1))
writeFileSync(out, '[\n' + keep.map((k) => JSON.stringify(k.e)).join(',\n') + '\n]\n')
console.log(`${keep.length} airports (${keep.filter((k) => k.type === 'large_airport').length} large) -> ${out}`)
