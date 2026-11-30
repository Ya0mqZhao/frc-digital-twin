import type { DeclaredMotor, Program } from './program'

export type Severity = 'info' | 'warning' | 'broken' | 'critical'

export interface DiagnosticEvent {
  key: string
  t: number
  severity: Severity
  subject: string
  headline: string
  detail: string[]
  source?: string
}

export interface MotorState {
  canId: number
  label: string
  controller: string
  duty: number
  rpm: number
  current: number
  temp: number
  /** 0..1, 1 = at the model's stall threshold */
  stall: number
  status: 'idle' | 'ok' | 'warn' | 'fault'
  blocked: boolean
}

export interface Inputs {
  throttle: number
  strafe: number
  shooter: boolean
  intake: boolean
  climb: boolean
  jam: boolean
}

export const BREAKER_A = 120
/** A stalled Kraken X60 pulls ~366 A at 12 V; 18.75 % duty keeps the mean under 120 A. */
export const HEAT_AT_STALL = 18.75
const AMBIENT = 24
const WARN_TEMP = 70
const FAULT_TEMP = 95
const MOTOR_CAN_IDS = new Set([1, 2, 3, 4, 14, 15, 20])

export class Simulation {
  private motors: MotorState[] = []
  private program: Program | null = null
  private emitted = new Set<string>()
  private events: DiagnosticEvent[] = []
  private battery = 12.6
  private time = 0
  private jamTimer = 0
  private brownoutTimer = 0
  private jamLatched = false

  load(program: Program): DiagnosticEvent[] {
    this.program = program
    this.emitted.clear()
    this.events = []
    this.battery = 12.6
    this.time = 0
    this.jamTimer = 0
    this.brownoutTimer = 0
    this.jamLatched = false

    this.motors = program.motors.map((motor: DeclaredMotor) => ({
      canId: motor.canId,
      label: motor.label,
      controller: motor.controller,
      duty: 0,
      rpm: 0,
      current: 0,
      temp: AMBIENT,
      stall: 0,
      status: 'idle',
      blocked: false,
    }))

    for (const collision of program.collisions) {
      this.emit({
        key: `can:${collision.bus}:${collision.canId}`,
        severity: 'critical',
        subject: `CAN ${collision.canId} on ${collision.bus}`,
        headline: 'two devices answer the same CAN id — on hardware, the bus arbitrates and one device silently ignores every command',
        detail: [
          `${collision.a}`,
          `${collision.b}`,
          'the vendor's device ID is written in flash: re-flash one of them to a free id and restart the roboRIO',
        ],
      })
    }

    const unmodelled = program.motors.filter((m: DeclaredMotor) => !MOTOR_CAN_IDS.has(m.canId))
    if (unmodelled.length > 0) {
      this.emit({
        key: 'unmodelled',
        severity: 'info',
        subject: 'model coverage',
        headline: `${unmodelled.length} declared motors have no part in the 3D robot, so they are simulated as free-spinning loads`,
        detail: unmodelled.map((m: DeclaredMotor) => `#${m.canId} ${m.label} — ${m.controller}${m.limitA === null ? ', no stator limit' : `, ${m.limitA} A limit`}`),
      })
    }

    return this.drain()
  }

  private emit(event: Omit<DiagnosticEvent, 't'>): void {
    if (this.emitted.has(event.key)) return
    this.emitted.add(event.key)
    this.events.push({ ...event, t: this.time })
  }

  drain(): DiagnosticEvent[] {
    const out = this.events
    this.events = []
    return out
  }

  get motorsState(): MotorState[] {
    return this.motors
  }

  get batteryVolts(): number {
    return this.battery
  }

  get elapsed(): number {
    return this.time
  }

  step(dt: number, inputs: Inputs): void {
    this.time += dt
    const jam = inputs.jam

    if (jam !== this.jamLatched) {
      this.jamLatched = jam
      this.jamTimer = 0
      if (jam) {
        this.emit({
          key: 'jam.start',
          severity: 'warning',
          subject: 'SHOOTER/flywheel',
          headline: 'a FUEL ball is jammed against the hood — the flywheel cannot accelerate',
          detail: [
            'the TalonFX keeps its requested duty, so current climbs toward stall and the rotor stops turning',
            'a stalled Kraken at 12 V pulls about 366 A, roughly 4.4 kW of heat in the windings',
          ],
          source: 'shooter.java — new TalonFX(14), new TalonFX(15)',
        })
      } else {
        this.emit({ key: 'jam.clear', severity: 'info', subject: 'SHOOTER/flywheel', headline: 'jam cleared — flywheel spins back up', detail: [] })
      }
    }

    for (const motor of this.motors) {
      const declaration = this.program?.motors.find((m) => m.canId === motor.canId)
      const limit = declaration?.limitA ?? null
      let demand = 0

      switch (declaration?.channel ?? 'aux') {
        case 'drive':
          demand = Math.max(Math.abs(inputs.throttle), Math.abs(inputs.strafe))
          break
        case 'shoot':
          demand = inputs.shooter ? 1 : 0
          break
        case 'climb':
          demand = inputs.climb ? 1 : 0
          break
        default:
          demand = inputs.intake ? 0.8 : 0
      }

      // breaker: main 120 A, 40 A branch limit per motor when the code declares one
      const ceilingDuty = limit === null ? 1 : limit / 366
      let duty = Math.min(demand, ceilingDuty)
      const blocked = jam && declaration?.channel === 'shoot'

      if (blocked) {
        duty = Math.min(Math.max(demand, 0.35), 1)
        motor.rpm = 0
        motor.current = duty * 366
        motor.stall = 1
      } else if (duty <= 0.001) {
        motor.rpm *= 0.9
        motor.current = 6 * motor.rpm / 6000
        motor.stall = 0
      } else {
        const target = duty * (declaration?.targetRpm ?? 3000)
        motor.rpm += (target - motor.rpm) * Math.min(1, dt * 4)
        motor.current = 12 + duty * 80
        motor.stall = 0
      }

      // thermal: heat in, convection out
      const heatIn = (motor.current * motor.current) / 40000
      const cooling = (motor.temp - AMBIENT) / 240
      motor.temp += (heatIn - cooling) * dt * 6

      motor.duty = duty
      motor.status = motor.temp > FAULT_TEMP || motor.stall > 0.9 ? 'fault' : motor.temp > WARN_TEMP || motor.stall > 0.5 ? 'warn' : duty > 0.01 ? 'ok' : 'idle'

      if (motor.stall >= 0.99 && declaration?.channel === 'shoot') {
        this.jamTimer += dt
        if (this.jamTimer > 1.4) {
          this.emit({
            key: `stall:${motor.canId}`,
            severity: 'broken',
            subject: `#${motor.canId} ${motor.label}`,
            headline: 'this motor would have burned out its stator on a real robot',
            detail: [
              `held at ${(duty * 100).toFixed(0)} % duty with the rotor locked → ${Math.round(motor.current)} A through a winding rated for 40 A continuous`,
              `${(motor.current * motor.current * 0.03).toFixed(0)} W dissipated in a 1.1 kg motor for ${(this.jamTimer).toFixed(1)} s: the winding insulation is rated to about 155 °C and this reaches it in ~${Math.max(1, Math.round(155 / Math.max(1, motor.current / 12)))} s`,
              limit === null
                ? 'no stator current limit is configured in this file — the controller never folds the current back'
                : `the file does set a ${limit} A stator limit, which is why the model folds the duty back to ${(ceilingDuty * 100).toFixed(0)} %`,
              'fix: set StatorCurrentLimit to 40 A and add a jam detector that drops the request after 250 ms',
            ],
            source: `${declaration?.subsystem.toLowerCase()}.java — new ${declaration?.type}(${motor.canId})`,
          })
        }
      }
    }

    // brownout: total draw vs the 120 A main breaker
    const total = this.motors.reduce((sum, m) => sum + Math.abs(m.current), 0)
    this.battery += (12.6 - total * 0.0009 - this.battery) * Math.min(1, dt * 2)

    if (this.battery < 6.8) {
      this.brownoutTimer += dt
      if (this.brownoutTimer > 0.35) {
        this.emit({
          key: 'power.brownout',
          severity: 'broken',
          subject: 'PDP / main breaker',
          headline: `battery sagged to ${this.battery.toFixed(1)} V — the roboRIO browns out and the robot code restarts`,
          detail: [
            `combined draw ${Math.round(total)} A against a ${BREAKER_A} A main breaker`,
            'a real robot drops to 6 V for ~40 ms, the radio link dies and the match clock keeps running',
            'fix: stagger the shooter and drive demands, and lower the stator limits',
          ],
        })
      }
    } else if (this.battery > 11.0 && total > BREAKER_A * 1.1) {
      this.emit({
        key: 'breaker.main',
        severity: 'warning',
        subject: 'PDP / main breaker',
        headline: `momentary ${Math.round(total)} A draw across a ${BREAKER_A} A breaker`,
        detail: ['the breaker trips on a thermal curve, not instantly — sustained draw like this opens it in a few seconds'],
      })
    }

    const hottest = this.motors.reduce<MotorState | null>((hot, m) => (hot === null || m.temp > hot.temp ? m : hot), null)
    if (hottest && hottest.temp > WARN_TEMP) {
      this.emit({
        key: `thermal:${hottest.canId}`,
        severity: 'warning',
        subject: `#${hottest.canId} ${hottest.label}`,
        headline: `${hottest.temp.toFixed(0)} °C in the windings — 95 °C is where the controller cuts duty`,
        detail: ['heat builds as current squared and only leaves through the housing', 'clear the obstruction and let the motor cool before the next match'],
      })
    }
  }
}
