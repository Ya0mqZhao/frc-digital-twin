import type { CadProgress } from './cad'

export interface OnboardingHandlers {
  /** Concatenated source of the uploaded files; returns how many motors were parsed. */
  onCode: (source: string, label: string) => number
  /**
   * The whole CAD selection: a .glb on its own, or a .gltf together with the .bin and
   * textures it names. Resolves to a one-line summary for the note next to the step.
   * Rejects with a plain sentence; the caller has already put the kitbot back in shot.
   */
  onCad: (files: File[], onProgress: (progress: CadProgress) => void) => Promise<string>
  onKitbot: () => void
  onReady: () => void
}

const STYLE = `
.ob {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(6, 9, 13, 0.78);
  backdrop-filter: blur(6px);
}
.ob[hidden] { display: none; }
.ob-card {
  width: min(660px, 100%);
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  background: rgba(17, 21, 28, 0.98);
  border: 1px solid #232a35;
  border-radius: 12px;
  padding: 20px 22px 18px;
  box-shadow: 0 30px 70px rgba(0, 0, 0, 0.6);
}
.ob-card h2 {
  margin: 0;
  font-size: 15px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.ob-card header p { margin: 6px 0 0; color: #8b96a6; font-size: 11.5px; line-height: 1.5; }
.ob-step {
  margin-top: 16px;
  padding: 12px 13px;
  border: 1px solid #232a35;
  border-radius: 9px;
  background: #0e1218;
}
.ob-step[data-done="true"] { border-color: #1f4d2b; }
.ob-step[data-drop="true"] { border-color: #58a6ff; background: #101823; }
.ob-progress {
  height: 4px;
  margin-top: 9px;
  border-radius: 2px;
  background: #141a23;
  overflow: hidden;
}
.ob-progress[hidden] { display: none; }
.ob-progress i {
  display: block;
  height: 100%;
  width: 0%;
  border-radius: 2px;
  background: linear-gradient(90deg, #2f5f92, #58a6ff, #2f5f92);
  background-size: 200% 100%;
  animation: ob-sheen 1.1s linear infinite;
  transition: width 160ms ease-out;
}
@keyframes ob-sheen {
  from { background-position: 0 0; }
  to { background-position: -200% 0; }
}
.ob-step-head { display: flex; align-items: center; gap: 9px; }
.ob-step-head h3 { margin: 0; font-size: 12px; font-weight: 600; }
.ob-num {
  width: 18px; height: 18px;
  display: grid; place-items: center;
  border-radius: 50%;
  background: #1b2330;
  border: 1px solid #2b3546;
  font-size: 10px;
  color: #b6c1d0;
}
.ob-step[data-done="true"] .ob-num { background: #16321f; border-color: #2f6f3f; color: #7ee08d; }
.ob-state { margin-left: auto; font-size: 10px; color: #6f7d8f; letter-spacing: 0.08em; text-transform: uppercase; }
.ob-step[data-done="true"] .ob-state { color: #7ee08d; }
.ob-help { margin: 7px 0 0; color: #8b96a6; font-size: 11px; line-height: 1.55; }
.ob-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.ob-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border: 1px solid #2b3546;
  border-radius: 6px;
  background: #1b2330;
  color: #d7dee9;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.ob-btn:hover { border-color: #58a6ff; }
.ob-btn.primary { background: #16304d; border-color: #2f5f92; }
.ob-btn.warn { background: #2a2313; border-color: #6b5a20; color: #e3d9b6; }
.ob-btn.warn:hover { border-color: #d29922; }
.ob-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.ob-note { margin: 8px 0 0; font-size: 10.5px; color: #7d8797; }
.ob-note.bad { color: #f85149; }
.ob-warn {
  margin-top: 10px;
  padding: 9px 11px;
  border-left: 2px solid #d29922;
  border-radius: 0 6px 6px 0;
  background: #17130a;
}
.ob-warn[hidden] { display: none; }
.ob-warn strong { font-size: 11px; color: #e3c46a; }
.ob-warn p { margin: 5px 0 0; font-size: 10.5px; line-height: 1.55; color: #a89c7d; }
.ob-card footer {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid #232a35;
}
.ob-start { padding: 8px 18px; font-size: 12px; }
.ob-hint { color: #6f7d8f; font-size: 10.5px; }
.ob-setup {
  background: #1b2330;
  border: 1px solid #2b3546;
  color: #d7dee9;
  border-radius: 5px;
  font: inherit;
  font-size: 10px;
  padding: 3px 8px;
  cursor: pointer;
  text-transform: none;
  letter-spacing: 0;
}
.ob-setup:hover { border-color: #58a6ff; }
`

const CODE_EXT = /\.(java|kt|kts|scala)$/i
/** Caps so a whole home directory or a vendored tree cannot lock up the tab. */
const MAX_FILES = 400
const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_BYTES = 12 * 1024 * 1024

interface CodeRead {
  source: string
  count: number
  lines: number
  /** files in the selection that were not code */
  ignored: number
  /** code files dropped because of the size caps */
  oversize: number
}

function readCode(files: File[]): Promise<CodeRead> {
  const wanted = files.filter((file) => CODE_EXT.test(file.name))
  const ignored = files.length - wanted.length
  const kept: File[] = []
  let total = 0
  let oversize = 0
  for (const file of wanted) {
    if (kept.length >= MAX_FILES || file.size > MAX_FILE_BYTES || total + file.size > MAX_TOTAL_BYTES) {
      oversize++
      continue
    }
    kept.push(file)
    total += file.size
  }
  return Promise.all(
    kept.map(async (file) => {
      const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
      const text = await file.text()
      return { path, text }
    }),
  ).then((entries) => {
    entries.sort((a, b) => a.path.localeCompare(b.path))
    const source = entries
      .map((entry) => `// ── ${entry.path}\n${entry.text}`)
      .join('\n\n')
    const lines = source.split('\n').length
    return { source, count: entries.length, lines, ignored, oversize }
  })
}

export function mountOnboarding(handlers: OnboardingHandlers): { open: () => void } {
  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)

  const overlay = document.createElement('div')
  overlay.className = 'ob'
  overlay.innerHTML = `
    <div class="ob-card" role="dialog" aria-modal="true" aria-labelledby="ob-title">
      <header>
        <h2 id="ob-title">Start a session</h2>
        <p>Two things are required before the robot can run: your code, and a robot to drive.
           Both are read in this browser tab — nothing is uploaded to a server.</p>
      </header>

      <section class="ob-step" id="ob-step-code">
        <div class="ob-step-head">
          <span class="ob-num">1</span>
          <h3>Your robot code</h3>
          <span class="ob-state" id="ob-code-state">waiting</span>
        </div>
        <p class="ob-help">Pick the folder that holds your subsystem files, or select the <code>.java</code>
           files themselves. Every class in it is parsed for motors, CAN ids, buses and stator limits.</p>
        <div class="ob-actions">
          <label class="ob-btn primary">Choose code folder
            <input id="ob-dir" type="file" webkitdirectory directory multiple hidden />
          </label>
          <label class="ob-btn">Choose files
            <input id="ob-files" type="file" accept=".java,.kt,.kts,.scala" multiple hidden />
          </label>
        </div>
        <p class="ob-note" id="ob-code-note">no code loaded</p>
      </section>

      <section class="ob-step" id="ob-step-cad">
        <div class="ob-step-head">
          <span class="ob-num">2</span>
          <h3>Your robot CAD</h3>
          <span class="ob-state" id="ob-cad-state">waiting</span>
        </div>
        <p class="ob-help">Drag the whole export in, or pick every file it wrote: the <code>.gltf</code> plus its
           <code>.bin</code> and textures, or a single <code>.glb</code> (Draco-compressed is fine). Fusion, Onshape and
           Blender all write glTF; STEP is not read directly. It is scaled to a 0.95 m footprint and stood on the carpet.</p>
        <div class="ob-actions">
          <label class="ob-btn primary">Choose CAD files
            <input id="ob-cad" type="file" accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp" multiple hidden />
          </label>
          <button class="ob-btn warn" id="ob-kitbot" type="button">I don't have CAD yet — use kitbot CAD</button>
        </div>
        <div class="ob-progress" id="ob-cad-progress" hidden><i></i></div>
        <div class="ob-warn" id="ob-warn" hidden>
          <strong>Nothing is guaranteed to behave the same way.</strong>
          <p>The kitbot is a generic stand-in chassis. Your mechanism layout, mass and clearances will not
             match it, so jam, collision and climb-clearance verdicts are illustrative only — the code-level
             checks (duplicate CAN ids, missing stator limits, thermal timing) still apply.
             Official kitbot CAD comes from the vendors — REV, WestCoast Products, AndyMark and ThriftyBot
             publish it — export that to glTF and upload it whenever you want the real shape.</p>
        </div>
        <p class="ob-note" id="ob-cad-note">no robot loaded</p>
      </section>

      <footer>
        <button class="ob-start ob-btn primary" id="ob-start" type="button" disabled>Start</button>
        <span class="ob-hint" id="ob-hint">load your code and pick a robot first</span>
      </footer>
    </div>
  `
  document.body.append(overlay)

  const $ = <T extends HTMLElement>(id: string): T => overlay.querySelector(`#${id}`) as T

  const codeStep = $('ob-step-code')
  const cadStep = $('ob-step-cad')
  const codeState = $('ob-code-state')
  const cadState = $('ob-cad-state')
  const codeNote = $('ob-code-note')
  const cadNote = $('ob-cad-note')
  const warn = $('ob-warn')
  const start = $<HTMLButtonElement>('ob-start')
  const hint = $('ob-hint')

  let codeDone = false
  let cadDone = false

  const refresh = (): void => {
    start.disabled = !(codeDone && cadDone)
    if (codeDone && cadDone) hint.textContent = 'ready — the field and your robot are waiting'
    else if (!codeDone && !cadDone) hint.textContent = 'load your code and pick a robot first'
    else if (!codeDone) hint.textContent = 'step 1: load your robot code'
    else hint.textContent = 'step 2: upload your CAD or use the kitbot stand-in'
  }

  const isCode = (event: Event): void => {
    const input = event.target as HTMLInputElement
    const files = input.files ? [...input.files] : []
    if (files.length === 0) return
    codeNote.className = 'ob-note'
    codeNote.textContent = `reading ${files.length} file${files.length > 1 ? 's' : ''}…`
    void readCode(files)
      .then(({ source, count, lines, ignored, oversize }) => {
        if (count === 0) {
          codeNote.className = 'ob-note bad'
          codeNote.textContent =
            oversize > 0
              ? `${oversize} code file${oversize > 1 ? 's' : ''} past the size cap (2 MB each, 12 MB total) — pick the subsystem folder, not the whole project`
              : 'no .java files in that selection — pick the subsystem folder itself'
          return
        }
        const motors = handlers.onCode(source, count === 1 ? files[0].name : `${count} files`)
        codeDone = true
        codeStep.dataset.done = 'true'
        codeState.textContent = 'loaded'
        const extras: string[] = []
        if (ignored > 0) extras.push(`${ignored} other file${ignored > 1 ? 's' : ''} ignored`)
        if (oversize > 0) extras.push(`${oversize} skipped for size`)
        codeNote.textContent = `${count} file${count > 1 ? 's' : ''} · ${lines} lines · ${motors} motor${motors === 1 ? '' : 's'} found${extras.length > 0 ? ` · ${extras.join(' · ')}` : ''}`
        refresh()
      })
      .catch((error: unknown) => {
        codeNote.className = 'ob-note bad'
        codeNote.textContent = `could not read those files: ${String(error)}`
      })
  }

  $<HTMLInputElement>('ob-dir').addEventListener('change', isCode)
  $<HTMLInputElement>('ob-files').addEventListener('change', isCode)

  const progress = $<HTMLDivElement>('ob-cad-progress')
  const progressBar = progress.querySelector('i') as HTMLElement

  const runCad = (files: File[]): void => {
    if (files.length === 0) return
    cadNote.className = 'ob-note'
    cadNote.textContent = files.length === 1 ? `reading ${files[0].name}…` : `reading ${files.length} files…`
    progress.hidden = false
    progressBar.style.width = '4%'
    warn.hidden = true
    void handlers
      .onCad(files, (step) => {
        cadNote.textContent = step.message
        progressBar.style.width = `${Math.max(4, Math.round(step.ratio * 100))}%`
      })
      .then((summary) => {
        cadDone = true
        cadStep.dataset.done = 'true'
        cadState.textContent = 'loaded'
        cadNote.textContent = summary
        refresh()
      })
      .catch((error: unknown) => {
        // the scene already shows the kitbot again, so this can simply explain why
        cadNote.className = 'ob-note bad'
        cadNote.textContent = (error as Error).message
        cadDone = true
        cadStep.dataset.done = 'true'
        cadState.textContent = 'kitbot'
        warn.hidden = false
        refresh()
      })
      .finally(() => {
        progress.hidden = true
      })
  }

  $<HTMLInputElement>('ob-cad').addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement
    runCad(input.files ? [...input.files] : [])
    // let the same files be picked again after a failure
    input.value = ''
  })

  // the whole step is a drop target, so a split export can be dragged in as one gesture
  cadStep.addEventListener('dragover', (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    cadStep.dataset.drop = 'true'
  })
  cadStep.addEventListener('dragleave', () => {
    delete cadStep.dataset.drop
  })
  cadStep.addEventListener('drop', (event) => {
    event.preventDefault()
    delete cadStep.dataset.drop
    const dropped = event.dataTransfer?.files
    if (dropped && dropped.length > 0) runCad([...dropped])
  })

  $<HTMLButtonElement>('ob-kitbot').addEventListener('click', () => {
    handlers.onKitbot()
    cadDone = true
    cadStep.dataset.done = 'true'
    cadState.textContent = 'kitbot'
    cadNote.textContent = 'kitbot stand-in selected — results will not match your real robot'
    warn.hidden = false
    refresh()
  })

  const close = (): void => {
    overlay.hidden = true
    // hand keyboard focus back to the page, so space and the harness keys work again
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    handlers.onReady()
  }

  start.addEventListener('click', close)
  refresh()

  // a "setup" control in the code panel reopens this at any time
  const setup = document.createElement('button')
  setup.type = 'button'
  setup.className = 'ob-setup'
  setup.textContent = 'setup'
  setup.addEventListener('click', () => {
    overlay.hidden = false
    start.textContent = 'Done'
  })
  const head = document.querySelector('.code-panel .panel-head')
  const modeLabel = head?.querySelector('#mode-label')
  if (head) head.insertBefore(setup, modeLabel ?? null)

  return {
    open: () => {
      overlay.hidden = false
      start.textContent = 'Done'
    },
  }
}
