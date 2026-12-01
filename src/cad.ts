import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export interface CadImport {
  group: THREE.Group
  name: string
  triangles: number
  /** metres, after normalisation to a real-robot footprint */
  size: THREE.Vector3
}

/** A kitbot is about 0.95 m across, so uploaded CAD is scaled to that. */
const FOOTPRINT = 0.95

/** A full-robot glTF export is tens of MB; anything past these is a mistake or a denial of service. */
const MAX_BYTES = 160 * 1024 * 1024
const MAX_TRIANGLES = 4_000_000

/**
 * A .gltf is a JSON index: the geometry can be embedded as a data URI or kept in a
 * sibling .bin. We only take one file, so an export that splits itself is reported
 * by name instead of failing later on a URL the browser cannot resolve.
 */
function externalRefs(json: string): string[] {
  try {
    const doc = JSON.parse(json) as { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[] }
    const uris = [...(doc.buffers ?? []), ...(doc.images ?? [])]
      .map((entry) => entry?.uri)
      .filter((uri): uri is string => typeof uri === 'string' && !uri.startsWith('data:'))
    return [...new Set(uris)]
  } catch {
    return []
  }
}

/**
 * Reads a glTF/GLB export in the browser, counts its triangles and normalises it
 * to a robot-sized footprint standing on the carpet. No file ever leaves the page.
 */
export async function loadCadFile(file: File): Promise<CadImport> {
  const name = file.name
  const ext = name.toLowerCase().split('.').pop() ?? ''

  if (ext !== 'glb' && ext !== 'gltf') {
    throw new Error(
      `${name}: only .glb and .gltf are read. STEP is not supported — export glTF from Onshape, Fusion or FreeCAD and upload that.`,
    )
  }

  if (file.size > MAX_BYTES) {
    throw new Error(
      `${name}: ${(file.size / 1048576).toFixed(0)} MB is past the ${MAX_BYTES / 1048576} MB limit — export a glTF with textures removed or decimated geometry.`,
    )
  }

  const loader = new GLTFLoader()
  const data = ext === 'gltf' ? await file.text() : await file.arrayBuffer()

  if (typeof data === 'string') {
    const split = externalRefs(data)
    if (split.length > 0) {
      const shown = split.slice(0, 3).map((uri) => `'${uri}'`).join(', ')
      throw new Error(
        `${name}: this export keeps its geometry in separate file${split.length === 1 ? '' : 's'} (${shown}${split.length > 3 ? ', …' : ''}), which has to be picked alongside it. Re-export as one .glb instead — Onshape exports glTF as .glb directly, and other CAD can be converted in Blender (File → Export → glTF Binary).`,
      )
    }
  }

  let scene: THREE.Group
  try {
    const gltf = await loader.parseAsync(data as ArrayBuffer | string, '')
    scene = gltf.scene
  } catch (error) {
    const message = (error as Error).message
    const hint = /DRACOLoader/i.test(message)
      ? ' This export is Draco-compressed, which is not read here — re-export without Draco.'
      : ''
    throw new Error(`${name}: could not read glTF (${message}).${hint}`)
  }

  const group = new THREE.Group()
  group.name = name
  group.add(scene)

  let triangles = 0
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = true
    mesh.receiveShadow = true
    const geometry = mesh.geometry as THREE.BufferGeometry
    const index = geometry.getIndex()
    const position = geometry.getAttribute('position')
    triangles += index ? index.count / 3 : position ? position.count / 3 : 0
  })

  if (triangles > MAX_TRIANGLES) {
    throw new Error(
      `${name}: ${Math.round(triangles).toLocaleString()} triangles is past the ${MAX_TRIANGLES.toLocaleString()} limit — decimate the export (or hide internal parts) before uploading.`,
    )
  }

  const box = new THREE.Box3().setFromObject(group)
  const size = box.getSize(new THREE.Vector3())
  const span = Math.max(size.x, size.z)
  if (!Number.isFinite(span) || span <= 0) {
    throw new Error(`${name}: the model has no measurable geometry, so it cannot be placed on the field.`)
  }

  const scale = FOOTPRINT / span
  group.scale.setScalar(scale)
  box.setFromObject(group)
  const centre = box.getCenter(new THREE.Vector3())
  group.position.set(-centre.x, -box.min.y, -centre.z)

  return { group, name, triangles: Math.round(triangles), size: size.multiplyScalar(scale) }
}
