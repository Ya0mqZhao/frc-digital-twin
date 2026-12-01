export interface PadInputs {
  connected: boolean
  name: string
  throttle: number
  turn: number
  /** raw pressed state per standard-mapping button, so the team's own bindings can be read */
  buttons: boolean[]
  /** analogue value per button, for trigger-only bindings */
  values: number[]
  shoot: boolean
  aux: boolean
  climb: boolean
  /** rising edges, so a held button only fires once */
  jamPressed: boolean
  blueprintPressed: boolean
  resetPressed: boolean
}

const DEADZONE = 0.16

const STYLE = `
.brand .pad {
  margin: 6px 0 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: #6f7d8f;
}
.brand .pad i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #48505c;
  display: inline-block;
}
.brand .pad.live { color: #9aa6b5; }
.brand .pad.live i { background: #3fb950; box-shadow: 0 0 6px rgba(63, 185, 80, 0.7); }
`

function applyDeadzone(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) < DEADZONE) return 0
  const scaled = (Math.abs(value) - DEADZONE) / (1 - DEADZONE)
  return Math.sign(value) * Math.min(1, scaled)
}

function shortName(id: string): string {
  return id.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || 'controller'
}

/**
 * Standard-mapping gamepad support. Chrome and Firefox only expose a pad after
 * the first button press, so the reader also adopts any pad that shows up in
 * navigator.getGamepads() while polling.
 */
export class GamepadReader {
  private index: number | null = null
  private held = new Set<number>()
  private chip: HTMLElement | null = null
  private dot: HTMLElement | null = null
  private text: HTMLElement | null = null
  private hint = 'harness keys'
  name = ''

  onChange: (message: string) => void = () => {}

  constructor() {
    const style = document.createElement('style')
    style.textContent = STYLE
    document.head.append(style)

    const brand = document.querySelector('.brand')
    if (brand) {
      const chip = document.createElement('p')
      chip.className = 'pad'
      const dot = document.createElement('i')
      const text = document.createElement('span')
      text.textContent = 'controller: none'
      chip.append(dot, text)
      brand.append(chip)
      this.chip = chip
      this.dot = dot
      this.text = text
    }

    window.addEventListener('gamepadconnected', (event) => {
      const pad = (event as GamepadEvent).gamepad
      this.adopt(pad.index, pad.id)
    })
    window.addEventListener('gamepaddisconnected', (event) => {
      const pad = (event as GamepadEvent).gamepad
      if (this.index === pad.index) {
        this.index = null
        this.name = ''
        this.held.clear()
        this.paint(false)
        this.onChange('controller disconnected')
      }
    })
  }

  /** Set by the host once it knows whether the code declares its own button map. */
  setHint(hint: string, detail = ''): void {
    this.hint = hint
    if (this.chip) this.chip.title = detail || hint
    this.paint(this.index !== null)
  }

  private adopt(index: number, id: string): void {
    if (this.index === index) return
    this.index = index
    this.name = shortName(id)
    this.paint(true)
    this.onChange(`controller connected — ${this.name} · ${this.hint}`)
  }

  private paint(live: boolean): void {
    if (!this.chip || !this.text) return
    this.chip.classList.toggle('live', live)
    this.text.textContent = live
      ? `controller: ${this.name}${this.hint ? ` · ${this.hint}` : ''}`
      : 'controller: none'
    if (this.dot) this.dot.className = live ? 'on' : ''
  }

  poll(): PadInputs {
    const empty: PadInputs = {
      connected: false,
      name: '',
      throttle: 0,
      turn: 0,
      buttons: [],
      values: [],
      shoot: false,
      aux: false,
      climb: false,
      jamPressed: false,
      blueprintPressed: false,
      resetPressed: false,
    }

    const pads = navigator.getGamepads ? navigator.getGamepads() : []
    let found: Gamepad | null = null
    for (const candidate of pads) {
      if (!candidate || !candidate.connected) continue
      found = candidate
      break
    }

    if (!found) {
      if (this.index !== null) {
        this.index = null
        this.name = ''
        this.paint(false)
        this.onChange('controller disconnected')
      }
      this.held.clear()
      return empty
    }

    if (this.index !== found.index) this.adopt(found.index, found.id)

    const pad: Gamepad = found
    const pressed = (index: number): boolean => !!pad.buttons[index]?.pressed
    const analogue = (index: number): number => pad.buttons[index]?.value ?? 0

    let dpadThrottle = 0
    if (pressed(12)) dpadThrottle += 1
    if (pressed(13)) dpadThrottle -= 1
    let dpadTurn = 0
    if (pressed(14)) dpadTurn += 1
    if (pressed(15)) dpadTurn -= 1

    const throttle = Math.max(-1, Math.min(1, applyDeadzone(-(pad.axes[1] ?? 0)) + dpadThrottle))
    // the app's convention is +1 for left
    const turn = Math.max(-1, Math.min(1, applyDeadzone(-(pad.axes[0] ?? 0)) + dpadTurn))

    const now = new Set<number>()
    pad.buttons.forEach((button, index) => {
      if (button.pressed) now.add(index)
    })
    const rising = (index: number): boolean => now.has(index) && !this.held.has(index)
    const jamPressed = rising(2)
    const blueprintPressed = rising(4)
    const resetPressed = rising(5)
    this.held = now

    return {
      connected: true,
      name: this.name,
      throttle,
      turn,
      buttons: pad.buttons.map((button) => button.pressed),
      values: pad.buttons.map((button) => (button.value ?? (button.pressed ? 1 : 0))),
      shoot: pressed(0) || analogue(7) > 0.4,
      aux: pressed(1) || analogue(6) > 0.4,
      climb: pressed(3),
      jamPressed,
      blueprintPressed,
      resetPressed,
    }
  }
}
