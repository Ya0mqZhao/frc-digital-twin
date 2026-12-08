import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { buildField, FIELD } from './field'
import { buildRobot } from './robot'
import { Sim } from './sim'
import { Dock, Terminal } from './ui'
import { parseProgram } from './program'
import type { Channel } from './program'
import { loadCadFiles } from './cad'
import { mountOnboarding } from './onboarding'
import { GamepadReader } from './gamepad'
import type { PadInputs } from './gamepad'
import { parseBindings } from './bindings'
import type { Binding } from './bindings'

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`missing #${id}`)
  return node as T
}

// ── scene ────────────────────────────────────────────
const canvas = el<HTMLCanvasElement>('scene')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.05

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x0b0e13)

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 250)
camera.position.set(-6.5, 8.5, 10.5)

// the view is the user's: orbit, pan and zoom freely, and F (or a double-click)
// re-frames the robot so getting lost costs one key press
const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(0, 0.7, 0)
controls.enableDamping = true
controls.dampingFactor = 0.08
controls.enablePan = true
controls.screenSpacePanning = true
controls.zoomToCursor = true
controls.rotateSpeed = 0.85
controls.panSpeed = 1.1
controls.zoomSpeed = 1.05
controls.maxPolarAngle = Math.PI / 2.03
controls.minDistance = 0.45
controls.maxDistance = 70
// one finger orbits, two fingers pan and pinch-zoom, exactly as on a trackpad
controls.touches.ONE = THREE.TOUCH.ROTATE
controls.touches.TWO = THREE.TOUCH.DOLLY_PAN

scene.add(new THREE.HemisphereLight(0xa9c7ff, 0x151a20, 1.15))
const sun = new THREE.DirectionalLight(0xfff4e6, 2.6)
sun.position.set(-9, 16, 11)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.camera.left = -12
sun.shadow.camera.right = 12
sun.shadow.camera.top = 12
sun.shadow.camera.bottom = -12
sun.shadow.camera.near = 1
sun.shadow.camera.far = 45
sun.shadow.bias = -0.0006
scene.add(sun)

const world = new THREE.Group()
world.position.set(-FIELD.length / 2, 0, -FIELD.width / 2)
scene.add(world)
world.add(buildField())

const robot = buildRobot()
/** transform parent: holds the kitbot stand-in or the uploaded CAD */
const chassis = new THREE.Group()
chassis.position.set(1.6, 0, FIELD.width / 2)
chassis.add(robot.root)
world.add(chassis)

// ── blueprint mode ───────────────────────────────────
const blueprintMaterial = new THREE.MeshBasicMaterial({ color: 0xf3f2ee })
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x11161c })
const edgeLines: THREE.LineSegments[] = []
let blueprint = false

function attachEdges(root: THREE.Object3D): void {
  const meshes: THREE.Mesh[] = []
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh)
  })
  for (const mesh of meshes) {
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue
    if (mesh.geometry.type === 'SphereGeometry') continue
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), edgeMaterial)
    edges.visible = false
    mesh.add(edges)
    edgeLines.push(edges)
  }
}
attachEdges(world)

// ── sim + UI ─────────────────────────────────────────
const sim = new Sim()
const codeEl = el<HTMLTextAreaElement>('code')
const picker = el<HTMLSelectElement>('repo-file')
const modeEl = el('mode-label')
const terminal = new Terminal(el('log'))
const gamepad = new GamepadReader()
gamepad.onChange = (message) => terminal.line(message, 'info')

// ── control map: read from the team's code, never imposed by the harness ──
let bindings: Binding[] = []
const toggleOn = new Map<string, boolean>()
const wasDown = new Map<string, boolean>()

function padDown(binding: Binding, pad: PadInputs): boolean {
  if (binding.button !== null) return pad.buttons[binding.button] === true || (pad.values[binding.button] ?? 0) > 0.4
  return (pad.values[binding.axis ?? -1] ?? 0) > 0.4
}

/** Runs the code's own bindings for one channel; toggle bindings latch until pressed again. */
function channelOn(channel: Channel, pad: PadInputs): boolean {
  let on = false
  for (const binding of bindings) {
    if (binding.channel !== channel) continue
    const down = padDown(binding, pad)
    const was = wasDown.get(binding.source) ?? false
    if (binding.mode === 'toggle') {
      if (down && !was) toggleOn.set(binding.source, !(toggleOn.get(binding.source) ?? false))
      if (toggleOn.get(binding.source)) on = true
    } else if (down) {
      on = true
    }
    wasDown.set(binding.source, down)
  }
  return on
}

function describeBindings(): void {
  if (bindings.length === 0) {
    terminal.line('no controller bindings found in your code — harness map active (pad: left stick, A shooter, B intake, Y climb · keys: space / E / Q)', 'info')
    gamepad.setHint('harness map', 'no button bindings were found in the uploaded code, so the harness map is active')
    return
  }
  const short = bindings.slice(0, 10).map((b) => `${b.label}→${b.channel}`).join(', ')
  terminal.line(
    `bindings from your code: ${short}${bindings.length > 10 ? ` (+${bindings.length - 10})` : ''}`,
    'info',
  )
  for (const binding of bindings.slice(0, 6)) {
    terminal.line(`  ${binding.label} ${binding.mode === 'toggle' ? 'toggles' : 'holds'} ${binding.channel} — ${binding.source}`, 'io')
  }
  const unbound = (['shoot', 'aux', 'climb'] as const).filter((c) => !bindings.some((b) => b.channel === c))
  if (unbound.length > 0) terminal.line(`your code binds nothing to ${unbound.join(', ')} — space / E / Q still act as harness overrides`, 'info')
  else terminal.line('space / E / Q still act as harness overrides on the keyboard', 'info')
  gamepad.setHint(
    `${bindings.length} bind${bindings.length === 1 ? '' : 's'} from your code`,
    bindings.map((b) => `${b.label} ${b.mode === 'toggle' ? 'toggles' : 'holds'} ${b.channel}: ${b.source}`).join('\n'),
  )
}

function focusMotor(canId: number): void {
  const anchor = robot.anchors.get(canId)
  if (!anchor) {
    frameRobot()
    return
  }
  const target = new THREE.Vector3()
  anchor.getWorldPosition(target)
  // keep the direction the user is already looking from and a comparable distance,
  // so a click re-centres the view instead of dropping the camera inside the robot
  const offset = camera.position.clone().sub(controls.target)
  if (offset.lengthSq() < 1e-4) offset.set(1.4, 1.0, 1.4)
  offset.setLength(THREE.MathUtils.clamp(offset.length(), 1.7, 3.4))
  controls.target.copy(target)
  camera.position.copy(target).add(offset)
  const motor = sim.motors.get(canId)
  if (motor) terminal.line(`camera: ${motor.label} (#${motor.canId}) — drag to orbit, wheel to zoom out`, 'info')
}

/**
 * Puts the robot in shot from a diagonal on the field side: far enough that the alliance
 * wall and TOWER do not fill the frame, angled so the HUB does not sit in front of it.
 */
function frameRobot(): void {
  const centre = new THREE.Vector3()
  chassis.getWorldPosition(centre)
  const target = centre.clone()
  target.y = 0.55
  // the world group is centred on the field, so looking inwards keeps the camera in the arena
  const inward = new THREE.Vector3(-centre.x, 0, -centre.z)
  if (inward.lengthSq() < 0.04) inward.set(1, 0, 0.7)
  inward.normalize()
  const side = new THREE.Vector3(-inward.z, 0, inward.x)
  camera.position
    .copy(target)
    .addScaledVector(inward, 2.4)
    .addScaledVector(side, 2.8)
    .add(new THREE.Vector3(0, 2.2, 0))
  controls.target.copy(target)
}

const dock = new Dock(
  el('dock-panel'),
  el<HTMLButtonElement>('dock-toggle'),
  el('dock-label'),
  el('dock-dot'),
  el('dock-list'),
  el('dock-foot'),
  el<HTMLInputElement>('dock-search'),
  focusMotor,
)

sim.onEvent = (event) => terminal.push(event)

// ── repo loading ─────────────────────────────────────
interface Manifest {
  bundles: { label: string; paths: string[] }[]
  files: { path: string; label: string }[]
}

const DEMO_PROGRAM = `// built-in demo (repo unavailable)
public class Shooter {
  private final SparkMax leftFlywheel  = new SparkMax(14);
  private final SparkMax rightFlywheel = new SparkMax(15);
  public static final double shootingRPM = 3000.0;
}
`

const MAX_SOURCE_BYTES = 2 * 1024 * 1024

async function loadSource(paths: string[]): Promise<string> {
  const parts = await Promise.all(
    paths.map(async (path) => {
      const remote = /^[a-z][a-z0-9+.-]*:/i.test(path)
      if (remote && !path.startsWith('https://')) throw new Error(`${path}: only https sources are read`)
      if (!remote && /(^|\/)\.\.(\/|$)/.test(path)) throw new Error(`${path}: path escapes the bundle`)
      const url = remote ? path : `repo/${path}`
      const response = await fetch(url, { referrerPolicy: 'no-referrer' })
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
      const declared = Number(response.headers.get('content-length') ?? '0')
      if (declared > MAX_SOURCE_BYTES) {
        throw new Error(`${path}: ${Math.round(declared / 1024)} KB is past the ${MAX_SOURCE_BYTES / 1024} KB source limit`)
      }
      const short = url.startsWith('http') ? url.split('/').slice(-3).join('/') : path
      const body = (await response.text()).slice(0, MAX_SOURCE_BYTES)
      return `// ── ${short} ${'─'.repeat(Math.max(4, 52 - short.length))}\n${body}`
    }),
  )
  return parts.join('\n\n')
}

function applySource(source: string, name: string, announce: boolean): void {
  codeEl.value = source
  const program = parseProgram(source)
  sim.load(program.motors, program.targetRpm)
  dock.update([...sim.motors.values()])

  bindings = parseBindings(source).bindings
  toggleOn.clear()
  wasDown.clear()

  if (!announce) return

  const shooters = program.motors.filter((m) => m.channel === 'shoot').length
  terminal.line(
    `loaded ${name} — ${program.motors.length} motors (${shooters} shooter) · setpoint ${program.targetRpm} rpm`,
    'info',
  )
  for (const note of program.notes) terminal.line(`note: ${note}`, 'info')
  for (const collision of program.collisions) {
    terminal.push({
      id: 0,
      t: 0,
      rule: 'can.duplicate',
      severity: 'match_loss',
      subject: `CAN ${collision.canId} · ${collision.bus}`,
      headline: `two devices declare CAN ID ${collision.canId} on bus "${collision.bus}"`,
      detail: [
        collision.a,
        collision.b,
        `on a real robot one of these never answers — it looks like a dead motor or a blind sensor.`,
        `check the device IDs on the ${collision.bus} bus in Phoenix Tuner.`,
      ],
    })
  }
  if (program.motors.length === 0) terminal.line('no motor declarations found in this source', 'info')
  describeBindings()
}

let manifest: Manifest | null = null

async function selectFromPicker(): Promise<void> {
  if (!manifest) return
  const value = picker.value
  try {
    if (value.startsWith('bundle:')) {
      const bundle = manifest.bundles[Number(value.slice(7))]
      applySource(await loadSource(bundle.paths), bundle.label, true)
    } else if (value.startsWith('file:')) {
      const path = value.slice(5)
      applySource(await loadSource([path]), path, true)
    }
  } catch (error) {
    terminal.line(`could not load ${value}: ${String(error)}`, 'info')
  }
}

async function initRepo(): Promise<void> {
  try {
    const response = await fetch('repo/manifest.json')
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    manifest = (await response.json()) as Manifest

    const bundleGroup = document.createElement('optgroup')
    bundleGroup.label = 'bundles'
    manifest.bundles.forEach((bundle, index) => {
      const option = document.createElement('option')
      option.value = `bundle:${index}`
      option.textContent = bundle.label
      bundleGroup.append(option)
    })
    picker.append(bundleGroup)

    const fileGroup = document.createElement('optgroup')
    fileGroup.label = 'files'
    manifest.files.forEach((file) => {
      const option = document.createElement('option')
      option.value = `file:${file.path}`
      option.textContent = file.label
      fileGroup.append(option)
    })
    picker.append(fileGroup)
    picker.addEventListener('change', () => void selectFromPicker())
    terminal.line('pick a file from your repo above, or upload your own code and CAD in setup', 'info')
  } catch (error) {
    terminal.line(`repo unavailable (${String(error)}) — running the built-in demo`, 'info')
    applySource(DEMO_PROGRAM, 'built-in demo', true)
  }
}

// ── input ────────────────────────────────────────────
const keys = new Set<string>()

function isTyping(): boolean {
  const active = document.activeElement
  return !!active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.tagName === 'SELECT')
}

function resetAll(): void {
  sim.reset()
  toggleOn.clear()
  chassis.position.set(1.6, 0, FIELD.width / 2)
  heading = 0
  chassis.rotation.y = 0
  terminal.line('simulation reset — motors cooled to 22 °C', 'info')
}

function toggleBlueprint(): void {
  blueprint = !blueprint
  scene.background = new THREE.Color(blueprint ? 0xf4f3ef : 0x0b0e13)
  world.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return
    if (blueprint) {
      mesh.userData.mat = mesh.userData.mat ?? mesh.material
      mesh.material = blueprintMaterial
    } else if (mesh.userData.mat) {
      mesh.material = mesh.userData.mat as THREE.Material
    }
  })
  for (const line of edgeLines) line.visible = blueprint
  terminal.line(blueprint ? 'render mode: blueprint' : 'render mode: realistic', 'info')
}

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  const typing = isTyping()
  // a focused button must keep its native space/enter activation
  const onButton = (document.activeElement as HTMLElement | null)?.tagName === 'BUTTON'
  if (key === ' ' && !typing && !onButton) event.preventDefault()
  keys.add(key)
  if (event.repeat || typing || !ready || onButton) return
  if (key === 'f') frameRobot()
  if (key === 'b') toggleBlueprint()
  if (key === 'r') resetAll()
  if (key === 'j') {
    const jammed = sim.toggleJam()
    terminal.line(
      jammed ? 'jammed the shooter — a FUEL is wedged against the flywheel' : 'shooter cleared',
      'info',
    )
  }
})
window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()))
window.addEventListener('blur', () => keys.clear())
renderer.domElement.addEventListener('dblclick', () => frameRobot())

// ── touch ────────────────────────────────────────────
// Safari does not always synthesise a dblclick for a tap, so a double-tap is recognised
// here: two taps close together that neither dragged nor involved a second finger.
const touchState = { pointers: new Set<number>(), startX: 0, startY: 0, multi: false, lastTap: 0 }

renderer.domElement.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch') return
  touchState.pointers.add(event.pointerId)
  if (touchState.pointers.size > 1) touchState.multi = true
  else {
    touchState.startX = event.clientX
    touchState.startY = event.clientY
  }
})

renderer.domElement.addEventListener('pointerup', (event) => {
  if (event.pointerType !== 'touch') return
  touchState.pointers.delete(event.pointerId)
  const moved = Math.hypot(event.clientX - touchState.startX, event.clientY - touchState.startY)
  const single = touchState.pointers.size === 0 && !touchState.multi && moved < 14
  if (single) {
    const now = performance.now()
    if (now - touchState.lastTap < 340) {
      touchState.lastTap = 0
      frameRobot()
      terminal.line('view: re-framed the robot — one finger orbits, two pan, pinch zooms', 'info')
    } else {
      touchState.lastTap = now
    }
  } else {
    touchState.lastTap = 0
  }
  if (touchState.pointers.size === 0) touchState.multi = false
})

renderer.domElement.addEventListener('pointercancel', (event) => {
  if (event.pointerType !== 'touch') return
  touchState.pointers.delete(event.pointerId)
  touchState.lastTap = 0
  if (touchState.pointers.size === 0) touchState.multi = false
})

el('apply').addEventListener('click', () => applySource(codeEl.value, 'edited program', true))
el('clear').addEventListener('click', () => terminal.clear())
codeEl.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault()
    applySource(codeEl.value, 'edited program', true)
  }
})

// ── loop ─────────────────────────────────────────────
let ready = false
let heading = 0
let accumulator = 0
let uiAccumulator = 0
const STEP = 0.02
const clock = new THREE.Clock()

function animate(): void {
  const dt = Math.min(0.05, clock.getDelta())

  // nothing runs until setup is satisfied: code loaded and a robot chosen
  if (!ready) {
    controls.update()
    renderer.render(scene, camera)
    requestAnimationFrame(animate)
    return
  }

  const typing = isTyping()

  const keyboardForward =
    (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0)
  const keyboardTurn =
    (keys.has('a') || keys.has('arrowleft') ? 1 : 0) - (keys.has('d') || keys.has('arrowright') ? 1 : 0)
  const pad = gamepad.poll()
  const held = typing ? 0 : 1

  const forward = held * THREE.MathUtils.clamp(keyboardForward + pad.throttle, -1, 1)
  const turn = held * THREE.MathUtils.clamp(keyboardTurn + pad.turn, -1, 1)

  // the team's own map drives the mechanism channels; the keyboard is a harness override
  const harnessPad = bindings.length === 0
  sim.inputs.fwd = forward
  sim.inputs.turn = turn
  sim.inputs.shoot = !typing && (channelOn('shoot', pad) || keys.has(' ') || (harnessPad && pad.shoot))
  sim.inputs.aux = !typing && (channelOn('aux', pad) || keys.has('e') || (harnessPad && pad.aux))
  sim.inputs.climb = !typing && (channelOn('climb', pad) || keys.has('q') || (harnessPad && pad.climb))

  if (!typing && harnessPad && pad.jamPressed) {
    const jammed = sim.toggleJam()
    terminal.line(
      jammed ? 'jammed the shooter — a FUEL is wedged against the flywheel' : 'shooter cleared',
      'info',
    )
  }
  if (!typing && harnessPad && pad.blueprintPressed) toggleBlueprint()
  if (!typing && harnessPad && pad.resetPressed) resetAll()

  accumulator += dt
  let steps = 0
  while (accumulator >= STEP && steps < 20) {
    sim.step(STEP)
    accumulator -= STEP
    steps++
  }

  const maxSpeed = 3.2
  const left = Math.max(-1, Math.min(1, forward - turn))
  const right = Math.max(-1, Math.min(1, forward + turn))
  const speed = ((left + right) / 2) * maxSpeed
  const omega = ((right - left) * maxSpeed) / 0.72
  heading += omega * dt

  const position = chassis.position
  position.x = THREE.MathUtils.clamp(position.x + Math.cos(heading) * speed * dt, 0.6, FIELD.length - 0.6)
  position.z = THREE.MathUtils.clamp(position.z + Math.sin(heading) * speed * dt, 0.6, FIELD.width - 0.6)
  chassis.rotation.y = -heading

  for (const drum of robot.drums) {
    const motor = sim.motors.get(drum.canId)
    if (!motor) continue
    drum.mesh.rotation.y += (motor.rpm / 300) * dt * drum.ratio * 10
    const material = drum.mesh.material as THREE.MeshStandardMaterial
    const heat = THREE.MathUtils.clamp((motor.temp - 48) / 68, 0, 1)
    material.emissive.setRGB(heat * 0.9, heat * heat * 0.2, 0)
    material.emissiveIntensity = heat > 0.02 ? 1 : 0
  }

  uiAccumulator += dt
  if (uiAccumulator >= 0.1) {
    uiAccumulator = 0
    dock.update([...sim.motors.values()])
    modeEl.textContent = `enabled · t=${sim.t.toFixed(1)}s · ${sim.batteryV.toFixed(1)} V`
  }

  controls.update()
  renderer.render(scene, camera)
  requestAnimationFrame(animate)
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

// ── boot ─────────────────────────────────────────────
terminal.line('frc-digital-twin v0.3 — REBUILT (2026) field + your repo', 'io')
terminal.line('field 8.07 × 16.54 m · 2 HUB · 4 BUMP · 4 TRENCH · 2 TOWER · 10 AprilTags shown', 'io')
terminal.line('view: drag orbit · right-drag pan · wheel zoom · double-click or F re-frames the robot', 'info')
terminal.line('drive: left stick or WASD · harness keys: space shooter · E intake · Q climb · J jam · B blueprint · R reset', 'info')
terminal.line('controller buttons come from the bindings in your code — upload it and the twin uses your map', 'info')
void initRepo()
animate()

// ── start-up: code + a robot are required before anything runs ──
let uploaded: THREE.Group | null = null

mountOnboarding({
  onCode: (source, label) => {
    applySource(source, label, true)
    return sim.motors.size
  },
  onCad: async (files, onProgress) => {
    try {
      const result = await loadCadFiles(files, onProgress)
      if (uploaded) chassis.remove(uploaded)
      uploaded = result.group
      chassis.add(uploaded)
      robot.root.visible = false
      frameRobot()
      terminal.line(
        `cad: ${result.name} — ${result.triangles.toLocaleString()} triangles, ${result.size.x.toFixed(2)} × ${result.size.z.toFixed(2)} × ${result.size.y.toFixed(2)} m`,
        'info',
      )
      for (const note of result.notes) terminal.line(`cad: ${note}`, 'info')
      return `${result.name} — ${result.triangles.toLocaleString()} triangles · ${result.size.x.toFixed(2)} × ${result.size.z.toFixed(2)} × ${result.size.y.toFixed(2)} m, scaled to a 0.95 m footprint`
    } catch (error) {
      // never leave an empty chassis behind: the kitbot takes over and the terminal says why
      if (uploaded) {
        chassis.remove(uploaded)
        uploaded = null
      }
      robot.root.visible = true
      const reason = (error as Error).message
      terminal.line(`cad: ${reason} Showing the kitbot stand-in instead, so clearance and jam verdicts do not describe your robot.`, 'info')
      throw error
    }
  },
  onKitbot: () => {
    if (uploaded) {
      chassis.remove(uploaded)
      uploaded = null
    }
    robot.root.visible = true
    terminal.line('cad: kitbot stand-in — jam, collision and climb verdicts are illustrative only', 'info')
  },
  onReady: () => {
    ready = true
    frameRobot()
    terminal.line('session started — left stick or WASD to drive', 'info')
  },
})
