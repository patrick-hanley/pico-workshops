import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AIRPORTS, airportByCode, defaultAirportFor, searchAirports, shortName } from './airports.ts'

test('the list is big and well formed', () => {
  assert.ok(AIRPORTS.length > 2000, `${AIRPORTS.length} airports`)
  for (const a of AIRPORTS) {
    assert.match(a.iata, /^[A-Z]{3}$/)
    assert.ok(Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180, a.iata)
  }
})

test('lookup by IATA or ICAO, any case', () => {
  assert.equal(airportByCode('sfo')?.icao, 'KSFO')
  assert.equal(airportByCode('EGLL')?.iata, 'LHR')
  assert.equal(airportByCode(' jfk ')?.city, 'New York')
  assert.equal(airportByCode('ZZZ'), undefined)
  assert.equal(airportByCode(''), undefined)
})

test('search ranks exact codes first, then cities and names', () => {
  assert.equal(searchAirports('oak')[0].iata, 'OAK')
  assert.equal(searchAirports('heathrow')[0].iata, 'LHR')
  assert.ok(searchAirports('tokyo').some((a) => a.iata === 'HND'))
  assert.ok(searchAirports('zurich').some((a) => a.iata === 'ZRH'), 'accents fold: Zürich')
  assert.equal(searchAirports('', 3).map((a) => a.iata).join(), 'SFO,OAK,SJC')
  assert.deepEqual(searchAirports('qqqqqq'), [])
})

test('new cups get the Bay Area first, skipping airports already used', () => {
  assert.equal(defaultAirportFor(0).iata, 'SFO')
  assert.equal(defaultAirportFor(1, ['SFO']).iata, 'OAK')
  assert.equal(defaultAirportFor(2, ['SFO', 'OAK']).iata, 'SJC')
})

test('short names drop "Airport"', () => {
  assert.equal(shortName(airportByCode('SFO')!), 'San Francisco International')
  assert.equal(shortName(airportByCode('LHR')!), 'London Heathrow')
})
