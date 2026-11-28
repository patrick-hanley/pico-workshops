// Polls the live adsb.lol feed. A failed poll keeps showing the last live traffic (flagged with the
// error and its age) and backs off; the bundled fixture only appears if live data never arrived. Polling stops while `enabled` is false (e.g. during replay) to spare adsb.lol's rate limit.
import { useEffect, useRef, useState } from 'react'
import { type FlightSnapshot } from './types.ts'
import { fetchLiveFlights, nextDelay, normalizeAdsb, onPollError } from './flights.ts'
import sample from './data/sfo-sample.json'

const FIXTURE_FLIGHTS = normalizeAdsb(sample)
export function useFlightFeed(intervalMs = 5000, enabled = true): FlightSnapshot | null {
  const [snapshot, setSnapshot] = useState<FlightSnapshot | null>(null)
  // Survives pausing (replay) so resuming live doesn't forget the last good data.
  const lastLiveAt = useRef<number | null>(null)

  useEffect(() => {
    if (!enabled) return
    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let failures = 0

    const poll = async () => {
      if (ctrl.signal.aborted) return
      try {
        const flights = await fetchLiveFlights(ctrl.signal)
        if (ctrl.signal.aborted) return
        failures = 0
        lastLiveAt.current = Date.now()
        setSnapshot({ flights, fetchedAt: lastLiveAt.current, source: 'live' })
      } catch (err) {
        if (ctrl.signal.aborted) return
        failures++
        const error = err instanceof Error ? err.message : String(err)
        setSnapshot((last) => onPollError(last, lastLiveAt.current, error, Date.now(), FIXTURE_FLIGHTS))
      }
      // Next poll only after this one finishes: requests never overlap.
      if (!ctrl.signal.aborted) timer = setTimeout(poll, nextDelay(intervalMs, failures))
    }

    void poll()
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [intervalMs, enabled])

  return snapshot
}
