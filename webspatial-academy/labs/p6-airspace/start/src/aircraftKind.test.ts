import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aircraftKind } from './aircraftKind.ts'

test('ICAO types from the SFO sample map to sensible kinds', () => {
  const cases: [string, string, string][] = [
    ['B738', 'A3', 'airliner'], ['B38M', 'A3', 'airliner'], ['A21N', 'A3', 'airliner'], ['A319', 'A3', 'airliner'],
    ['B789', 'A5', 'heavy'], ['B77W', 'A5', 'heavy'], ['A332', 'A5', 'heavy'], ['B763', 'A5', 'heavy'],
    ['E75L', 'A3', 'regional'], ['CRJ2', 'A2', 'regional'], ['E135', 'A2', 'regional'], ['BCS3', 'A3', 'regional'],
    ['GLEX', 'A3', 'bizjet'], ['GL5T', 'A3', 'bizjet'], ['C68A', 'A2', 'bizjet'], ['E55P', 'A1', 'bizjet'], ['G280', 'A2', 'bizjet'],
    ['C172', 'A1', 'light'], ['SR22', 'A1', 'light'], ['PC12', 'A1', 'light'], ['PA30', 'A1', 'light'], ['RV6', 'A1', 'light'],
    ['AS65', 'A7', 'heli'], ['R44', '', 'heli'], ['EC35', '', 'heli'],
  ]
  for (const [t, c, want] of cases) assert.equal(aircraftKind(t, c), want, `${t}/${c}`)
})

test('turboprops reporting A2 are light aircraft, not regional jets', () => {
  for (const t of ['B350', 'BE20', 'PC12', 'C208', 'TBM9', 'P46T']) assert.equal(aircraftKind(t, 'A2'), 'light', t)
  assert.equal(aircraftKind('E35L', 'A2'), 'bizjet')
  assert.equal(aircraftKind('DH8D', 'A2'), 'regional') // Dash 8 stays regional
})

test('falls back to the ADS-B category, then to a default', () => {
  assert.equal(aircraftKind(undefined, 'A5'), 'heavy')
  assert.equal(aircraftKind(undefined, 'A7'), 'heli')
  assert.equal(aircraftKind(undefined, 'C1'), 'vehicle')
  assert.equal(aircraftKind(undefined, 'C2'), 'vehicle')
  assert.equal(aircraftKind('ZZZZ', undefined), 'light')
  assert.equal(aircraftKind(undefined, undefined), 'airliner')
})
