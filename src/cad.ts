import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'

export interface CadImport {
  group: THREE.Group
  name: string
  triangles: number
  /** metres, after normalisation to a real-robot footprint */
  size: THREE.Vector3
  /** plain sentences worth showing next to the model */
  notes: string[]
}

/**
 * Every cap lives here. Change a number, rebuild — no other file hard-codes a size.
 * A model over `maxTriangles` is refused with a plain error before its geometry reaches
 * the GPU; it is never quietly decimated.
 */
export const CAD_LIMITS = {
  /** one file of the export */
  maxFileBytes: 160 * 1024 * 1024,
  /** the whole selection (a Fusion export can be a dozen files) */
  maxTotalBytes: 240 * 1024 * 1024,
  maxFiles: 90,
  /** refused above this */
  maxTriangles: 3_000_000,
  /** loads as exported, but casts no shadows so the frame rate stays usable */
  softTriangles: 750_000,
}

/** A kitbot is about 0.95 m across, so uploaded CAD is scaled to that. */
const FOOTPRINT = 0.95

export type CadPhase = 'read' | 'check' | 'parse' | 'measure' | 'place'

export interface CadProgress {
  phase: CadPhase
  /** 0…1 — the parse phase cannot report, so it holds where it entered */
  ratio: number
  message: string
}

export type CadProgressFn = (progress: CadProgress) => void

interface GltfDoc {
  buffers?: { uri?: unknown; byteLength?: unknown }[]
  images?: { uri?: unknown }[]
  accessors?: { count?: unknown }[]
  meshes?: {
    primitives?: { indices?: unknown; attributes?: Record<string, unknown>; mode?: unknown }[]
  }[]
  extensionsUsed?: unknown
}

const GLTF_EXT = new Set(['glb', 'gltf'])
const PART_EXT = new Set(['bin', 'png', 'jpg', 'jpeg', 'webp', 'ktx2', 'basis'])

const extensionOf = (name: string): string => name.toLowerCase().split('.').pop() ?? ''

function decodeUri(uri: string): string {
  try {
    return decodeURIComponent(uri)
  } catch {
    return uri
  }
}

const baseName = (path: string): string => decodeUri(path).split(/[\\/]/).pop()?.toLowerCase() ?? ''

const megabytes = (bytes: number): string => (bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)

/** Hands the browser a chance to paint and keep input alive between chunks of work. */
const breathe = (): Promise<void> => new Promise((resolve) => void setTimeout(resolve, 0))

interface Selection {
  entry: File
  parts: Map<string, File>
  notes: string[]
}

/**
 * Sorts a multi-file selection into the one entry file plus the sibling buffers and
 * textures its .gltf names, so nothing has to be fetched over the network.
 */
function select(files: File[]): Selection {
  if (files.length === 0) throw new Error('no file was picked')

  const notes: string[] = []
  const entries = files.filter((file) => GLTF_EXT.has(extensionOf(file.name)))
  const parts = new Map<string, File>()
  let total = 0
  let ignored = 0

  for (const file of files) {
    const ext = extensionOf(file.name)
    if (!GLTF_EXT.has(ext) && !PART_EXT.has(ext)) {
      ignored++
      continue
    }
    if (file.size > CAD_LIMITS.maxFileBytes) {
      throw new Error(
        `${file.name}: ${megabytes(file.size)} MB is past the ${megabytes(CAD_LIMITS.maxFileBytes)} MB limit for one file — export without baked textures, or hide internal parts in Fusion (geometry is never decimated for you).`,
      )
    }
    if (file.size === 0) throw new Error(`${file.name}: the file is empty.`)
    total += file.size
    if (GLTF_EXT.has(ext)) continue
    parts.set(baseName(file.name), file)
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath
    if (relative) parts.set(relative.toLowerCase(), file)
  }

  if (files.length > CAD_LIMITS.maxFiles) {
    throw new Error(
      `${files.length} files is past the ${CAD_LIMITS.maxFiles} file limit — pick the glTF export itself, not the whole project folder.`,
    )
  }
  if (total > CAD_LIMITS.maxTotalBytes) {
    throw new Error(
      `that selection is ${megabytes(total)} MB, past the ${megabytes(CAD_LIMITS.maxTotalBytes)} MB limit — pick the export without baked textures, or hide internal parts in Fusion.`,
    )
  }
  if (entries.length === 0) {
    throw new Error(
      'no .glb or .gltf in that selection — export glTF from Fusion (File → Export → glTF), Onshape or Blender and pick the files it writes.',
    )
  }
  if (ignored > 0) {
    notes.push(
      `${ignored} other file${ignored === 1 ? ' was' : 's were'} in the selection but ${ignored === 1 ? 'is' : 'are'} not part of a glTF export, so ${ignored === 1 ? 'it was' : 'they were'} ignored`,
    )
  }

  // a .glb carries its geometry inside itself, so it wins when both are picked
  const glb = entries.find((file) => extensionOf(file.name) === 'glb')
  const entry = glb ?? entries[0]
  if (entries.length > 1) {
    notes.push(`${entries.length} glTF files were picked; ${entry.name} is the one loaded`)
  }

  return { entry, parts, notes }
}

function readJson(text: string): GltfDoc | null {
  try {
    const doc = JSON.parse(text) as unknown
    return doc && typeof doc === 'object' ? (doc as GltfDoc) : null
  } catch {
    return null
  }
}

/** Pulls the JSON chunk out of a .glb header so counts can be checked before decoding. */
function readGlbJson(bytes: ArrayBuffer): GltfDoc | null {
  if (bytes.byteLength < 20) return null
  const view = new DataView(bytes)
  if (view.getUint32(0, true) !== 0x46546c67) return null // 'glTF'
  const length = Math.min(view.getUint32(8, true), bytes.byteLength)
  let offset = 12
  while (offset + 8 <= length) {
    const chunkLength = view.getUint32(offset, true)
    const chunkType = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (chunkType === 0x4e4f534a) {
      const slice = new Uint8Array(bytes, start, Math.min(chunkLength, bytes.byteLength - start))
      return readJson(new TextDecoder().decode(slice))
    }
    offset = start + chunkLength
  }
  return null
}

function externalRefs(doc: GltfDoc): string[] {
  const uris = [...(doc.buffers ?? []), ...(doc.images ?? [])]
    .map((entry) => entry?.uri)
    .filter((uri): uri is string => typeof uri === 'string' && uri.length > 0 && !uri.startsWith('data:'))
  return [...new Set(uris)]
}

function findPart(uri: string, parts: Map<string, File>): File | undefined {
  const decoded = decodeUri(uri)
  return parts.get(baseName(decoded)) ?? parts.get(decoded.toLowerCase())
}

/** Names the files the export expects but the selection does not contain. */
function assertParts(doc: GltfDoc, parts: Map<string, File>, name: string): void {
  const missing = externalRefs(doc).filter((uri) => !findPart(uri, parts))
  if (missing.length === 0) return
  const shown = missing.slice(0, 4).map((uri) => `'${decodeUri(uri)}'`).join(', ')
  throw new Error(
    `${name} keeps its geometry or textures in ${missing.length === 1 ? 'a separate file' : `${missing.length} separate files`} that ${missing.length === 1 ? 'is' : 'are'} not in the selection: ${shown}${missing.length > 4 ? ', …' : ''}. Pick the .gltf together with its .bin and textures — select every file the export wrote, or drag the folder in.`,
  )
}

function estimateTriangles(doc: GltfDoc): number {
  const accessors = doc.accessors ?? []
  let total = 0
  for (const mesh of doc.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const mode = typeof primitive.mode === 'number' ? primitive.mode : 4
      if (mode !== 4) continue // points, lines and strips are not drawn here
      const indices = typeof primitive.indices === 'number' ? accessors[primitive.indices] : undefined
      const positionId = primitive.attributes?.POSITION
      const position = typeof positionId === 'number' ? accessors[positionId] : undefined
      const count = Number(indices?.count ?? position?.count ?? 0)
      if (Number.isFinite(count) && count > 0) total += count / 3
    }
  }
  return Math.round(total)
}

let dracoInstance: DRACOLoader | null = null

/**
 * Draco decoding happens inside the loader's own worker, so a compressed assembly never
 * blocks the page. The asm.js decoder is chosen deliberately: this page's CSP does not
 * allow WebAssembly, and a decoder that fails to start would hang the load on Safari,
 * which is exactly the browser he uses.
 */
function draco(): DRACOLoader {
  if (dracoInstance) return dracoInstance
  const loader = new DRACOLoader()
  ;(loader as unknown as { decoderConfig: { type: string } }).decoderConfig = { type: 'js' }
  dracoInstance = loader
  return loader
}

/**
 * Measures a model's world-space bounds a chunk at a time instead of in one blocking
 * pass, so a heavy assembly cannot freeze the tab while it is being placed.
 */
async function measureBox(
  root: THREE.Object3D,
  meshes: THREE.Mesh[],
  onStep: () => Promise<void>,
): Promise<THREE.Box3> {
  root.updateMatrixWorld(true)
  const total = new THREE.Box3()
  const part = new THREE.Box3()
  for (let i = 0; i < meshes.length; i++) {
    const geometry = meshes[i].geometry as THREE.BufferGeometry | undefined
    if (geometry) {
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      const local = geometry.boundingBox
      if (local && !local.isEmpty()) {
        part.copy(local).applyMatrix4(meshes[i].matrixWorld)
        total.union(part)
      }
    }
    if (i % 200 === 199) await onStep()
  }
  return total
}

/**
 * Reads a glTF/GLB export in the browser — one .glb, or a .gltf with the .bin and
 * textures it names — counts its triangles and normalises it to a robot-sized
 * footprint standing on the carpet. No file ever leaves the page, and nothing is
 * decimated or simplified.
 */
export async function loadCadFiles(files: File[], onProgress: CadProgressFn = () => {}): Promise<CadImport> {
  const { entry, parts, notes } = select(files)
  const name = entry.name
  const isGlb = extensionOf(name) === 'glb'
  const urls: string[] = []
  const urlFor = (file: File): string => {
    const url = URL.createObjectURL(file)
    urls.push(url)
    return url
  }

  try {
    onProgress({
      phase: 'read',
      ratio: 0.05,
      message: files.length > 1 ? `reading ${files.length} files…` : `reading ${name}…`,
    })
    const data = isGlb ? await entry.arrayBuffer() : await entry.text()
    await breathe()

    onProgress({ phase: 'check', ratio: 0.18, message: 'checking the export…' })
    const doc = isGlb ? readGlbJson(data as ArrayBuffer) : readJson(data as string)
    if (!doc) {
      throw new Error(
        `${name}: there is no glTF document in this file — it may be a renamed STEP/STL or a truncated export. Export glTF from Fusion, Onshape or Blender.`,
      )
    }

    const used = Array.isArray(doc.extensionsUsed) ? doc.extensionsUsed.filter((v): v is string => typeof v === 'string') : []
    if (used.includes('KHR_texture_basisu')) {
      throw new Error(`${name}: its textures are KTX2/Basis-compressed, which is not read here — re-export with PNG or JPEG textures.`)
    }

    if (!isGlb) assertParts(doc, parts, name)

    const estimate = estimateTriangles(doc)
    if (estimate > CAD_LIMITS.maxTriangles) {
      throw new Error(
        `${name}: about ${estimate.toLocaleString()} triangles is past the ${CAD_LIMITS.maxTriangles.toLocaleString()} triangle limit, so it was not loaded — nothing is decimated behind your back. Hide internal parts in Fusion or reduce the mesh, then export again. The limit is CAD_LIMITS.maxTriangles in src/cad.ts.`,
      )
    }
    if (used.includes('KHR_draco_mesh_compression')) draco().preload()
    await breathe()

    onProgress({ phase: 'parse', ratio: 0.3, message: `loading ${name}…` })

    const manager = new THREE.LoadingManager()
    manager.setURLModifier((url) => {
      if (!url || url.startsWith('data:') || url.startsWith('blob:')) return url
      const part = findPart(url, parts)
      return part ? urlFor(part) : url
    })

    const loader = new GLTFLoader(manager)
    loader.setDRACOLoader(draco())

    let scene: THREE.Group
    try {
      const gltf = await loader.parseAsync(data, '')
      scene = gltf.scene
    } catch (error) {
      const message = (error as Error)?.message ?? String(error)
      const hint = /draco/i.test(message) ? ' Its Draco-compressed geometry could not be decoded.' : ''
      throw new Error(`${name}: could not read this glTF (${message}).${hint}`)
    }

    const group = new THREE.Group()
    group.name = name
    group.add(scene)

    onProgress({ phase: 'measure', ratio: 0.6, message: 'counting triangles…' })
    const meshes: THREE.Mesh[] = []
    scene.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh)
    })

    let triangles = 0
    for (let i = 0; i < meshes.length; i++) {
      const geometry = meshes[i].geometry as THREE.BufferGeometry | undefined
      if (geometry) {
        const index = geometry.getIndex()
        const position = geometry.getAttribute('position')
        triangles += index ? index.count / 3 : position ? position.count / 3 : 0
      }
      if (i % 200 === 199) {
        onProgress({
          phase: 'measure',
          ratio: 0.6 + 0.2 * (i / meshes.length),
          message: `counting triangles… ${Math.round(triangles).toLocaleString()}`,
        })
        await breathe()
      }
    }
    triangles = Math.round(triangles)

    if (triangles > CAD_LIMITS.maxTriangles) {
      throw new Error(
        `${name}: ${triangles.toLocaleString()} triangles is past the ${CAD_LIMITS.maxTriangles.toLocaleString()} triangle limit, so it was not loaded — nothing is decimated behind your back. Reduce the mesh in Fusion and export again. The limit is CAD_LIMITS.maxTriangles in src/cad.ts.`,
      )
    }

    const heavy = triangles > CAD_LIMITS.softTriangles
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].receiveShadow = true
      if (!heavy) meshes[i].castShadow = true
      if (i % 200 === 199) await breathe()
    }
    if (heavy) {
      notes.push(
        `${triangles.toLocaleString()} triangles is a heavy model, so it casts no shadows — its geometry is drawn exactly as exported, only the shadow pass is skipped`,
      )
    }

    onProgress({ phase: 'place', ratio: 0.85, message: 'placing your robot on the carpet…' })
    const box = await measureBox(group, meshes, async () => {
      await breathe()
    })
    const size = box.getSize(new THREE.Vector3())
    const span = Math.max(size.x, size.z)
    if (!Number.isFinite(span) || span <= 0) {
      throw new Error(`${name}: the model has no measurable geometry, so it cannot be placed on the field.`)
    }

    const scale = FOOTPRINT / span
    group.scale.setScalar(scale)
    const scaled = await measureBox(group, meshes, async () => {
      await breathe()
    })
    const centre = scaled.getCenter(new THREE.Vector3())
    group.position.set(-centre.x, -scaled.min.y, -centre.z)

    onProgress({ phase: 'place', ratio: 1, message: 'ready' })
    return { group, name, triangles, size: scaled.getSize(new THREE.Vector3()), notes }
  } finally {
    for (const url of urls) URL.revokeObjectURL(url)
  }
}
