// Control window <-> diorama volume. Each scene is its own document, so state crosses on a
// BroadcastChannel. The control window is authoritative: it polls the feed and owns settings.
import type { FlightSnapshot, ViewSettings } from './types'

export type BusMessage =
  | { type: 'hello' }                                   // diorama opened, asks for current state
  | { type: 'snapshot'; snapshot: FlightSnapshot }
  | { type: 'settings'; settings: ViewSettings }
  | { type: 'select'; hex: string | null }              // highlight one aircraft

const CHANNEL = 'airspace'

export function openBus(onMessage: (m: BusMessage) => void) {
  const ch = new BroadcastChannel(CHANNEL)
  ch.onmessage = (e: MessageEvent<BusMessage>) => onMessage(e.data)
  return {
    post: (m: BusMessage) => ch.postMessage(m),
    close: () => ch.close(),
  }
}
