import * as THREE from 'three'

export const IN = 0.0254
export const FIELD = { length: 651.2 * IN, width: 317.7 * IN }

/**
 * REBUILT (2026) dimensions, transcribed from the 2026 Game Manual §5 Arena and
 * the FE-2026 field dimension drawings. Every number is here so it can be audited.
 */
const D = {
  allianceZone: 158.6 * IN,
  neutralZone: 283 * IN,
  hub: 47 * IN,
  hubTop: 1.8288,
  hubBody: 1.3,
  opening: 41.7 * IN,
  bumpW: 73 * IN,
  bumpD: 44.4 * IN,
  bumpH: 6.513 * IN,
  trenchW: 65.65 * IN,
  trenchD: 47 * IN,
  trenchH: 40.25 * IN,
  trenchClear: 22.25 * IN,
  depotW: 42 * IN,
  depotD: 27 * IN,
  depotH: 1.125 * IN,
  towerW: 49.25 * IN,
  towerD: 45 * IN,
  uprightH: 72.1 * IN,
  uprightGap: 32.25 * IN,
  rungLow: 27 * IN,
  rungMid: 45 * IN,
  rungHigh: 63 * IN,
  rungLen: 44 * IN,
  rungR: (1.66 * IN) / 2,
  fuelR: (5.91 * IN) / 2,
  tag: 8.125 * IN,
  tagHubY: 44.25 * IN,
  tagTowerY: 21.75 * IN,
  tagTrenchY: 35 * IN,
}

const COLORS = {
  carpet: 0x343a43,
  element: 0x6b7480,
  dark: 0x242b34,
  bump: 0x1f6f3f,
  blue: 0x1e5bc6,
  red: 0xc62828,
  fuel: 0xf2d341,
  white: 0xe6ebf2,
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  yBase: number,
  z: number,
  color: number,
  opacity = 1,
): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.72,
    metalness: 0.08,
    transparent: opacity < 1,
    opacity,
  })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  mesh.position.set(x, yBase + h / 2, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function zone(w: number, d: number, x: number, z: number, color: number, opacity: number): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.set(x, 0.004, z)
  return mesh
}

function tagTexture(id: number): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (!g) return new THREE.Texture()
  g.fillStyle = '#f4f4f0'
  g.fillRect(0, 0, 128, 128)
  g.fillStyle = '#101010'
  g.fillRect(10, 10, 108, 108)
  g.fillStyle = '#f4f4f0'
  g.fillRect(20, 20, 88, 88)

  let seed = (id * 2654435761) % 0x7fffffff
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const cell = 88 / 8
  g.fillStyle = '#101010'
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 6; col++) {
      if (rand() > 0.48) g.fillRect(20 + (col + 1) * cell, 20 + (row + 1) * cell, cell, cell)
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function buildField(): THREE.Group {
  const root = new THREE.Group()
  const L = FIELD.length
  const W = FIELD.width
  const mid = W / 2

  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(L, W),
    new THREE.MeshStandardMaterial({ color: COLORS.carpet, roughness: 0.98 }),
  )
  carpet.rotation.x = -Math.PI / 2
  carpet.position.set(L / 2, 0, mid)
  carpet.receiveShadow = true
  root.add(carpet)

  // zone decals
  root.add(zone(D.allianceZone, W, D.allianceZone / 2, mid, COLORS.blue, 0.1))
  root.add(zone(D.allianceZone, W, L - D.allianceZone / 2, mid, COLORS.red, 0.1))
  root.add(zone(D.neutralZone, W, L / 2, mid, COLORS.white, 0.035))
  root.add(box(0.04, 0.006, W, L / 2, 0, mid, COLORS.white, 0.5))
  root.add(box(0.04, 0.006, W, D.allianceZone, 0, mid, COLORS.blue, 0.6))
  root.add(box(0.04, 0.006, W, L - D.allianceZone, 0, mid, COLORS.red, 0.6))

  // alliance walls + guardrails
  root.add(box(0.12, 1.7, W, 0.06, 0, mid, COLORS.blue, 0.5))
  root.add(box(0.12, 1.7, W, L - 0.06, 0, mid, COLORS.red, 0.5))
  for (const z of [0.03, W - 0.03]) {
    root.add(box(L, 0.3, 0.06, L / 2, 0, z, COLORS.element, 0.9))
  }

  const hub = (x: number, alliance: number) => {
    const half = D.hub / 2
    root.add(box(D.hub, D.hubBody, D.hub, x, 0, mid, COLORS.dark))
    const t = (D.hub - D.opening) / 2
    const topH = D.hubTop - D.hubBody
    root.add(box(D.hub, topH, t, x, D.hubBody, mid - half + t / 2, alliance))
    root.add(box(D.hub, topH, t, x, D.hubBody, mid + half - t / 2, alliance))
    root.add(box(t, topH, D.opening, x - half + t / 2, D.hubBody, mid, alliance))
    root.add(box(t, topH, D.opening, x + half - t / 2, D.hubBody, mid, alliance))
    // exits at the base facing the neutral zone
    for (const dz of [-0.34, 0, 0.34]) {
      root.add(box(0.02, 0.34, 0.26, x + (alliance === COLORS.blue ? half : -half), 0.02, mid + dz, COLORS.dark))
    }
  }
  const hubBlueX = D.allianceZone
  const hubRedX = L - D.allianceZone
  hub(hubBlueX, COLORS.blue)
  hub(hubRedX, COLORS.red)

  // bumps: 73 wide × 44.4 deep × 6.513 tall, either side of each hub
  const bumpOffset = D.hub / 2 + D.bumpW / 2
  for (const x of [hubBlueX, hubRedX]) {
    for (const z of [mid - bumpOffset, mid + bumpOffset]) {
      root.add(box(D.bumpD, D.bumpH, D.bumpW, x, 0, z, COLORS.bump))
    }
  }

  // trenches: drive underneath, 22.25 in clearance
  const trench = (x: number, z: number, alliance: number) => {
    const slabH = D.trenchH - D.trenchClear
    root.add(box(D.trenchW, slabH, D.trenchD, x, D.trenchClear, z, alliance))
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        root.add(box(0.06, D.trenchClear, 0.06, x + dx * (D.trenchW / 2 - 0.05), 0, z + dz * (D.trenchD / 2 - 0.05), COLORS.dark))
      }
    }
  }
  trench(hubBlueX, 0.5969, COLORS.blue)
  trench(hubBlueX, W - 0.5969, COLORS.blue)
  trench(hubRedX, 0.5969, COLORS.red)
  trench(hubRedX, W - 0.5969, COLORS.red)

  // depots: 42 × 27 in steel barriers on the alliance wall
  root.add(box(D.depotD, D.depotH, D.depotW, D.depotD / 2, 0, 2.6, COLORS.blue))
  root.add(box(D.depotD, D.depotH, D.depotW, L - D.depotD / 2, 0, W - 2.6, COLORS.red))

  // towers: base, two uprights, three rungs
  const tower = (xWall: number, alliance: number, dir: number) => {
    const baseX = xWall + dir * 0.57
    root.add(box(D.towerD, 0.02, D.towerW, baseX, 0, mid, COLORS.dark))
    const uprightX = xWall + dir * 0.55
    for (const dz of [-D.uprightGap / 2, D.uprightGap / 2]) {
      root.add(box(0.0889, D.uprightH, 0.0381, uprightX, 0.02, mid + dz, alliance))
    }
    for (const [height, r] of [
      [D.rungLow, 0.0],
      [D.rungMid, 0.0],
      [D.rungHigh, 0.0],
    ] as [number, number][]) {
      const rung = new THREE.Mesh(
        new THREE.CylinderGeometry(D.rungR, D.rungR, D.rungLen, 14),
        new THREE.MeshStandardMaterial({ color: alliance, roughness: 0.4, metalness: 0.5 }),
      )
      rung.position.set(uprightX, height, mid)
      rung.rotation.x = Math.PI / 2
      void r
      rung.castShadow = true
      root.add(rung)
    }
  }
  tower(0.12, COLORS.blue, 1)
  tower(L - 0.12, COLORS.red, -1)

  // outposts at the two ends
  root.add(box(0.8, 1.0, 0.8, 0.45, 0, 0.45, COLORS.blue))
  root.add(box(0.8, 1.0, 0.8, L - 0.45, 0, W - 0.45, COLORS.red))

  // AprilTags at their published mounting heights
  const tags: { id: number; x: number; z: number; y: number; rot: number }[] = [
    { id: 2, x: hubBlueX - D.hub / 2 - 0.014, z: mid - 0.32, y: D.tagHubY, rot: -Math.PI / 2 },
    { id: 3, x: hubBlueX - D.hub / 2 - 0.014, z: mid + 0.32, y: D.tagHubY, rot: -Math.PI / 2 },
    { id: 18, x: hubRedX + D.hub / 2 + 0.014, z: mid - 0.32, y: D.tagHubY, rot: Math.PI / 2 },
    { id: 19, x: hubRedX + D.hub / 2 + 0.014, z: mid + 0.32, y: D.tagHubY, rot: Math.PI / 2 },
    { id: 15, x: 0.13, z: mid - 0.3, y: D.tagTowerY, rot: Math.PI / 2 },
    { id: 31, x: L - 0.13, z: mid + 0.3, y: D.tagTowerY, rot: -Math.PI / 2 },
    { id: 1, x: hubBlueX, z: 0.02, y: D.tagTrenchY, rot: 0 },
    { id: 12, x: hubRedX, z: W - 0.02, y: D.tagTrenchY, rot: Math.PI },
    { id: 13, x: 0.45, z: 0.87, y: D.tagTowerY, rot: Math.PI / 2 },
    { id: 30, x: L - 0.45, z: W - 0.87, y: D.tagTowerY, rot: -Math.PI / 2 },
  ]
  for (const t of tags) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(D.tag, D.tag),
      new THREE.MeshBasicMaterial({ map: tagTexture(t.id), toneMapped: false }),
    )
    mesh.position.set(t.x, t.y, t.z)
    mesh.rotation.y = t.rot
    root.add(mesh)
  }

  // FUEL: 5.91 in high-density foam balls in the neutral zone
  const fuelGeometry = new THREE.SphereGeometry(D.fuelR, 10, 8)
  const fuelMaterial = new THREE.MeshStandardMaterial({ color: COLORS.fuel, roughness: 0.85 })
  const fuel = new THREE.InstancedMesh(fuelGeometry, fuelMaterial, 42)
  const dummy = new THREE.Object3D()
  let seed = 7
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let i = 0; i < 42; i++) {
    dummy.position.set(5.6 + rand() * 5.4, D.fuelR, 0.9 + rand() * (W - 1.8))
    dummy.rotation.set(rand(), rand(), rand())
    dummy.updateMatrix()
    fuel.setMatrixAt(i, dummy.matrix)
  }
  fuel.castShadow = true
  root.add(fuel)

  return root
}
