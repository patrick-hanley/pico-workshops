// Desktop 3D preview of the Home scene: photoreal teacups on a wooden table, each cup an airport, with
// that airport's traffic flying around and over it. For presentations without the PICO emulator. Same
// models, geo mapping, plane sizing and placement rules as HomeScene.tsx / AircraftEntity.tsx, rendered
// with three.js.
// Open http://localhost:5306/preview.html while `npm run dev` is running. Options:
//   ?airports=SFO,OAK,SJC (the cups, left to right)  ?size=2.5 (plane size)  ?alt=6 (altitude stretch)
//   ?demo (never use live data: sample traffic recorded at SFO, turned a little for each other cup)
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import '@pico/theme/pico.css'
import './stage.css'
import { DIORAMA_WIDTH_M, SFO, advance, toDiorama, trackToYaw } from './geo.ts'
import { normalizeAdsb } from './flights.ts'
import { clampToDisc } from './aircraft3d.ts'
import { buildPlane, loadFamilies, planeLength } from './planeFactory.ts'
import { decodeTaggedFrame } from './replay.ts'
import { airportByCode, defaultAirportFor, type Airport } from './airports.ts'
import { cupLabel, pickerOpen, type CupLabel } from './cupUi.ts'
import type { TypeInfo } from './aircraftTypes.ts'
import type { Flight } from './types.ts'
import sample from './data/sfo-sample.json'

const params = new URLSearchParams(location.search)
const AIRCRAFT_SCALE = Number(params.get('size') ?? 2.5)
const EXAGGERATION = Number(params.get('alt') ?? 6)
const DEMO = params.has('demo')
const HALF = DIORAMA_WIDTH_M / 2
const CUP_SCALE = 0.55
const COFFEE_Y = 0.0555 * CUP_SCALE // "ground level" for traffic = coffee surface
const SAUCER_R = 0.0745 * CUP_SCALE
const SPACING = 0.16 // m between cup centres
const FIXTURE_LOOP_S = 150
const LIVE_POLL_MS = 3000
const MAX_CUPS = 8
const STORE = 'p6-preview-airports'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const statusEl = $<HTMLParagraphElement>('status')
const pref = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } },
}

// ---------- renderer, camera, lights ----------
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
document.body.prepend(renderer.domElement)

const BG = 0x15161b
const scene = new THREE.Scene()
scene.background = new THREE.Color(BG)
scene.fog = new THREE.Fog(BG, 0.6, 1.6)
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.bias = -0.0004
scene.add(sun, sun.target)

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.01, 6)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.autoRotate = true
controls.autoRotateSpeed = 0.5
controls.maxPolarAngle = Math.PI * 0.49
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest('input, select') || pickerOpen()) return
  if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); controls.autoRotate = !controls.autoRotate }
  if (e.key.toLowerCase() === 'h') for (const id of ['panel', 'status', 'labels']) $(id).classList.toggle('hidden')
})
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
})

const loader = new GLTFLoader()
const table = (await loader.loadAsync('/models/table.glb')).scene
table.traverse((c) => { if ((c as THREE.Mesh).isMesh) c.receiveShadow = true })
scene.add(table)
const cupModel = (await loader.loadAsync('/models/teacup.glb')).scene
cupModel.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true } })
const families = await loadFamilies()

// ---------- cups ----------
interface PlaneObj { obj: THREE.Object3D; info: TypeInfo; halfHeight: number; r: number }
interface Cup {
  airport: Airport
  group: THREE.Group        // at the cup's place on the table; planes are its children
  model: THREE.Object3D
  planes: Map<string, PlaneObj>
  label: CupLabel
  shown: number
}
let cups: Cup[] = []
let radius = HALF // each cup's traffic disc, metres
let firstLayout = true

function makeCup(airport: Airport): Cup {
  const group = new THREE.Group()
  const model = cupModel.clone(true)
  model.scale.setScalar(CUP_SCALE)
  model.rotation.y = -Math.PI / 2 // handle toward the viewer's right, same as the headset scene
  model.position.y = 0.0005
  group.add(model)
  scene.add(group)
  const cup: Cup = {
    airport, group, model, planes: new Map(), shown: -1,
    label: cupLabel(airport, {
      change: (a) => {
        cup.airport = a
        clearPlanes(cup)
        cup.label.setAirport(a)
        cup.shown = -1
        save()
        livePollAt = 0
      },
      remove: () => removeCup(cup),
    }),
  }
  $('labels').append(cup.label.el)
  return cup
}

function clearPlanes(c: Cup) {
  for (const p of c.planes.values()) c.group.remove(p.obj)
  c.planes.clear()
}

function removeCup(c: Cup) {
  clearPlanes(c)
  scene.remove(c.group)
  c.label.el.remove()
  cups = cups.filter((x) => x !== c)
  save()
  arrange()
}

function addCup(a?: Airport) {
  if (cups.length >= MAX_CUPS) return
  cups.push(makeCup(a ?? defaultAirportFor(cups.length, cups.map((c) => c.airport.iata))))
  save()
  arrange()
  livePollAt = 0
}

const save = () => pref.set(STORE, cups.map((c) => c.airport.iata).join(','))

// Cups in a row (two rows past four), the table grown to fit, each cup's traffic disc shrunk so
// neighbours overlap little, and the camera pulled back to see it all.
function arrange() {
  const n = cups.length
  const rows = n > 4 ? 2 : 1
  const perRow = Math.ceil(n / rows)
  cups.forEach((c, i) => {
    const row = Math.floor(i / perRow), col = i % perRow
    const inRow = row === rows - 1 ? n - perRow * (rows - 1) : perRow
    c.group.position.set((col - (inRow - 1) / 2) * SPACING, 0, rows === 1 ? 0 : (row - 0.5) * SPACING)
  })
  radius = n > 1 ? Math.min(HALF, SPACING * 0.6) : HALF
  const extentX = ((perRow - 1) / 2) * SPACING + radius
  const extentZ = ((rows - 1) / 2) * SPACING + radius
  const reach = Math.max(HALF, Math.hypot(extentX, extentZ) * 0.92)
  const k = reach / HALF
  table.scale.setScalar(k)
  sun.position.set(0.25 * k, 0.4 * k, 0.15 * k)
  Object.assign(sun.shadow.camera, { left: -0.25 * k, right: 0.25 * k, top: 0.25 * k, bottom: -0.25 * k, near: 0.05, far: 1.2 * k })
  sun.shadow.camera.updateProjectionMatrix()
  scene.fog = new THREE.Fog(BG, 0.6 * k, 1.6 * k)
  controls.minDistance = 0.08
  controls.maxDistance = 0.9 * k
  if (firstLayout) { // frame the row of cups once; after that the camera is the viewer's
    const dir = new THREE.Vector3(0.17, 0.12, 0.2)
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect)
    const fit = (extentX + 0.02) / Math.tan(hfov / 2) // distance at which the row fills the width
    camera.position.copy(dir.setLength(Math.max(dir.length(), fit * 1.05)))
    controls.target.set(0, 0.035, 0)
    firstLayout = false
  }
  $<HTMLButtonElement>('add').disabled = n >= MAX_CUPS
  statusEl.textContent = n ? '' : 'No cups on the table. Add one from the panel.'
}

// ---------- traffic ----------
// Live: newest frames from the dev server's recorder (GET /live), which is the only thing on this
// machine that calls adsb.lol. Demo, or before live data arrives: SFO's recorded sample minute, looped;
// other cups get it turned a little so they don't look identical, and the status line says so.
const FIXTURE = normalizeAdsb(sample)
const live = new Map<string, { flights: Flight[]; at: number }>()
const startedAt = Date.now()
let livePollAt = 0
let liveOk = false
let liveInFlight = false

async function pollLive(now: number) {
  if (DEMO || now < livePollAt || !cups.length || liveInFlight) return
  livePollAt = now + LIVE_POLL_MS
  liveInFlight = true
  try {
    const res = await fetch(`/live?airports=${[...new Set(cups.map((c) => c.airport.icao))].join(',')}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    for (const line of (await res.text()).split('\n')) {
      const d = line ? decodeTaggedFrame(line) : null
      if (d) live.set(d.airport, { flights: d.frame.flights, at: d.frame.t })
    }
    liveOk = true
  } catch {
    liveOk = false
  } finally {
    liveInFlight = false
  }
}

function project(f: Flight, dtSec: number): Flight {
  if (f.onGround) return f
  const { lat, lon } = advance(f.lat, f.lon, f.trackDeg, f.groundSpeedKt, dtSec)
  return { ...f, lat, lon, altFt: Math.max(0, f.altFt + (f.verticalRateFpm * dtSec) / 60) }
}

// Sample traffic re-centred on another airport and turned by `deg`, so it reads as that cup's.
function sampleFor(index: number, a: Airport, dtSec: number): Flight[] {
  const deg = index * 137.5
  const t = (deg * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t)
  return FIXTURE.map((f0) => {
    const f = project(f0, dtSec)
    const de = (f.lon - SFO.lon) * Math.cos((SFO.lat * Math.PI) / 180), dn = f.lat - SFO.lat
    const e2 = de * cos - dn * sin, n2 = de * sin + dn * cos
    return { ...f, lat: a.lat + n2, lon: a.lon + e2 / Math.cos((a.lat * Math.PI) / 180), trackDeg: (f.trackDeg + deg) % 360 }
  })
}

type Source = 'live' | 'sample' | 'waiting'
function flightsFor(c: Cup, index: number, now: number): { flights: Flight[]; source: Source } {
  const l = live.get(c.airport.icao)
  if (!DEMO && l && now - l.at < 120_000) {
    const dt = Math.min((now - l.at) / 1000, 30)
    return { flights: l.flights.map((f) => project(f, dt)), source: 'live' }
  }
  const loop = ((now - startedAt) / 1000) % FIXTURE_LOOP_S
  if (DEMO || !liveOk) return { flights: sampleFor(index, c.airport, loop), source: 'sample' }
  return { flights: [], source: 'waiting' }
}

const MAX_ALT_M = () => radius * 2 - 0.03
function placeFlights(c: Cup, index: number, now: number): Source {
  const { flights, source } = flightsFor(c, index, now)
  const k = radius / HALF // the whole region shrinks with the disc
  const seen = new Set<string>()
  for (const f of flights) {
    if (f.onGround) continue // at the cup, "ground" is the coffee surface
    let pl = c.planes.get(f.hex)
    if (!pl) {
      const built = buildPlane(families, f)
      pl = { obj: built.obj, info: built.info, halfHeight: built.halfHeight, r: families.meta[built.family]?.footprintR ?? 0.7 }
      c.group.add(pl.obj)
      c.planes.set(f.hex, pl)
    }
    const len = planeLength(pl.info, 0.008 * AIRCRAFT_SCALE) // true relative sizes; A320 = 8 mm x size
    const raw = toDiorama(f.lat, f.lon, f.altFt, EXAGGERATION, c.airport)
    const p = clampToDisc(raw.x * k, raw.z * k, radius - pl.r * len)
    const y = COFFEE_Y + Math.min(raw.y * k, MAX_ALT_M() - COFFEE_Y) + pl.halfHeight * len
    pl.obj.scale.setScalar(len)
    pl.obj.position.set(p.x, y, p.z)
    pl.obj.rotation.y = trackToYaw(f.trackDeg)
    seen.add(f.hex)
  }
  for (const [hex, pl] of c.planes) if (!seen.has(hex)) { c.group.remove(pl.obj); c.planes.delete(hex) }
  if (seen.size !== c.shown) {
    c.shown = seen.size
    c.label.setMeta(source === 'waiting' ? 'waiting for traffic…' : seen.size ? `${seen.size} aircraft` : 'no aircraft right now')
  }
  return source
}

// Labels sit on the table just in front of each saucer, facing the screen.
const v = new THREE.Vector3()
function placeLabels() {
  for (const c of cups) {
    v.set(c.group.position.x, 0, c.group.position.z + SAUCER_R + 0.01).project(camera)
    const el = c.label.el
    const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1
    el.style.visibility = visible ? '' : 'hidden'
    el.style.left = `${((v.x + 1) / 2) * innerWidth}px`
    el.style.top = `${((1 - v.y) / 2) * innerHeight}px`
  }
}

// ---------- start ----------
const initial = (params.get('airports') ?? pref.get(STORE) ?? 'SFO,OAK,SJC').split(',').map((c) => airportByCode(c)).filter((a): a is Airport => !!a)
for (const a of (initial.length ? initial : [airportByCode('SFO')!]).slice(0, MAX_CUPS)) cups.push(makeCup(a))
arrange()
$('add').addEventListener('click', () => addCup())

let lastHud = 0
renderer.setAnimationLoop(() => {
  const now = Date.now()
  void pollLive(performance.now())
  const sources = cups.map((c, i) => placeFlights(c, i, now))
  if (now - lastHud > 500) {
    lastHud = now
    const n = cups.reduce((s, c) => s + Math.max(0, c.shown), 0)
    $('count').textContent = `${n} aircraft over ${cups.length} ${cups.length === 1 ? 'cup' : 'cups'}`
    $('source').textContent = DEMO || sources.every((s) => s === 'sample')
      ? 'Sample traffic recorded at SFO, looping (turned for each other airport).'
      : sources.includes('waiting')
        ? 'Live ADS-B from adsb.lol. New airports start recording now; their traffic appears within a minute.'
        : 'Live ADS-B from adsb.lol, within 30 nm of each airport.'
  }
  controls.update()
  placeLabels()
  renderer.render(scene, camera)
})

// Test hook for headless checks (harmless in normal use).
;(window as unknown as Record<string, unknown>).__p6 = { cups: () => cups.map((c) => ({ airport: c.airport.iata, shown: c.shown })) }
