# FRC Digital Twin

A browser-based FRC robot simulator where the **CAD is the robot**, the **code is the brain**, and instead of faking telemetry it tells you **what would have physically broken**.

> Unofficial prototype. Not affiliated with FIRST. Runs on the REBUILT (2026) field.

## Live, nothing to install

**https://ya0mqzhao.github.io/frc-digital-twin/**

It is a static bundle, so GitHub Pages serves the whole thing. Pushing to `main` rebuilds and republishes automatically via `.github/workflows/pages.yml` (Pages is already set to **GitHub Actions** as its source). Running it locally is only needed if you want to edit the simulator.

## What works today

- **REBUILT (2026) field**, built from the published dimensions: 16.54 × 8.07 m carpet, HUBs with the 41.7 in top opening at 72 in, 15° BUMPs, TRENCHes with 22.25 in clearance you can drive under, TOWER rungs at 27/45/63 in, DEPOTs, OUTPOSTs and 10 AprilTags at their mounting heights.
- **Your robot code, parsed live.** The program panel loads Java straight from a GitHub repo and extracts the motor registry: CAN IDs, subsystem names, controller types, follower requests, stator current limits and duplicate CAN IDs.
- **Corner motor registry** — a pill that expands into a live table of every motor with its duty, current and temperature. Click a row to fly the camera to that part.
- **Failure verdicts.** A jammed flywheel, a stalled roller or a brownout produces a terminal entry with the measurement, the hardware consequence, the projected time to damage and a specific fix — plus the line of code responsible.
- **Blueprint render mode** (`B`) — white field, black edges, diagram-style.

## Run it locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # static output in dist/
```

Controls: `WASD` drive · `SPACE` shooter · `E` indexer/intake · `Q` climb · `J` jam the shooter · `B` blueprint · `R` reset.

## How it loads robot code

`public/repo/manifest.json` lists a bundle of files in another repo. The app fetches them from
`raw.githubusercontent.com` at runtime, so **this repository contains none of your robot code** — it
contains the simulator. Point the manifest at your own repo to simulate your own robot.

The parse is deliberately shallow: it reads declarations, not semantics. It will not compile your Java,
follow control flow or evaluate constants — anything it cannot see is listed as a note rather than guessed.

## Licensing

Runtime dependencies are MIT, Apache-2.0, BSD or ISC (three.js and Vite). No FIRST field CAD is
redistributed: field geometry is generated from published dimensions, and AprilTag markers are drawn
procedurally. Vendor motor figures are cited in the motor catalogue.
