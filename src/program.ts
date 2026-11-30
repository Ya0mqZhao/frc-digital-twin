export type Channel = 'drive' | 'shoot' | 'aux' | 'climb'

export interface Device {
  canId: number
  type: string
  bus: string
  field: string
  subsystem: string
}

export interface DeclaredMotor extends Device {
  label: string
  controller: string
  channel: Channel
  limitA: number | null
  targetRpm: number
}

export interface Collision {
  canId: number
  bus: string
  a: string
  b: string
}

export interface Program {
  motors: DeclaredMotor[]
  devices: Device[]
  collisions: Collision[]
  notes: string[]
  targetRpm: number
}

export const DEFAULT_TARGET_RPM = 3000

const MOTOR_TYPES = new Set([
  'TalonFX',
  'TalonSRX',
  'VictorSPX',
  'SparkMax',
  'SparkFlex',
  'CANSparkMax',
  'PWMSparkMax',
  'PWMTalonFX',
  'PWMTalonSRX',
  'PWMVictorSPX',
])

const DEVICE_TYPES = new Set([
  ...MOTOR_TYPES,
  'CANcoder',
  'CANrange',
  'CANdi',
  'CANCoder',
])

const CONTROLLER_NAMES: Record<string, string> = {
  TalonFX: 'TALON FX',
  TalonSRX: 'TALON SRX',
  VictorSPX: 'VICTOR SPX',
  SparkMax: 'SPARK MAX',
  SparkFlex: 'SPARK FLEX',
  CANSparkMax: 'SPARK MAX',
  PWMSparkMax: 'SPARK MAX',
  PWMTalonFX: 'TALON FX',
  PWMTalonSRX: 'TALON SRX',
  PWMVictorSPX: 'VICTOR SPX',
}

const DEVICE = /(\w+)\s*=\s*new\s+(\w+)\s*\(\s*(\d+)\s*(?:,\s*([^)]*))?\)/g
const CLASS_DECL = /\bclass\s+(\w+)/
const FOLLOWER = /new\s+Follower\s*\(\s*(\d+)/g
const SHOOT_RPM = /\b(?:shootingRPM|targetRPM|kShootRpm|shootRpm)\s*=\s*([0-9]*\.?[0-9]+)/
const STATOR_LIMIT = /StatorCurrentLimit\s*=\s*([0-9]*\.?[0-9]+)/

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function busOf(rest: string | undefined): string {
  if (!rest) return 'roboRIO'
  const quoted = /"([^"]+)"/.exec(rest)
  if (quoted) return quoted[1]
  const first = rest.split(',')[0].trim()
  if (!first || /MotorType|kBrushless|kBrushed|^new$/.test(first)) return 'roboRIO'
  return first
}

function channelFor(subsystem: string, field: string, canId: number): Channel {
  const text = `${subsystem} ${field}`.toLowerCase()
  if (/drive|swerve|wheel/.test(text) && canId <= 8) return 'drive'
  if (/shoot|hood|launch|flywheel/.test(text)) return 'shoot'
  if (/climb|winch|elevat|lift/.test(text)) return 'climb'
  return 'aux'
}

interface ClassSpan {
  name: string
  start: number
  end: number
}

/**
 * Static parse of a real robot subsystem: motor declarations, subsystem names,
 * bus names, follower requests, stator limits and duplicate CAN ids.
 */
export function parseProgram(source: string): Program {
  const clean = stripComments(source)
  const lines = clean.split('\n')

  const classes: ClassSpan[] = []
  for (let i = 0; i < lines.length; i++) {
    const match = CLASS_DECL.exec(lines[i])
    if (!match) continue
    if (classes.length > 0) classes[classes.length - 1].end = i
    classes.push({ name: match[1], start: i, end: lines.length })
  }

  const limitFor = new Map<string, number | null>()
  for (const span of classes) {
    const body = lines.slice(span.start, span.end).join('\n')
    const limit = STATOR_LIMIT.exec(body)
    limitFor.set(span.name, limit ? Number(limit[1]) : null)
  }

  const rpmMatch = SHOOT_RPM.exec(clean)
  const targetRpm = rpmMatch ? Number(rpmMatch[1]) : DEFAULT_TARGET_RPM

  const devices: Device[] = []
  const motors: DeclaredMotor[] = []

  for (let i = 0; i < lines.length; i++) {
    const span = classes.find((c) => i >= c.start && i < c.end)
    const subsystem = span?.name ?? 'Robot'
    const line = lines[i]
    DEVICE.lastIndex = 0
    let match = DEVICE.exec(line)
    while (match !== null) {
      const [, field, type, idText, rest] = match
      if (DEVICE_TYPES.has(type)) {
        const canId = Number(idText)
        const bus = busOf(rest)
        const device: Device = { canId, type, bus, field, subsystem }
        devices.push(device)
        if (MOTOR_TYPES.has(type)) {
          motors.push({
            ...device,
            label: `${subsystem}/${field}`,
            controller: CONTROLLER_NAMES[type] ?? type,
            channel: channelFor(subsystem, field, canId),
            limitA: limitFor.get(subsystem) ?? null,
            targetRpm,
          })
        }
      }
      match = DEVICE.exec(line)
    }
  }

  const collisions: Collision[] = []
  const bySlot = new Map<string, Device[]>()
  for (const device of devices) {
    const slot = `${device.bus}#${device.canId}`
    const list = bySlot.get(slot) ?? []
    list.push(device)
    bySlot.set(slot, list)
  }
  for (const list of bySlot.values()) {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        collisions.push({
          canId: list[a].canId,
          bus: list[a].bus,
          a: `${list[a].type} (${list[a].subsystem}/${list[a].field})`,
          b: `${list[b].type} (${list[b].subsystem}/${list[b].field})`,
        })
      }
    }
  }

  const notes: string[] = []
  FOLLOWER.lastIndex = 0
  let follower = FOLLOWER.exec(clean)
  while (follower !== null) {
    const leaderId = Number(follower[1])
    const leader = motors.find((m) => m.canId === leaderId)
    notes.push(
      leader
        ? `Follower request names #${leaderId} (${leader.label}) as the leader — another motor mirrors it`
        : `Follower request names #${leaderId} as leader, but that motor is not declared in this file`,
    )
    follower = FOLLOWER.exec(clean)
  }

  const limited = motors.filter((m) => m.limitA !== null)
  if (limited.length > 0) {
    notes.push(
      `${limited.length} motor${limited.length > 1 ? 's' : ''} declare a stator current limit (${[...new Set(limited.map((m) => m.limitA))].join(', ')} A)`,
    )
  }
  const unlimited = motors.filter((m) => m.limitA === null)
  if (unlimited.length > 0 && limited.length > 0) {
    notes.push(
      `no stator limit on: ${unlimited.map((m) => `#${m.canId}`).join(', ')} — these are the ones a jam destroys`,
    )
  }

  return { motors, devices, collisions, notes, targetRpm }
}
