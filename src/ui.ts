import type { DiagnosticEvent, MotorState } from './sim'

interface RowRefs {
  root: HTMLButtonElement
  dot: HTMLElement
  name: HTMLElement
  amps: HTMLElement
  temp: HTMLElement
  bar: HTMLElement
}

export class Dock {
  private rows = new Map<number, RowRefs>()
  private signature = ''
  private open = false

  constructor(
    private panel: HTMLElement,
    private toggle: HTMLButtonElement,
    private label: HTMLElement,
    private dot: HTMLElement,
    private list: HTMLElement,
    private foot: HTMLElement,
    private search: HTMLInputElement,
    private onFocusMotor: (canId: number) => void,
  ) {
    toggle.addEventListener('click', () => this.setOpen(!this.open))
    search.addEventListener('input', () => this.applyFilter())
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault()
        this.setOpen(!this.open)
      } else if (e.key === 'Escape' && this.open) {
        this.setOpen(false)
      }
    })
  }

  private setOpen(open: boolean): void {
    this.open = open
    this.panel.hidden = !open
    this.toggle.setAttribute('aria-expanded', String(open))
    if (open) this.search.focus()
  }

  private applyFilter(): void {
    const q = this.search.value.trim().toLowerCase()
    for (const row of this.rows.values()) {
      const text = row.root.textContent?.toLowerCase() ?? ''
      row.root.hidden = q.length > 0 && !text.includes(q)
    }
  }

  update(motors: MotorState[]): void {
    const signature = motors.map((m) => `${m.canId}:${m.label}:${m.controller}`).join('|')
    if (signature !== this.signature) {
      this.signature = signature
      this.rebuild(motors)
    }

    let faults = 0
    let warns = 0
    for (const motor of motors) {
      const row = this.rows.get(motor.canId)
      if (!row) continue
      if (motor.status === 'fault') faults++
      else if (motor.status === 'warn') warns++

      row.root.className = `row ${motor.status}`
      row.dot.className = `dot ${motor.status}`
      row.name.textContent = motor.label
      row.amps.textContent = `${Math.round(Math.abs(motor.current))} A`
      row.temp.textContent = `${Math.round(motor.temp)}°`
      row.bar.style.width = `${Math.min(100, Math.round(Math.abs(motor.duty) * 100))}%`
    }

    this.label.textContent = motors.length === 0 ? 'no motors' : `${motors.length} motors`
    this.dot.className = `dot ${faults > 0 ? 'fault' : warns > 0 ? 'warn' : 'ok'}`
    const bad = faults + warns
    if (bad > 0) this.label.textContent += ` · ${bad} ⚠`
    this.foot.textContent =
      faults > 0
        ? `${faults} motor${faults > 1 ? 's' : ''} past a physical limit`
        : warns > 0
          ? `${warns} motor${warns > 1 ? 's' : ''} running hot or stalled`
          : 'all motors within modelled limits'
  }

  private rebuild(motors: MotorState[]): void {
    this.list.textContent = ''
    this.rows.clear()
    for (const motor of motors) {
      const root = document.createElement('button')
      root.className = 'row'
      root.type = 'button'
      root.dataset.canId = String(motor.canId)

      const dot = document.createElement('span')
      dot.className = 'dot idle'
      const name = document.createElement('span')
      name.className = 'name'
      const id = document.createElement('span')
      id.className = 'id'
      id.textContent = `#${motor.canId}`
      const ctrl = document.createElement('span')
      ctrl.className = 'ctrl'
      ctrl.textContent = motor.controller
      const barWrap = document.createElement('span')
      barWrap.className = 'bar'
      const bar = document.createElement('i')
      barWrap.append(bar)
      const amps = document.createElement('span')
      amps.className = 'amps'
      const temp = document.createElement('span')
      temp.className = 'temp'

      root.append(dot, name, id, ctrl, barWrap, amps, temp)
      root.addEventListener('click', () => this.onFocusMotor(motor.canId))
      this.list.append(root)
      this.rows.set(motor.canId, { root, dot, name, amps, temp, bar })
    }
    this.applyFilter()
  }
}

export class Terminal {
  constructor(private log: HTMLElement) {}

  clear(): void {
    this.log.textContent = ''
  }

  line(text: string, cls: 'io' | 'info' = 'io'): void {
    const div = document.createElement('div')
    div.className = `line ${cls}`
    div.textContent = text
    this.log.append(div)
    this.scroll()
  }

  push(event: DiagnosticEvent): void {
    const wrap = document.createElement('div')
    wrap.className = `event ${event.severity}`

    const head = document.createElement('div')
    head.className = 'head'
    const tag = document.createElement('span')
    tag.className = 'tag'
    tag.textContent = event.severity.replace('_', ' ').toUpperCase()
    const subject = document.createElement('span')
    subject.className = 'subject'
    subject.textContent = event.subject
    const time = document.createElement('span')
    time.className = 'time'
    time.textContent = `t=${event.t.toFixed(1)}s`
    head.append(tag, subject, time)

    const headline = document.createElement('p')
    headline.className = 'headline'
    headline.textContent = event.headline

    const list = document.createElement('ul')
    for (const line of event.detail) {
      const li = document.createElement('li')
      li.textContent = line
      list.append(li)
    }

    wrap.append(head, headline, list)
    if (event.source) {
      const src = document.createElement('div')
      src.className = 'src'
      src.textContent = `code: ${event.source}`
      wrap.append(src)
    }

    this.log.append(wrap)
    this.scroll()
  }

  private scroll(): void {
    this.log.scrollTop = this.log.scrollHeight
  }
}
