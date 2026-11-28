import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FAMILIES, typeInfo } from './aircraftTypes.ts'
import { airlineCode, liveryFor } from './liveries.ts'

test('known types map to the right family and real length', () => {
  assert.deepEqual(typeInfo('B738'), { family: 'narrow', lengthM: 39.5 })
  assert.deepEqual(typeInfo('a388'), { family: 'a380', lengthM: 72.7 })
  assert.equal(typeInfo('B77W').family, 'wide')
  assert.equal(typeInfo('B744').family, 'b747')
  assert.equal(typeInfo('E75L').family, 'ejet')
  assert.equal(typeInfo('CRJ9').family, 'crj')
  assert.equal(typeInfo('DH8D').family, 'turboprop')
  assert.equal(typeInfo('C172').family, 'ga')
  assert.equal(typeInfo('R44').family, 'heli')
})

test('relative sizes are true: A380 about twice an A320, C172 about a fifth', () => {
  const a320 = typeInfo('A320').lengthM
  assert.ok(Math.abs(typeInfo('A388').lengthM / a320 - 1.93) < 0.02)
  assert.ok(Math.abs(typeInfo('C172').lengthM / a320 - 0.22) < 0.02)
})

test('unknown or missing types fall back by category, always to a real family', () => {
  assert.equal(typeInfo(undefined, 'A5').family, 'wide')
  assert.equal(typeInfo(undefined, 'A7').family, 'heli')
  assert.equal(typeInfo('ZZZZ').family, 'ga') // unknown type string is usually general aviation
  assert.equal(typeInfo(undefined, undefined).family, 'narrow')
  for (const t of ['B738', 'ZZZZ', undefined, 'A5']) assert.ok(FAMILIES.includes(typeInfo(t as string).family))
})

test('airline codes come from the callsign prefix', () => {
  assert.equal(airlineCode('UAL1234'), 'UAL')
  assert.equal(airlineCode(' dal88 '), 'DAL')
  assert.equal(airlineCode('N123AB'), null)
  assert.equal(airlineCode(undefined), null)
})

test('liveries: airlines get their colours, GA gets a stable white-plus-accent, heli is not white-only', () => {
  const ual = liveryFor({ hex: 'a1b2c3', callsign: 'UAL42' }, 'narrow')
  assert.equal(ual.tail, '#1b3d94')
  const ga1 = liveryFor({ hex: 'abc123', callsign: 'N123AB' }, 'ga')
  const ga2 = liveryFor({ hex: 'abc123', callsign: 'N123AB' }, 'ga')
  assert.deepEqual(ga1, ga2)
  assert.equal(ga1.body, '#f1f2f0')
  // an airline callsign on a GA family (e.g. a company flight number on a Cessna) does not paint an airliner livery
  assert.notEqual(liveryFor({ hex: 'abc123', callsign: 'UAL42' }, 'ga').tail, '#1b3d94')
  assert.ok(liveryFor({ hex: 'zzzzzz' }, 'narrow').body.startsWith('#'))
})
