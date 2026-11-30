import * as THREE from 'three'

export interface Drum {
  mesh: THREE.Mesh
  canId: number
  /** visual spin scale: flywheels look fast, wheels look right */
  ratio: number
}

export interface RobotView {
  root: THREE.Group
  anchors: Map<number, THREE.Mesh>
  drums: Drum[]
}

function drum(
  radius: number,
  length: number,
  x: number,
  y: number,
  z: number,
  color: number,
): { pivot: THREE.Group; mesh: THREE.Mesh } {
  const pivot = new THREE.Group()
  pivot.position.set(x, y, z)
  pivot.rotation.x = Math.PI / 2
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 22),
    new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.72 }),
  )
  mesh.castShadow = true
  pivot.add(mesh)
  return { pivot, mesh }
}

export function buildRobot(): RobotView {
  const root = new THREE.Group()
  const anchors = new Map<number, THREE.Mesh>()
  const drums: Drum[] = []

  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(0.72, 0.26, 0.72),
    new THREE.MeshStandardMaterial({ color: 0x2f3742, roughness: 0.55, metalness: 0.35 }),
  )
  chassis.position.y = 0.19
  chassis.castShadow = true
  chassis.receiveShadow = true
  root.add(chassis)

  const accent = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.02, 0.1),
    new THREE.MeshStandardMaterial({ color: 0x58a6ff, emissive: 0x1f4f8f, emissiveIntensity: 0.6 }),
  )
  accent.position.set(0, 0.33, 0)
  root.add(accent)

  const bumper = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.16, 0.72),
    new THREE.MeshStandardMaterial({ color: 0x1e5bc6, roughness: 0.8 }),
  )
  bumper.position.set(0.37, 0.14, 0)
  root.add(bumper)

  // drive wheels — canIds 1..4
  const wheels: { id: number; x: number; z: number }[] = [
    { id: 1, x: 0.24, z: -0.36 },
    { id: 2, x: 0.24, z: 0.36 },
    { id: 3, x: -0.24, z: -0.36 },
    { id: 4, x: -0.24, z: 0.36 },
  ]
  for (const w of wheels) {
    const { pivot, mesh } = drum(0.1, 0.05, w.x, 0.1, w.z, 0x1b1e24)
    root.add(pivot)
    anchors.set(w.id, mesh)
    drums.push({ mesh, canId: w.id, ratio: 0.35 })
  }

  // shooter flywheels — canIds 14, 15
  for (const [i, z] of [-0.13, 0.13].entries()) {
    const { pivot, mesh } = drum(0.062, 0.036, -0.16, 0.37, z, 0x9aa4b2)
    root.add(pivot)
    anchors.set(14 + i, mesh)
    drums.push({ mesh, canId: 14 + i, ratio: 0.05 })
  }

  // climb winch — canId 20
  const winch = drum(0.046, 0.13, 0.16, 0.36, 0, 0x8a94a3)
  root.add(winch.pivot)
  anchors.set(20, winch.mesh)
  drums.push({ mesh: winch.mesh, canId: 20, ratio: 0.2 })

  // intake roller (visual only)
  const intake = drum(0.045, 0.6, 0.42, 0.12, 0, 0x3a4451)
  root.add(intake.pivot)

  return { root, anchors, drums }
}
