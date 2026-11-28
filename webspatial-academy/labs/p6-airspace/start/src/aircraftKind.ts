// What an aircraft looks like, from its ICAO type designator (e.g. B738) or, failing that, its ADS-B
// emitter category (A1 light .. A5 heavy, A7 rotorcraft, C1/C2 airport vehicles). Pure, unit-tested.

export type AircraftKind = 'heavy' | 'airliner' | 'regional' | 'bizjet' | 'light' | 'heli' | 'vehicle'

// First matching prefix wins, so longer / more specific prefixes come first.
const TYPE_PREFIXES: [string[], AircraftKind][] = [
  // Widebodies
  [['B74', 'B76', 'B77', 'B78', 'A30', 'A310', 'A33', 'A34', 'A35', 'A38', 'MD11', 'DC10', 'IL96'], 'heavy'],
  // Single/twin turboprops and piston twins that report category A2: shaped like light aircraft.
  [['BE', 'B350', 'PC12', 'C208', 'TBM', 'P46T', 'KODI', 'PA31', 'PA34', 'PA44', 'DA42', 'DA62'], 'light'],
  // Regional jets and turboprops
  [['E17', 'E19', 'E29', 'E75', 'E135', 'E145', 'CRJ', 'DH8', 'AT4', 'AT7', 'SF34', 'BCS'], 'regional'],
  // Business jets
  [['C25', 'C50', 'C51', 'C52', 'C55', 'C56', 'C65', 'C68', 'C70', 'C75', 'E50P', 'E55P', 'E35L', 'E545', 'E550', 'GLF', 'GL5', 'GL6', 'GL7', 'GLEX',
    'G150', 'G200', 'G280', 'CL30', 'CL35', 'CL60', 'F2TH', 'F900', 'FA7', 'FA8', 'FA5', 'LJ', 'H25', 'PRM1', 'HDJT', 'PC24', 'SF50'], 'bizjet'],
  // Narrowbody airliners
  [['A318', 'A319', 'A32', 'A21', 'A22', 'B71', 'B72', 'B73', 'B37', 'B38', 'B39', 'B3XM', 'B75', 'MD8', 'MD9', 'C919'], 'airliner'],
  // Helicopters
  [['R22', 'R44', 'R66', 'AS3', 'AS5', 'AS6', 'EC', 'H12', 'H13', 'H14', 'H16', 'H17', 'B06', 'B407', 'B412', 'B429', 'S76', 'A109', 'A139', 'A169', 'MD5'], 'heli'],
]

export function aircraftKind(type?: string, category?: string): AircraftKind {
  const t = type?.toUpperCase()
  if (t) for (const [prefixes, kind] of TYPE_PREFIXES) if (prefixes.some((p) => t.startsWith(p))) return kind
  switch (category?.toUpperCase()) {
    case 'A5': case 'A4': return 'heavy'
    case 'A3': return 'airliner'
    case 'A2': return 'regional'
    case 'A1': case 'B1': case 'B4': return 'light' // light aircraft, glider, ultralight
    case 'A7': return 'heli'
    case 'C1': case 'C2': case 'C3': return 'vehicle'
  }
  return t ? 'light' : 'airliner' // unknown type string = usually GA; nothing at all = assume airliner
}

// Relative size of each kind (airliner = 1), for both the flat map and the 3D models.
export const KIND_SCALE: Record<AircraftKind, number> = {
  heavy: 1.4, airliner: 1, regional: 0.82, bizjet: 0.62, light: 0.5, heli: 0.5, vehicle: 0.3,
}
