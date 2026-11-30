import type { Channel, DeclaredMotor } from './program'

export type Severity = 'info' | 'advisory' | 'destructive' | 'match_loss'

export interface DiagnosticEvent {
  id: number
  t: number
  rule: string
  severity: Severity
  subject: string
  headline: string
  detail: string[]
  source?: string
}

export interface MotorState {
  canId: number
  label: string
  subsystem: string
  controller: string
  model: string
  channel: Channel
  freeRpm: number
  stallA: number
  ratedA: number
  limitA: number | null
  targetRpm: number
  duty: number
  rpm: number
  current: number
  temp: number
  jammed: boolean
  stallSec: number
  status: 'idle' | 'ok' | 'warn' | 'fault'
}

interface MotorModel {
  model: string
  freeRpm: number
  stallA: number
  ratedA: number
}

const MODELS: Record<string, MotorModel> = {
  'SPARK MAX': { model: 'NEO', freeRpm: 5676, stallA: 105, ratedA: 60 },
  'SPARK FLEX': { model: 'NEO Vortex', freeRpm: 6784, stallA: 211, ratedA: 60 },
  'TALON FX': { model: 'Kraken X60', freeRpm: 6000, stallA: 366, ratedA: 60 },
  'TALON SRX': { model: 'Falcon 500', freeRpm: 6380, stallA: 257, ratedA: 60 },
  'VICTOR SPX': { model: '775pro', freeRpm: 18730, stallA: 134, ratedA: 40 },
}

const TEMP_LIMIT = 100
const TEMP_AMBIENT = 22
/** Degrees per second at full stall, scaled by I² so every motor heats realistically. */
const HEAT_AT_STALL = 18.75
const COOL_GAIN = 0.08

export class Sim {
  motors = new Map<number, MotorState>()
  t = 0
  batteryV = 12.6
  totalA = 0
  targetRpm = 3000
  inputs = { fwd: 0, turn: 0, shoot: false, aux: false, climb: false }
  events: DiagnosticEvent[] = []
  onEvent: ((event: DiagnosticEvent) => void) | null = null

  private cooldown = new Map<string, number>()
  private nextId = 1
  private mainBreakerSec = 0
  private brownoutSec = 0

  load(motors: DeclaredMotor[], targetRpm: number): void {
    this.targetRpm = targetRpm
    const next = new Map<number, MotorState>()
    for (const m of motors) {
      const model = MODELS[m.controller] ?? MODELS['TALON FX']
      const prev = this.motors.get(m.canId)
      next.set(m.canId, {
        canId: m.canId,
        label: m.label,
        subsystem: m.subsystem,
        controller: m.controller,
        model: model.model,
        channel: m.channel,
        freeRpm: model.freeRpm,
        stallA: model.stallA,
        ratedA: model.ratedA,
        limitA: m.limitA,
        targetRpm: m.targetRpm,
        duty: prev?.duty ?? 0,
        rpm: prev?.rpm ?? 0,
        current: prev?.current ?? 0,
        temp: prev?.temp ?? TEMP_AMBIENT,
        jammed: prev?.jammed ?? false,
        stallSec: 0,
        status: 'idle',
      })
    }
    this.motors = next
  }

  reset(): void {
    this.t = 0
    this.mainBreakerSec = 0
    this.brownoutSec = 0
    this.cooldown.clear()
    for (const m of this.motors.values()) {
      m.duty = 0
      m.rpm = 0
      m.current = 0
      m.temp = TEMP_AMBIENT
      m.jammed = false
      m.stallSec = 0
      m.status = 'idle'
    }
  }

  toggleJam(): boolean {
    const shooters = [...this.motors.values()].filter((m) => m.channel === 'shoot')
    const targets = shooters.length > 0 ? shooters : [...this.motors.values()]
    if (targets.length === 0) return false
    const jam = !targets[0].jammed
    for (const m of targets) m.jammed = jam
    return jam
  }

  private emit(rule: string, cooldownSec: number, build: () => Omit<DiagnosticEvent, 'id' | 't' | 'rule'>): void {
    const until = this.cooldown.get(rule) ?? -1
    if (this.t < until) return
    this.cooldown.set(rule, this.t + cooldownSec)
    const event: DiagnosticEvent = { id: this.nextId++, t: this.t, rule, ...build() }
    this.events.push(event)
    this.onEvent?.(event)
  }

  step(dt: number): void {
    this.t += dt

    const left = this.inputs.fwd - this.inputs.turn
    const right = this.inputs.fwd + this.inputs.turn
    for (const m of this.motors.values()) {
      if (m.channel !== 'drive') continue
      m.duty = Math.max(-1, Math.min(1, m.canId % 2 === 1 ? left : right))
    }

    for (const m of this.motors.values()) {
      if (m.channel !== 'drive') {
        const active =
          m.channel === 'shoot' ? this.inputs.shoot : m.channel === 'climb' ? this.inputs.climb : this.inputs.aux
        if (m.jammed && active) {
          // a velocity controller keeps winding on output trying to reach setpoint
          m.duty = Math.min(1, m.duty + dt * 1.4)
        } else {
          const commanded = active ? Math.min(1, m.targetRpm / (m.freeRpm * 0.9)) : 0
          m.duty += (commanded - m.duty) * Math.min(1, dt * 6)
        }
      }
    }

    let total = 0
    for (const m of this.motors.values()) {
      const target = m.jammed ? 0 : Math.abs(m.duty) * m.freeRpm * 0.9
      const response = m.jammed ? 14 : 5
      m.rpm += (target - m.rpm) * Math.min(1, dt * response)

      const spin = Math.max(0.04, 1 - m.rpm / (m.freeRpm * 1.05))
      let current = m.stallA * Math.abs(m.duty) * spin
      if (m.limitA !== null) current = Math.min(current, m.limitA)
      m.current = current
      total += current

      const heat = HEAT_AT_STALL * (current / m.stallA) ** 2
      const cool = COOL_GAIN * (m.temp - TEMP_AMBIENT)
      m.temp = Math.min(340, Math.max(TEMP_AMBIENT, m.temp + (heat - cool) * dt))

      const stalled = Math.abs(m.duty) > 0.9 && m.rpm < m.freeRpm * 0.05
      m.stallSec = stalled ? m.stallSec + dt : 0
      m.status = m.temp > TEMP_LIMIT ? 'fault' : m.temp > 80 || stalled ? 'warn' : m.duty > 0.02 ? 'ok' : 'idle'

      if (m.stallSec > 1.5) this.stallVerdict(m)
      if (m.temp > 80) this.thermalWarning(m)
      if (m.temp > TEMP_LIMIT) this.thermalVerdict(m)
    }

    this.totalA = total
    this.batteryV = 12.6 - 0.018 * total
    this.powerChecks(dt)
  }

  private stallVerdict(m: MotorState): void {
    const heat = HEAT_AT_STALL * (m.current / m.stallA) ** 2
    const rate = heat - COOL_GAIN * (m.temp - TEMP_AMBIENT)
    const eta = rate > 0 ? Math.max(0, (TEMP_LIMIT - m.temp) / rate) : Infinity
    this.emit('motor.stall', 6, () => ({
      severity: 'destructive',
      subject: `#${m.canId} ${m.label}`,
      headline: `stalled at ${Math.round(m.current)} A for ${m.stallSec.toFixed(1)} s — ${Math.round(m.duty * 100)}% output, ${Math.round(m.rpm)} rpm`,
      detail: [
        `winding estimate ${Math.round(m.temp)} °C, crossing ${TEMP_LIMIT} °C in ${Number.isFinite(eta) ? eta.toFixed(1) + ' s' : '—'}`,
        `if this ran on a real robot: the ${m.model} burns its windings and can take the ${m.controller} with it.`,
        m.limitA === null
          ? `no stator current limit is declared for this motor — nothing derates it.`
          : `your code declares a ${m.limitA} A stator limit, so check StatorCurrentLimitEnable is true — this should have derated.`,
        `fix: enable a 40 A stator limit, or gear down so the jam cannot hold the shaft.`,
      ],
      source: `${m.subsystem}.java  setControl(...)`,
    }))
  }

  private thermalWarning(m: MotorState): void {
    this.emit(`motor.warm.${m.canId}`, 8, () => ({
      severity: 'advisory',
      subject: `#${m.canId} ${m.label}`,
      headline: `winding at ${Math.round(m.temp)} °C — above the comfortable band`,
      detail: [
        `torque falls off as the magnets heat, so any PID or LUT that assumes 12 V will drift.`,
        `keep the command on longer and this becomes a destructive event.`,
      ],
    }))
  }

  private thermalVerdict(m: MotorState): void {
    this.emit(`motor.thermal.${m.canId}`, 10, () => ({
      severity: 'destructive',
      subject: `#${m.canId} ${m.label}`,
      headline: `winding ${Math.round(m.temp)} °C exceeds the ${TEMP_LIMIT} °C limit`,
      detail: [
        `on a real robot this is a dead motor: varnish boils off, magnets demagnetise, the controller follows.`,
        `fix: current limit, better gearing, or stop pinning the mechanism against a stop.`,
      ],
      source: `${m.subsystem}.java  setControl(...)`,
    }))
  }

  private powerChecks(dt: number): void {
    this.mainBreakerSec = this.totalA > 120 ? this.mainBreakerSec + dt : 0
    if (this.mainBreakerSec > 2) {
      this.emit('breaker.main', 12, () => ({
        severity: 'match_loss',
        subject: 'power distribution',
        headline: `${Math.round(this.totalA)} A for ${this.mainBreakerSec.toFixed(1)} s — the 120 A main breaker trips`,
        detail: [
          `everything on the robot dies at once, mid-match.`,
          `if this ran on a real robot: you lose the match, not just the mechanism.`,
          `fix: stator limits on every motor before you ever queue.`,
        ],
      }))
    }

    this.brownoutSec = this.batteryV < 6.8 ? this.brownoutSec + dt : 0
    if (this.brownoutSec > 0.25) {
      this.emit('power.brownout', 8, () => ({
        severity: 'match_loss',
        subject: 'battery bus',
        headline: `bus at ${this.batteryV.toFixed(1)} V — below the 6.8 V brownout threshold`,
        detail: [
          `the roboRIO resets, controllers drop out, the radio stutters.`,
          `current draw: ${Math.round(this.totalA)} A through a 0.018 Ω pack.`,
        ],
      }))
    }
  }
}
