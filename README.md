# FRC Digital Twin

A browser-based FRC robot simulator where the **CAD is the robot**, the **code is the brain**, and instead of faking telemetry it tells you **what would have physically broken**.

> Unofficial prototype. Not affiliated with FIRST. Runs on the REBUILT (2026) field.

## Live, nothing to install

**https://ya0mqzhao.github.io/frc-digital-twin/**

It is a static bundle, so GitHub Pages serves the whole thing. Pushing to `main` rebuilds and republishes automatically via `.github/workflows/pages.yml` (Pages is already set to **GitHub Actions** as its source). Running it locally is only needed if you want to edit the simulator.

## What works today

- **REBUILT (2026) field**, built from the published dimensions: 16.54 × 8.07 m carpet, HUBs with the 41.7 in top opening at 72 in, 15° BUMPs, TRENCHes with 22.25 in clearance you can drive under, TOWER rungs at 27/45/63 in, DEPOTs, OUTPOSTs and 10 AprilTags at their mounting heights.
- **Your robot code, parsed live.** Upload the folder you actually work in, or load Java straight from a GitHub repo. It extracts the motor registry: CAN IDs (inline or via `static final int` constants), subsystem names, controller types, follower requests, stator/smart current limits and duplicate CAN IDs.
- **Your control map, not ours.** Button bindings are read from your code — `driver.a().whileTrue(...)`, `driver.rightTrigger(0.4).whileTrue(...)`, `driver.leftBumper().toggleOnTrue(...)`, `operator.y().onTrue(...)`, d-pad, plus the legacy `new JoystickButton(controller, XboxController.Button.kA.value).whenPressed(...)`. Each binding is matched to the motor channel by the command's name, so the pad presses the buttons your `RobotContainer` declares. The terminal lists what it found (`A→shoot`, `LB toggles aux`) and says so plainly when your code has no bindings.
- **Corner motor registry** — a pill that expands into a live table of every motor with its duty, current and temperature. Click a row to fly the camera to that part.
- **Failure verdicts.** A jammed flywheel, a stalled roller or a brownout produces a terminal entry with the measurement, the hardware consequence, the projected time to damage and a specific fix — plus the line of code responsible.
- **Blueprint render mode** (`B`) — white field, black edges, diagram-style.

## Run it locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # static output in dist/
```

Controls are the team's own: plug in a standard-mapping Xbox pad and the buttons do what your code's bindings say. Driving is the left stick (or `WASD`). Without bindings — or on a laptop with no pad — the harness keys work as overrides: `SPACE` shooter · `E` indexer/intake · `Q` climb · `J` jam the shooter · `B` blueprint · `R` reset.

The camera is free: drag (or one finger) to orbit, right-drag (or two fingers) to pan anywhere across the field, wheel or pinch to zoom from inside the robot out to the whole arena. A double-click, a double-tap or `F` re-frames the robot, and clicking a motor row re-centres on that part without moving you inside the model.

## How it loads robot code

`public/repo/manifest.json` lists a bundle of files in another repo. The app fetches them from
`raw.githubusercontent.com` at runtime, so **this repository contains none of your robot code** — it
contains the simulator. Point the manifest at your own repo to simulate your own robot.

The parse is deliberately shallow: it reads declarations, not semantics. It will not compile your Java,
follow control flow or evaluate arbitrary expressions — anything it cannot see is listed as a note rather than guessed
(an unresolvable CAN id, for example, is reported instead of invented).

## Uploading your own code and CAD

Setup asks for two things: your code folder and a robot. Code is filtered to `.java`, `.kt`, `.kts`, `.scala`
and capped at 400 files / 2 MB each / 12 MB total, so pointing it at a whole project does not hang the tab.
CAD is glTF or GLB, scaled to a 0.95 m footprint and grounded on the carpet. Pick or drag the whole export at once —
a single `.glb`, or a `.gltf` with the `.bin` and textures it names, which are resolved inside the tab and never fetched
from the network. Draco-compressed `.glb` loads, decoded in a worker; KTX2/Basis textures and STEP are not read.
A heavy assembly is read a chunk at a time behind a progress bar so the page stays usable, and one past the triangle cap
is refused with a plain error rather than silently decimated. Every cap is in `CAD_LIMITS` in `src/cad.ts`. If a load
fails for any reason the kitbot takes its place and the terminal says why, so the field is never left empty.
No kitbot CAD yet? The kitbot stand-in is offered with a warning, because clearance and jam verdicts then
describe a generic chassis, not yours.

Everything stays in the browser tab: no uploads, no accounts, no analytics. The page ships a Content-Security-Policy
that only allows its own bundle and `raw.githubusercontent.com` for source files; all parsed text is inserted as
text nodes, so a file name or a motor label can never become markup.

## Licensing

Runtime dependencies are MIT, Apache-2.0, BSD or ISC (three.js and Vite). No FIRST field CAD is
redistributed: field geometry is generated from published dimensions, and AprilTag markers are drawn
procedurally. Vendor motor figures are cited in the motor catalogue.
