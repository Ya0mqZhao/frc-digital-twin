import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildField, FIELD } from './field'
import { buildRobot } from './robot'
import { parseProgram, type Program } from './program'
import { Simulation, type Inputs } from './sim'
import { Dock, Terminal } from './ui'

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`missing element #${id}`)
  return el as T
}

const canvas = $<HTMLCanvasElement>('scene')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x0a0d12)
scene.fog = new THREE.Fog(0x0a0d12, 18, 42)

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200)
camera.position.set(FIELD.length / 2, 9, -4)

const controls = new OrbitControls(camera, canvas)
controls.target.set(FIELD.length / 2, 0.4, FIELD.width / 2)
controls.enableDamping = true
controls.dampingFactor = 0.08
controls.maxPolarAngle = Math.PI / 2.02
controls.minDistance = 2
controls.maxDistance = 40

scene.add(new THREE.HemisphereLight(0xbcd2ff, 0x141a22, 1.1))
const sun = new THREE.DirectionalLight(0xffffff, 2.1)
sun.position.set(6, 14, 4)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
const shadowCam = sun.shadow.camera
shadowCam.left = -12
shadowCam.right = 12
shadowCam.top = 12
shadowCam.bottom = -12
shadowCam.far = 40
scene.add(sun)

const fieldGroup = buildField()
scene.add(fieldGroup)

const robotView = buildRobot()
scene.add(robotView.root)

const grid = new THREE.GridHelper(48, 48, 0x1d2735, 0x131b25)
grid.position.set(FIELD.length / 2, 0.002, FIELD.width / 2)
grid.visible = false
scene.add(grid)

const terminal = new Terminal($('log'))
const dock = new Dock($('dock-panel'), $<HTMLButtonElement>('dock-toggle'), $('dock-label'), $('dock-dot'), $('dock-list'), $('dock-foot'), $<HTMLInputElement>('dock-search'), (canId) => {
  const anchor = robotView.anchors.get(canId)
  if (!anchor) return
  const world = new THREE.Vector3()
  anchor.getWorldPosition(world)
  controls.target.copy(world)
})

const sim = new Simulation()
let program: Program | null = null
const placeholders = new Map<number, Program['motors'][number]>()

const FALLBACK = `// paste a subsystem here, then Apply & Run.
public class Shooter extends SubsystemBase {
  private final TalonFX left = new TalonFX(14, "canivore");
  private final TalonFX right = new TalonFX(15, "canivore");
}`

function fallbackProgram(): Program {
  return parseProgram(FALLBACK)
}

function applyProgram(source: string, note?: string): void {
  program = parseProgram(source)
  const events = sim.load(program)
  terminal.clear()
  if (note) terminal.line(note, 'info')
  terminal.line(`parsed ${program.motors.length} motors · ${program.devices.length} CAN devices · target ${program.targetRpm} rpm`, 'info')
  if (program.collisions.length > 0) {
    terminal.line(`${program.collisions.length} duplicate CAN id${program.collisions.length > 1 ? 's' : ''} found`, 'info')
  }
  for (const n of program.notes) terminal.line(n, 'info')
  for (const e of events) terminal.push(e)
  $('mode-label').textContent = program.motors.length > 0 ? 'simulating' : 'idle'

  for (const motor of program.motors) placeholders.set(motor.canId, motor)
  void placeholders
}

async function loadSource(path: string): Promise<void> {
  try {
    const url = /^https?:/.test(path) ? path : path
    terminal.line(`fetching ${path.split('/').pop() ?? path}…`, 'info')
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    $<HTMLTextAreaElement>('code').value = text
    applyProgram(text, `loaded ${path}`)
  } catch (error) {
    terminal.line(`could not load ${path}: ${(error as Error).message}`, 'info')
  }
}

async function loadManifest(): Promise<void> {
  const select = $<HTMLSelectElement>('repo-file')
  try {
    const response = await fetch('repo/manifest.json')
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const manifest = (await response.json()) as {
      bundles?: { label: string; paths: string[] }[]
      files?: { path: string; label: string }[]
    }
    select.textContent = ''
    const bundles = manifest.bundles ?? []
    const files = manifest.files ?? []
    if (bundles.length > 0) {
      const group = document.createElement('optgroup')
      group.label = 'bundles'
      for (const bundle of bundles) {
        const option = document.createElement('option')
        option.value = bundle.paths.join('+')
        option.textContent = bundle.label
        group.append(option)
      }
      select.append(group)
    }
    if (files.length > 0) {
      const group = document.createElement('optgroup')
      group.label = 'single files'
      for (const file of files) {
        const option = document.createElement('option')
        option.value = file.path
        option.textContent = file.label
        group.append(option)
      }
      select.append(group)
    }
    select.addEventListener('change', () => {
      const parts = select.value.split('+')
      void loadBundle(parts)
    })
    terminal.line(`${files.length} files available from GitHub`, 'info')
  } catch (error) {
    terminal.line(`manifest unavailable: ${(error as Error).message}`, 'info')
  }
}

async function loadBundle(paths: string[]): Promise<void> {
  const chunks: string[] = []
  for (const path of paths) {
    try {
      const response = await fetch(path)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      chunks.push(await response.text())
    } catch (error) {
      terminal.line(`could not load ${path.split('/').pop()}: ${(error as Error).message}`, 'info')
    }
  }
  const combined = chunks.join('\n\n')
  $<HTMLTextAreaElement>('code').value = combined
  applyProgram(combined, `loaded ${paths.length} file${paths.length > 1 ? 's' : ''}`)
}

$('apply').addEventListener('click', () => applyProgram($<HTMLTextAreaElement>('code').value, 'applied editor buffer'))
$('clear').addEventListener('click', () => terminal.clear())

const keys = new Set<string>()
let blueprint = false

addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null
  if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return
  const key = e.key.toLowerCase()
  if (key === 'b') {
    blueprint = !blueprint
    grid.visible = blueprint
    scene.background = new THREE.Color(blueprint ? 0xf2f4f7 : 0x0a0d12)
    scene.fog = blueprint ? null : new THREE.Fog(0x0a0d12, 18, 42)
    fieldGroup.traverse((child) => {
      const mesh = child as THREE.Mesh
      if (!mesh.isMesh) return
      const material = mesh.material as THREE.MeshStandardMaterial
      if (!material || !('color' in material)) return
      if (!mesh.userData.original) mesh.userData.original = material.color.getHex()
      material.color.set(blueprint ? 0xffffff : (mesh.userData.original as number))
      material.emissive?.set(blueprint ? 0x000000 : 0x000000)
    })
    return
  }
  keys.add(key)
})

addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()))
addEventListener('blur', () => keys.clear())

function inputs(): Inputs {
  const throttle = (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0)
  const strafe = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0)
  return {
    throttle,
    strafe,
    shooter: keys.has(' '),
    intake: keys.has('e'),
    climb: keys.has('q'),
    jam: keys.has('j'),
  }
}

let last = performance.now()
let speed = 0

function resize(): void {
  const width = innerWidth
  const height = innerHeight
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
}

addEventListener('resize', resize)
resize()

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  const input = inputs()
  sim.step(dt, input)

  for (const event of sim.drain()) terminal.push(event)
  dock.update(sim.motorsState)

  const motorSpeeds = new Map(sim.motorsState.map((m) => [m.canId, m.rpm]))
  for (const drum of robotView.drums) {
    const rpm = motorSpeeds.get(drum.canId) ?? 0
    drum.mesh.rotation.y += rpm * drum.ratio * dt * 0.1047
  }

  speed += (input.throttle * 0.9 - speed) * Math.min(1, dt * 3)
  robotView.root.position.x += speed * dt
  robotView.root.position.x = Math.max(0.6, Math.min(FIELD.length - 0.6, robotView.root.position.x))
  robotView.root.position.z = FIELD.width / 2 + input.strafe * 1.2
  robotView.root.rotation.y = 0

  controls.update()
  renderer.render(scene, camera)
  requestAnimationFrame(frame)
}

applyProgram(FALLBACK)
void loadManifest()
requestAnimationFrame(frame)
