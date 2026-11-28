// Desktop 3D preview of the Home scene (a photoreal teacup is SFO, planes fly over a wooden table),
// for presentations without the PICO emulator. Same models, same geo mapping, same plane sizing and
// placement rules as HomeScene.tsx / AircraftEntity.tsx, rendered with three.js.
// Open http://localhost:5306/preview.html while `npm run dev` is running. Options:
//   ?size=2.5 (plane size multiplier)  ?alt=6 (altitude exaggeration)  ?demo (never use live data)
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { DIORAMA_WIDTH_M, advance, toDiorama, trackToYaw } from './geo.ts'
import { fetchLiveFlights, normalizeAdsb } from './flights.ts'
import { clampToDisc } from './aircraft3d.ts'
import { buildPlane, loadFamilies, planeLength } from './planeFactory.ts'
import type { TypeInfo } from './aircraftTypes.ts'
import type { Flight } from './types.ts'
import sample from './data/sfo-sample.json'

const params = new URLSearchParams(location.search)
const AIRCRAFT_SCALE = Number(params.get('size') ?? 2.5)
const EXAGGERATION = Number(params.get('alt') ?? 6)
const HALF = DIORAMA_WIDTH_M / 2
const CUP_SCALE = 0.55
const COFFEE_Y = 0.0555 * CUP_SCALE // "ground level" for traffic = coffee surface
const MAX_ALT_M = HALF * 2 - 0.03
const FIXTURE_LOOP_S = 150

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.setSize(innerWidth, innerHeight)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
document.body.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x1a1d23)
scene.fog = new THREE.Fog(0x1a1d23, 0.6, 1.6)
const pmrem = new THREE.PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2)
sun.position.set(0.25, 0.4, 0.15)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
Object.assign(sun.shadow.camera, { left: -0.25, right: 0.25, top: 0.25, bottom: -0.25, near: 0.05, far: 1 })
sun.shadow.bias = -0.0004
scene.add(sun)

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.01, 3)
camera.position.set(0.17, 0.12, 0.2)
const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(0, 0.035, 0)
controls.enableDamping = true
controls.autoRotate = true
controls.autoRotateSpeed = 0.5
controls.maxPolarAngle = Math.PI * 0.49
controls.minDistance = 0.08
controls.maxDistance = 0.9
addEventListener('keydown', (e) => {
  if (e.code === 'Space') controls.autoRotate = !controls.autoRotate
  if (e.key.toLowerCase() === 'h') document.getElementById('hud')!.style.display = document.getElementById('hud')!.style.display === 'none' ? '' : 'none'
})
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
})

const loader = new GLTFLoader()
const castAndReceive = (o: THREE.Object3D, receive = true) =>
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = receive }
  })

const table = (await loader.loadAsync('/models/table.glb')).scene
castAndReceive(table)
table.traverse((c) => { c.castShadow = false })
scene.add(table)
const cup = (await loader.loadAsync('/models/teacup.glb')).scene
cup.scale.setScalar(CUP_SCALE)
cup.rotation.y = -Math.PI / 2 // handle toward the viewer's right, same as the headset scene
cup.position.y = 0.0005
castAndReceive(cup)
scene.add(cup)

const families = await loadFamilies()

// ---------- traffic ----------
const FIXTURE = normalizeAdsb(sample)
let flights: Flight[] = FIXTURE
let fetchedAt = Date.now()
let source: 'live' | 'sample' = 'sample'
const startedAt = Date.now()

async function poll() {
  if (params.has('demo')) return
  try {
    flights = await fetchLiveFlights()
    fetchedAt = Date.now()
    source = 'live'
  } catch {
    /* keep whatever we have (fixture loops) */
  }
  setTimeout(poll, 5000)
}
void poll()

const planes = new Map<string, { obj: THREE.Object3D; info: TypeInfo; halfHeight: number; r: number }>()

function project(f: Flight, dtSec: number): Flight {
  if (f.onGround) return f
  const { lat, lon } = advance(f.lat, f.lon, f.trackDeg, f.groundSpeedKt, dtSec)
  return { ...f, lat, lon, altFt: Math.max(0, f.altFt + (f.verticalRateFpm * dtSec) / 60) }
}

function placeFlights(now: number) {
  // Live: dead-reckon from the last poll (max 30 s). Sample: loop the recorded minute forever.
  const dt = source === 'live' ? Math.min((now - fetchedAt) / 1000, 30) : ((now - startedAt) / 1000) % FIXTURE_LOOP_S
  const seen = new Set<string>()
  for (const base of flights) {
    if (base.onGround) continue // at the cup, "ground" is the coffee surface
    const f = project(base, dt)
    let pl = planes.get(f.hex)
    if (!pl) {
      const built = buildPlane(families, f)
      pl = { obj: built.obj, info: built.info, halfHeight: built.halfHeight, r: families.meta[built.family]?.footprintR ?? 0.7 }
      scene.add(pl.obj)
      planes.set(f.hex, pl)
    }
    const o = pl.obj
    const len = planeLength(pl.info, 0.008 * AIRCRAFT_SCALE) // true relative sizes; A320 = 8 mm x size
    const raw = toDiorama(f.lat, f.lon, f.altFt, EXAGGERATION)
    const p = clampToDisc(raw.x, raw.z, HALF - pl.r * len)
    const y = COFFEE_Y + Math.min(raw.y, MAX_ALT_M - COFFEE_Y) + pl.halfHeight * len
    o.scale.setScalar(len)
    o.position.set(p.x, y, p.z)
    o.rotation.y = trackToYaw(f.trackDeg)
    seen.add(f.hex)
  }
  for (const [hex, pl] of planes) if (!seen.has(hex)) { scene.remove(pl.obj); planes.delete(hex) }
  return seen.size
}

const status = document.getElementById('status')!
let lastHud = 0
renderer.setAnimationLoop(() => {
  const now = Date.now()
  const n = placeFlights(now)
  if (now - lastHud > 1000) {
    lastHud = now
    status.textContent = `${n} aircraft within 30 nm · ${source === 'live' ? 'live ADS-B (adsb.lol)' : 'recorded sample traffic, looping'}`
  }
  controls.update()
  renderer.render(scene, camera)
})
