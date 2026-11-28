// three.js side of the realistic planes: loads the model families from public/models/types/ and builds
// one plane per aircraft, painted in its airline's colours (see liveries.ts). Used by photo3d.ts and
// preview3d.ts (the headset scene uses WebSpatial, which cannot recolour individual materials).
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FAMILIES, typeInfo, type Family, type TypeInfo } from './aircraftTypes.ts'
import { liveryFor, type Livery } from './liveries.ts'

export interface FamilyMeta { refLengthM: number; spanRatio: number; footprintR: number; halfHeight: number }
export interface Families { scenes: Map<Family, THREE.Object3D>; meta: Record<string, FamilyMeta> }

export const A320_LENGTH_M = 37.6 // the reference: "plane size 1" means an A320 is this size, others scale by real length

export async function loadFamilies(base = '/models/types'): Promise<Families> {
  const loader = new GLTFLoader()
  const meta = (await (await fetch(`${base}/manifest.json`)).json()) as Record<string, FamilyMeta>
  const scenes = new Map<Family, THREE.Object3D>()
  await Promise.all(FAMILIES.map(async (f) => scenes.set(f, (await loader.loadAsync(`${base}/${f}.glb`)).scene)))
  return { scenes, meta }
}

const paintCache = new Map<string, THREE.Object3D>()

// A unit-length plane of `family` painted with `livery`. Planes with the same family and colours share
// materials, so a busy sky costs a handful of materials, not one per aircraft.
function painted(fam: Families, family: Family, livery: Livery): THREE.Object3D {
  const key = `${family}|${livery.body}|${livery.tail}|${livery.wing}|${livery.engine}`
  let proto = paintCache.get(key)
  if (!proto) {
    proto = fam.scenes.get(family)!.clone(true)
    const mats = new Map<THREE.Material, THREE.Material>()
    const colour: Record<string, string> = { body: livery.body, tail: livery.tail, wing: livery.wing, engine: livery.engine }
    proto.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = false
      const src = mesh.material as THREE.MeshStandardMaterial
      if (!mats.has(src)) {
        const m = src.clone()
        const c = colour[src.name]
        if (c) m.color.set(c)
        mats.set(src, m)
      }
      mesh.material = mats.get(src)!
    })
    paintCache.set(key, proto)
  }
  return proto.clone(true)
}

export interface Built { obj: THREE.Object3D; info: TypeInfo; family: Family; halfHeight: number }

export function buildPlane(fam: Families, f: { hex: string; callsign?: string; type?: string; category?: string }): Built {
  const info = typeInfo(f.type, f.category)
  const obj = new THREE.Group()
  obj.add(painted(fam, info.family, liveryFor(f, info.family)))
  return { obj, info, family: info.family, halfHeight: fam.meta[info.family]?.halfHeight ?? 0.1 }
}

// Length in the caller's units for an aircraft whose reference (A320) length is `a320Len`.
export const planeLength = (info: TypeInfo, a320Len: number) => (info.lengthM / A320_LENGTH_M) * a320Len
