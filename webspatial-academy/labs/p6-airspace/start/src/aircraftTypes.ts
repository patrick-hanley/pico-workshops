// ICAO aircraft type designator -> which 3D model family to draw and the aircraft's real length.
// Pure, unit-tested. Lengths are the manufacturers' published overall lengths in metres, so planes
// keep their true relative sizes (an A380 is 1.9x an A320, a Cessna 172 is a fifth of one).
// Model families are the GLBs in public/models/types/ (see tools/models/gen-types.mjs).
import { aircraftKind, type AircraftKind } from './aircraftKind.ts'

export type Family = 'narrow' | 'b757' | 'wide' | 'b747' | 'a380' | 'ejet' | 'crj' | 'turboprop' | 'bizjet' | 'ga' | 'heli'
export const FAMILIES: readonly Family[] = ['narrow', 'b757', 'wide', 'b747', 'a380', 'ejet', 'crj', 'turboprop', 'bizjet', 'ga', 'heli']

export interface TypeInfo { family: Family; lengthM: number }

// [family, length m, ...type codes]
const TABLE: [Family, number, ...string[]][] = [
  ['narrow', 31.4, 'A318'], ['narrow', 33.8, 'A319', 'A19N'], ['narrow', 37.6, 'A320', 'A20N'], ['narrow', 44.5, 'A321', 'A21N'],
  ['narrow', 35, 'BCS1'], ['narrow', 38.7, 'BCS3'], ['narrow', 30.5, 'B732'], ['narrow', 33.4, 'B733'], ['narrow', 36.4, 'B734'],
  ['narrow', 31, 'B735'], ['narrow', 29.8, 'B736'], ['narrow', 33.6, 'B737'], ['narrow', 35.6, 'B37M'], ['narrow', 39.5, 'B738', 'B38M'],
  ['narrow', 42.1, 'B739', 'B39M'], ['narrow', 43.8, 'B3XM'], ['narrow', 37.8, 'B712'], ['narrow', 45.1, 'MD82', 'MD83', 'MD87', 'MD88'],
  ['narrow', 46.5, 'MD90'], ['narrow', 39.3, 'C919'], ['narrow', 36.4, 'B721', 'B722'],
  ['b757', 47.3, 'B752'], ['b757', 54.4, 'B753'],
  ['wide', 48.5, 'B762'], ['wide', 54.9, 'B763'], ['wide', 61.4, 'B764'], ['wide', 63.7, 'B772', 'B77L'], ['wide', 73.9, 'B773', 'B77W'],
  ['wide', 56.7, 'B788'], ['wide', 62.8, 'B789'], ['wide', 68.3, 'B78X'], ['wide', 58.8, 'A332', 'A338'], ['wide', 63.7, 'A333', 'A339'],
  ['wide', 63.7, 'A343'], ['wide', 66.8, 'A359'], ['wide', 73.8, 'A35K'], ['wide', 46.7, 'A310'], ['wide', 54.1, 'A306'],
  ['wide', 61.6, 'MD11'], ['wide', 55.5, 'DC10'], ['wide', 54.2, 'L101'],
  ['b747', 70.7, 'B744', 'B74S'], ['b747', 76.3, 'B748'], ['b747', 70.4, 'B742', 'B743'],
  ['a380', 72.7, 'A388'],
  ['ejet', 29.9, 'E170', 'E145'], ['ejet', 31.7, 'E75L', 'E75S', 'E175'], ['ejet', 36.2, 'E190', 'E290'], ['ejet', 38.7, 'E195'], ['ejet', 41.5, 'E295'],
  ['ejet', 26.3, 'E135', 'E140'], ['ejet', 29.9, 'E45X'],
  ['crj', 26.8, 'CRJ1', 'CRJ2'], ['crj', 32.5, 'CRJ7'], ['crj', 36.2, 'CRJ9'], ['crj', 39.1, 'CRJX'],
  ['turboprop', 32.8, 'DH8D'], ['turboprop', 22.3, 'DH8A', 'DH8B'], ['turboprop', 25.7, 'DH8C'], ['turboprop', 27.2, 'AT72', 'AT75', 'AT76', 'AT73'],
  ['turboprop', 19.7, 'SF34'], ['turboprop', 14.2, 'B350', 'BE20', 'BE30'], ['turboprop', 20, 'E120'], ['turboprop', 19.3, 'JS41'], ['turboprop', 15.8, 'DHC6'],
  ['turboprop', 14.4, 'PC12'], ['turboprop', 11.5, 'C208'],
  ['bizjet', 14.4, 'C25A', 'C25B', 'C25C', 'C25M'], ['bizjet', 12.2, 'C510', 'C525'], ['bizjet', 14.9, 'C550', 'C560'], ['bizjet', 16.9, 'C56X'],
  ['bizjet', 19.4, 'C680', 'C68A'], ['bizjet', 22, 'C750'], ['bizjet', 26.9, 'GLF4', 'GLF3'], ['bizjet', 29.4, 'GLF5', 'GLF6'], ['bizjet', 20.2, 'G280', 'FA50'],
  ['bizjet', 30.4, 'GLEX', 'GL5T', 'GL6T', 'GL7T'], ['bizjet', 26.2, 'FA7X', 'FA8X'], ['bizjet', 20.2, 'F900', 'F2TH'], ['bizjet', 17.7, 'LJ35', 'LJ45', 'LJ75', 'LJ60'],
  ['bizjet', 16.8, 'E55P', 'E550'], ['bizjet', 12.8, 'E50P'], ['bizjet', 15.6, 'H25B', 'H25C'], ['bizjet', 20.9, 'CL60', 'CL30', 'CL35'],
  ['bizjet', 17.3, 'PC24'], ['bizjet', 13, 'HDJT'], ['bizjet', 9.4, 'SF50'], ['bizjet', 17.8, 'ASTR', 'G150', 'G200'],
  ['ga', 8.3, 'C172', 'C72R', 'C177'], ['ga', 8.8, 'C182', 'C82R', 'C185'], ['ga', 7.3, 'C150', 'C152'], ['ga', 8.6, 'C206', 'T206', 'C210', 'T210'], ['ga', 8.2, 'C140', 'C170'],
  ['ga', 7.2, 'P28A', 'P28B', 'P28R', 'PA28'], ['ga', 7.9, 'SR20', 'SR22', 'S22T'], ['ga', 8.7, 'PA46', 'PA34'], ['ga', 8.4, 'PA44', 'PA32', 'PA24', 'PA22', 'PA18'],
  ['ga', 8, 'BE35', 'BE36', 'BE33', 'BE58', 'BE55'], ['ga', 7.4, 'M20P', 'M20J', 'M20T'], ['ga', 8.1, 'DA40', 'DA42', 'DA62'], ['ga', 6.1, 'RV6', 'RV7', 'RV8', 'RV10', 'RV12'],
  ['ga', 9.6, 'TBM7', 'TBM8', 'TBM9', 'P46T', 'PC21'], ['ga', 7, 'J3', 'CH7A', 'ULAC', 'GLID', 'GLIM'],
  ['heli', 8.8, 'R22'], ['heli', 9.2, 'R44'], ['heli', 9.9, 'R66'], ['heli', 11.9, 'B06', 'B206'], ['heli', 12.9, 'AS50', 'AS55', 'EC30'],
  ['heli', 12.7, 'B407', 'B427', 'B429'], ['heli', 12, 'EC35', 'EC45', 'H135', 'H145'], ['heli', 19.5, 'H60', 'S70'], ['heli', 16, 'S76'],
  ['heli', 13, 'A109', 'A119'], ['heli', 17.5, 'A139', 'S92'], ['heli', 9.8, 'MD52', 'MD50', 'EXPL'], ['heli', 12, 'B412', 'B212', 'UH1'],
]
const BY_TYPE = new Map<string, TypeInfo>()
for (const [family, lengthM, ...codes] of TABLE) for (const c of codes) BY_TYPE.set(c, { family, lengthM })

// Typical when the exact type is unknown, by the coarse kind from src/aircraftKind.ts.
const FALLBACK: Record<AircraftKind, TypeInfo> = {
  heavy: { family: 'wide', lengthM: 63 },
  airliner: { family: 'narrow', lengthM: 38 },
  regional: { family: 'ejet', lengthM: 31 },
  bizjet: { family: 'bizjet', lengthM: 17 },
  light: { family: 'ga', lengthM: 8 },
  heli: { family: 'heli', lengthM: 11 },
  vehicle: { family: 'ga', lengthM: 4 },
}

export function typeInfo(type?: string, category?: string): TypeInfo {
  const t = type?.toUpperCase()
  const exact = t ? BY_TYPE.get(t) : undefined
  if (exact) return exact
  return FALLBACK[aircraftKind(type, category)]
}
