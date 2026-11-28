// Airline colours for the 3D planes. Pure, unit-tested. The callsign's three-letter ICAO airline
// designator (UAL123, DAL88, SWA2701) picks a livery: body, tail fin, wing and engine colours.
// These are the dominant real colours, not exact paint schemes. Aircraft with no airline (general
// aviation, unknown) get a white aircraft with an accent colour taken from the hex code, so each
// stays the same colour for as long as it is on screen.
export interface Livery { body: string; tail: string; wing: string; engine: string }

const WING = '#c9ced4'
const ENG = '#9aa1a8'
const mk = (body: string, tail: string, wing = WING, engine = ENG): Livery => ({ body, tail, wing, engine })

const AIRLINES: Record<string, Livery> = {
  // North America
  UAL: mk('#e8ecf1', '#1b3d94'), AAL: mk('#b9c0c8', '#16365f'), DAL: mk('#eef0f2', '#c8102e'), SWA: mk('#2a4ba5', '#e8281e', '#2a4ba5'),
  ASA: mk('#eef1f4', '#00426a'), JBU: mk('#f3f6fa', '#0a2c6b'), HAL: mk('#f2f2f2', '#5a2a84'), FFT: mk('#f2f6f2', '#0f8f4c'),
  NKS: mk('#ffd100', '#ffd100', '#e6bd00'), AAY: mk('#f4f6f8', '#1b6fc8'), SCX: mk('#f0f2f4', '#e8710a'), MXY: mk('#f2f4f6', '#14b8c4'),
  SKW: mk('#e9edf1', '#3b4f73'), RPA: mk('#e9edf1', '#3b4f73'), EDV: mk('#eef0f2', '#c8102e'), QXE: mk('#eef1f4', '#00426a'),
  ASH: mk('#e9edf1', '#3b4f73'), CPZ: mk('#e9edf1', '#3b4f73'), ACA: mk('#f4f6f8', '#e31937'), WJA: mk('#f4f6f8', '#00a3ad'),
  UPS: mk('#e9e6df', '#4a2c10', '#bfb8ad'), FDX: mk('#f1f1f3', '#4d148c'), GTI: mk('#f3f4f6', '#1d4f91'), ATN: mk('#f3f4f6', '#1d4f91'),
  // Latin America
  AMX: mk('#f2f4f6', '#0b2a5b'), VOI: mk('#7a2aa8', '#7a2aa8'), VIV: mk('#7ac143', '#7ac143'), AVA: mk('#f0f2f4', '#d52b1e'), LAN: mk('#f2f4f6', '#1b2a6b'),
  // Europe / Middle East
  BAW: mk('#eef0f4', '#1a2c6b'), AFR: mk('#eef1f6', '#002157'), DLH: mk('#f1f3f6', '#05164d'), KLM: mk('#e3eef8', '#00a1de'),
  VIR: mk('#c91c2c', '#c91c2c', '#c8ccd2'), SAS: mk('#eef0f4', '#16316b'), FIN: mk('#f0f3f7', '#1b3b80'), ICE: mk('#f0f3f6', '#1b4a8c'),
  IBE: mk('#eef0f2', '#c8102e'), TAP: mk('#eef0f2', '#1b7a43'), AZA: mk('#eef0f2', '#1b7a43'), SWR: mk('#f4f4f4', '#d52b1e'),
  THY: mk('#f2f3f5', '#c8102e'), UAE: mk('#f2f3f5', '#c8102e'), ETD: mk('#e9e1d2', '#a8873b'), QTR: mk('#e8e0e8', '#5c0632'),
  ELY: mk('#eef2f8', '#1b3a7a'), ETH: mk('#eef2ee', '#1f7a3a'), SAA: mk('#eef0f2', '#006f3c'),
  // Asia-Pacific
  ANA: mk('#f2f5fa', '#1e3f94'), JAL: mk('#f4f4f4', '#d6001c'), KAL: mk('#eef2f8', '#7aa7d1'), AAR: mk('#eef0f4', '#c8102e'),
  EVA: mk('#f2f4f2', '#00704a'), CAL: mk('#f2f4f6', '#c8102e'), CPA: mk('#eef2f1', '#006564'), SIA: mk('#e8ebf0', '#1b2d68'),
  CCA: mk('#f4f4f4', '#d81e1e'), CSN: mk('#f2f4f8', '#1b6fc8'), CES: mk('#f2f4f8', '#1b4a9e'), HVN: mk('#eef2f6', '#0b3c7a'),
  THA: mk('#e8e0f0', '#5a2a84'), MAS: mk('#f2f4f8', '#c8102e'), PAL: mk('#f2f4f8', '#1b3b8a'), AIC: mk('#f2f4f6', '#d0202f'),
  ANZ: mk('#eef0f2', '#101214'), QFA: mk('#f4f4f4', '#e0001a'), VOZ: mk('#f4f4f4', '#e0001a'), JST: mk('#f4f4f4', '#f26a1b'),
}

const ACCENTS = ['#c0392b', '#1f4e8c', '#2e7d32', '#d99a00', '#5b2a86', '#222a33', '#0e7c86']
const HELI_BODIES = ['#f1f2f0', '#c0392b', '#1f4e8c', '#222a33', '#e7e3d2']

// Cheap stable hash of the hex code (or any string).
function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export function airlineCode(callsign?: string): string | null {
  const m = /^([A-Z]{3})\d/.exec((callsign ?? '').trim().toUpperCase())
  return m ? m[1] : null
}

export function liveryFor(f: { hex: string; callsign?: string }, family: string): Livery {
  const code = airlineCode(f.callsign)
  const known = code ? AIRLINES[code] : undefined
  if (known && family !== 'ga' && family !== 'heli') return known
  const h = hash(f.hex)
  if (family === 'heli') return mk(HELI_BODIES[h % HELI_BODIES.length], '#2b3138', '#2b3138', '#1d2126')
  const accent = ACCENTS[h % ACCENTS.length]
  if (family === 'ga') return mk('#f1f2f0', accent, '#e6e8e6', '#2b3138')
  return mk('#eef0f2', accent) // airliner or bizjet with no airline callsign
}
