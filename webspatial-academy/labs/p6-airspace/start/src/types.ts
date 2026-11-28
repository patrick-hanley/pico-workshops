// One aircraft, normalized from the adsb.lol v2 feed (or the offline fixture).
export interface Flight {
  hex: string            // ICAO 24-bit address, stable id
  callsign: string       // trimmed `flight`, or registration, or hex
  type?: string          // ICAO type code, e.g. B763
  category?: string      // ADS-B emitter category: A1 light .. A5 heavy, A7 rotorcraft, C1/C2 vehicles
  lat: number
  lon: number
  altFt: number          // barometric altitude in ft, 0 when on the ground
  onGround: boolean
  groundSpeedKt: number
  trackDeg: number       // degrees true, 0 = north, clockwise
  verticalRateFpm: number
}

export type FeedSource = 'live' | 'fixture' | 'replay'

export interface FlightSnapshot {
  flights: Flight[]
  fetchedAt: number      // epoch ms when this snapshot was taken
  source: FeedSource
  error?: string         // why we fell back to the fixture, if we did
  timeScale?: number     // replay speed: simulated seconds per real second (0 = paused); live = 1
  simTime?: number       // replay: the moment in the past this snapshot shows (epoch ms)
}

// What the viewer controls. Shared by the control window and the diorama.
export interface ViewSettings {
  dioramaScale: number   // 1 = 0.4 m tabletop, 0.375 = 0.15 m coffee cup
  aircraftScale: number  // multiplier on aircraft model size, 0.5..4
  altitudeExaggeration: number // vertical stretch, 1..12
  showGround: boolean    // include aircraft on the ground
  view: 'map' | 'home'   // map = SFO map diorama; home = coffee cup on a table, planes land in the cup
}

export const DEFAULT_SETTINGS: ViewSettings = {
  dioramaScale: 1,
  aircraftScale: 1.5,
  altitudeExaggeration: 6,
  showGround: false,
  view: 'map',
}

// Replay: one recorded moment of the whole region.
export interface ReplayFrame {
  t: number              // epoch ms when this frame was observed
  flights: Flight[]
}
