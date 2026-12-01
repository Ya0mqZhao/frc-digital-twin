import type { Channel } from './program'

export interface Binding {
  /** standard-mapping button index, or null when the binding is a trigger axis */
  button: number | null
  /** standard-mapping axis index for triggers (LT 6, RT 7) */
  axis: number | null
  /** short label for the terminal: A, LB, RT, dpad up … */
  label: string
  /** the source line it came from, e.g. driver.a().whileTrue(shootCmd) */
  source: string
  channel: Channel
  mode: 'hold' | 'toggle'
}

export interface BindingReport {
  bindings: Binding[]
  /** controller variables the file declares, e.g. ["driver", "operator"] */
  controllers: string[]
}

const BUTTONS: Record<string, { button: number; label: string }> = {
  a: { button: 0, label: 'A' },
  b: { button: 1, label: 'B' },
  x: { button: 2, label: 'X' },
  y: { button: 3, label: 'Y' },
  leftbumper: { button: 4, label: 'LB' },
  rightbumper: { button: 5, label: 'RB' },
  back: { button: 8, label: 'back' },
  start: { button: 9, label: 'start' },
  leftstick: { button: 10, label: 'left stick' },
  rightstick: { button: 11, label: 'right stick' },
  povup: { button: 12, label: 'dpad up' },
  povdown: { button: 13, label: 'dpad down' },
  povleft: { button: 14, label: 'dpad left' },
  povright: { button: 15, label: 'dpad right' },
}

const TRIGGERS: Record<string, { axis: number; label: string }> = {
  lefttrigger: { axis: 6, label: 'LT' },
  righttrigger: { axis: 7, label: 'RT' },
}

/** WPILib trigger methods that latch a command while a button is held or after it is pressed. */
const ACTIONS: Record<string, 'hold' | 'toggle'> = {
  whiletrue: 'hold',
  ontrue: 'hold',
  whenpressed: 'hold',
  whileheld: 'hold',
  toggleontrue: 'toggle',
  toggleonfalse: 'toggle',
}

/** WPILib's 1-based button numbers, for the legacy JoystickButton constructor. */
const LEGACY_BUTTONS: Record<string, number> = {
  ka: 0,
  kb: 1,
  kx: 2,
  ky: 3,
  kleftbumper: 4,
  krightbumper: 5,
  kback: 8,
  kstart: 9,
  kleftstick: 10,
  krightstick: 11,
}

/**
 * Which channel an action touches. This deliberately mirrors the motor-name
 * heuristic in program.ts so a button and the motors it spins land on the same
 * channel — the twin does not need to know the command's semantics, only its name.
 */
function channelFor(command: string): Channel {
  const text = command.toLowerCase()
  if (/climb|winch|elevat|lift|tower|hook|hang/.test(text)) return 'climb'
  if (/shoot|hood|launch|flywheel/.test(text)) return 'shoot'
  if (/drive|swerve|wheel|tank|arcade/.test(text)) return 'drive'
  return 'aux'
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

/** The text between the parentheses that open at `open`, or null if they never close. */
function argText(text: string, open: number): string | null {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const character = text[i]
    if (character === '(') depth++
    else if (character === ')') {
      depth--
      if (depth === 0) return text.slice(open + 1, i)
    }
  }
  return null
}

function clean(source: string): string {
  return source.replace(/\s+/g, ' ').trim()
}

/**
 * Reads controller button bindings out of robot code, so the twin is driven by the
 * team's own control map instead of one baked into the harness. Only the common
 * idioms are understood (`.a().whileTrue(cmd)`, legacy `new JoystickButton(...)`);
 * anything else is ignored rather than guessed at.
 */
export function parseBindings(source: string): BindingReport {
  const text = stripComments(source)
  const controllers = new Set<string>()
  const bindings: Binding[] = []
  const seen = new Set<string>()

  const CONTROLLER = /(\w+)\s*=\s*new\s+([\w.]*(?:Xbox|Joystick|PS4|PS5|GenericHID|HID)[\w.]*)\s*\(/g
  let decl = CONTROLLER.exec(text)
  while (decl !== null) {
    controllers.add(decl[1])
    decl = CONTROLLER.exec(text)
  }

  const CHAIN = /(\w+)\s*\.\s*(\w+)\s*\(\s*([0-9]*\.?[0-9]*)\s*\)/g
  let match = CHAIN.exec(text)
  while (match !== null) {
    const method = match[2].toLowerCase()
    const button = BUTTONS[method]
    const trigger = TRIGGERS[method]
    if (button || trigger) {
      let index = match.index + match[0].length
      while (index < text.length && /\s/.test(text[index])) index++
      if (text[index] === '.') {
        const call = /^\.\s*(\w+)\s*\(/.exec(text.slice(index))
        const mode = call ? ACTIONS[call[1].toLowerCase()] : undefined
        if (call && mode) {
          const open = index + call[0].length - 1
          const argument = argText(text, open)
          if (argument !== null) {
            const line = clean(text.slice(match.index, open + argument.length + 2)).slice(0, 110)
            if (line.length > 0 && !seen.has(line)) {
              seen.add(line)
              bindings.push({
                button: button ? button.button : null,
                axis: trigger ? trigger.axis : null,
                label: button ? button.label : trigger!.label,
                source: line,
                channel: channelFor(argument),
                mode,
              })
            }
          }
        }
      }
    }
    match = CHAIN.exec(text)
  }

  const LEGACY = /new\s+JoystickButton\s*\(\s*\w+\s*,\s*([\w.]+)\s*\)\s*\.\s*(\w+)\s*\(/g
  let legacy = LEGACY.exec(text)
  while (legacy !== null && bindings.length < 64) {
    const constant = (legacy[1].split('.').pop() ?? '').toLowerCase()
    const index = LEGACY_BUTTONS[constant]
    const mode = ACTIONS[legacy[2].toLowerCase()]
    if (index !== undefined && mode) {
      const head = legacy[0]
      const open = legacy.index + head.length - 1
      const argument = argText(text, open) ?? ''
      const line = clean(`${head}${argument})`).slice(0, 110)
      if (!seen.has(line)) {
        seen.add(line)
        bindings.push({
          button: index,
          axis: null,
          label: BUTTONS[Object.keys(BUTTONS).find((k) => BUTTONS[k].button === index) ?? 'a']?.label ?? `button ${index}`,
          source: line,
          channel: channelFor(argument),
          mode,
        })
      }
    }
    legacy = LEGACY.exec(text)
  }

  return { bindings: bindings.slice(0, 64), controllers: [...controllers] }
}
