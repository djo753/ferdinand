# Ferdinand 🐂🌸

A casual mobile game prototype: tap to send Ferdinand the bull charging across a
flower field, build **momentum** with well-timed taps, bank **boost**, and smash
through obstacles. Built with plain **HTML + JS + Three.js** (no build step).

## Run it

Because the game loads a `.glb` model and ES modules, it must be served over HTTP
(not opened as a `file://`):

```bash
cd "Game Prototype"
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static server works (`npx serve`, etc.). Best viewed in a **portrait** phone
viewport.

## Controls

| Gesture | Action |
| --- | --- |
| **Tap** | Set a destination — Ferdinand runs there in a straight line, gaining momentum. |
| **Tap during the yellow ring** | **Perfect turn** — bonus momentum, boost, and a dust puff. |
| **Tap before arriving** | Early direction change — turns, but bleeds momentum (and on ice he *slips*). |
| **Hold & drag** | **Curve** the path — more control, but drifts and spends momentum. |
| **Double-tap** | **Boost** toward the point, consuming the whole boost meter. |

## Rules at a glance

- **Momentum bar** (top) = current speed. Idle and it drains to 0; hit 0 and the boost
  meter empties.
- **Boost bars** (×3) fill from flower matches, near-misses, and perfect turns. Boosting
  smashes obstacles — **Rock** needs 3 bars, **Fence** needs 1.
- **Flowers** (6 colours) bloom then wither — collect them before they fade. Three of a
  colour in the bottom **inventory** are consumed for boost. Fill the inventory with
  mismatched colours and you fumble the lot (and lose boost).
- Fill the momentum bar completely to reveal a **Target** — hit it for an extra
  inventory slot.
- **Terrain:** grass (normal), **ice** (slippery, big drift, fall on a hard turn),
  **mud** (slows you unless boosting).

## Settings (⚙ top-right)

- **Acceleration** — toggle `linear` ⇄ `exponential` momentum growth.
- **Timing leeway** — widen/narrow the perfect-turn window.
- **Sound** — mute toggle. A small debug readout shows speed / momentum / terrain.

## Project layout

```
index.html        markup + HUD overlay + import map
style.css         mobile-first HUD styling
src/
  main.js         bootstrap
  config.js       ALL gameplay tunables (start here to tweak feel)
  audio.js        WebAudio SFX (synthesised, no audio files)
  world.js        asset loading, ground, Flower/Obstacle/TerrainPatch, dust
  game.js         scene setup, input state-machine, systems, UI, game loop
vendor/           three.js + GLTFLoader (vendored, offline-friendly)
assets/           textures + BullRed.glb (copied from ../Assets)
```

All feel/balance knobs live in [`src/config.js`](src/config.js).
# ferdinand
