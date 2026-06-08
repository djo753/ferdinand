// =============================================================================
// Ferdinand — main game class. Holds the Three.js scene, all gameplay state,
// the pointer state-machine, the systems that update each frame, and the
// HTML-overlay UI sync. See config.js for tunables.
// =============================================================================

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { Audio } from './audio.js';
import {
  loadAssets, Assets, buildGround,
  Flower, Obstacle, TerrainPatch, DustSystem,
} from './world.js';

// ---- small math helpers -----------------------------------------------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const expApproach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const TWO_PI = Math.PI * 2;

// ---- input tuning -----------------------------------------------------------
const HOLD_MOVE_PX = 16;   // drag beyond this => curving
const HOLD_TIME = 0.18;    // pressing longer than this (even still) => curving
const TAP_TIME = 0.45;     // press shorter than this (no drag) => a tap
const DTAP_WINDOW = 0.33;  // two taps within this => double tap (boost)
const DTAP_PX = 55;

export class Game {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.dom = {};
    this.timeNow = 0;
    this.last = 0;
    this.running = false;

    // gameplay state
    this.bull = { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), speed: 0, momentum: 0, bob: 0, roll: 0 };
    this.mode = 'idle';                 // idle | straight | curve | boost
    this.dest = null;                   // {x,z}
    this.travelFrom = new THREE.Vector3();
    this.travelDist = 1;
    this.perfectOpenUntil = -1;
    this.combo = 0;
    this.lastTapTime = -10; this.lastTapX = 0; this.lastTapY = 0;
    this.press = null;

    this.boost = 0;                     // 0..CONFIG.boostBars (float)
    this.boosting = false; this.boostStrength = 0; this.boostTimer = 0;
    this.pendingFlowerCredit = 0;
    this.momentumWasFull = false;
    this.momentumWasZero = true;

    this.slots = CONFIG.inventorySlotsStart;
    this.inventory = [];                // array of colour strings
    this.invDirty = true;

    this.flowers = []; this.obstacles = []; this.terrain = [];
    this.target = null;
    this.flowerTimer = 0;

    this.crashCooldown = 0;
    this.fallTimer = 0;

    this.leewayMult = 1;

    // camera helpers
    this.camFocus = new THREE.Vector3();
    this.camOffset = new THREE.Vector3(0, CONFIG.camHeight, CONFIG.camBack);
    this.shake = 0;
    this.facingOffset = 0;              // model's head is +Z; align it with heading

    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._tmp = new THREE.Vector3();
  }

  // ---------------------------------------------------------------------------
  async start() {
    this.cacheDom();
    await loadAssets();
    this.setupThree();
    this.buildWorld();
    this.bindInput();
    this.bindUI();
    this.renderInventory();
    this.dom.loading.classList.add('hidden');
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      loading: $('loading'),
      momentumFill: $('momentum-fill'),
      boostBars: [...document.querySelectorAll('.boost-bar')],
      boostFx: $('boost-fx'),
      comboWrap: $('combo-wrap'),
      combo: $('combo'),
      inventory: $('inventory'),
      message: $('message'),
      settingsPanel: $('settings-panel'),
      settingsToggle: $('settings-toggle'),
      accelBtn: $('accel-toggle'),
      leeway: $('leeway-slider'),
      leewayVal: $('leeway-val'),
      muteBtn: $('mute-toggle'),
      debug: $('debug'),
    };
  }

  // ---------------------------------------------------------------------------
  setupThree() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9fd6ef);
    this.scene.fog = new THREE.Fog(0x9fd6ef, CONFIG.worldSize * 0.9, CONFIG.worldSize * 2.0);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
    this.camera.position.copy(this.camOffset);

    // lights
    const hemi = new THREE.HemisphereLight(0xfff4e0, 0x4a6a3a, 1.05);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1d0, 1.45);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -16; sc.right = 16; sc.top = 16; sc.bottom = -16; sc.near = 1; sc.far = 80;
    sun.shadow.bias = -0.0006;
    this.sun = sun;
    this.scene.add(sun);
    this.scene.add(sun.target);

    // ground + entities
    buildGround(this.scene);
    this.dust = new DustSystem(this.scene);

    // bull
    this.bullRoot = new THREE.Group();
    this.bullRoot.add(Assets.bull);
    this.scene.add(this.bullRoot);

    // timing rings (destination marker + shrinking ring) on the ground
    this.makeRings();

    this.onResize();
    window.addEventListener('resize', () => this.onResize());
  }

  makeRings() {
    const ringGeo = new THREE.RingGeometry(0.78, 0.98, 40);
    const mk = (color, op) => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false,
      }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.06;
      m.visible = false;
      m.renderOrder = 3;
      this.scene.add(m);
      return m;
    };
    this.destRing = mk(0xffffff, 0.9);
    this.shrinkRing = mk(0xffffff, 0.7);
  }

  onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------------------
  buildWorld() {
    const margin = CONFIG.worldSize - 4;
    const randPos = (minFromCenter = 6) => {
      let x, z;
      do {
        x = (Math.random() * 2 - 1) * margin;
        z = (Math.random() * 2 - 1) * margin;
      } while (Math.hypot(x, z) < minFromCenter);
      return { x, z };
    };
    const farFromObstacles = (x, z, d = 4) =>
      this.obstacles.every((o) => Math.hypot(o.x - x, o.z - z) > d);

    // terrain patches
    for (let i = 0; i < 5; i++) {
      const p = randPos(10); const size = 8 + Math.random() * 7;
      this.terrain.push(new TerrainPatch(this.scene, 'ice', p.x, p.z, size));
    }
    for (let i = 0; i < 5; i++) {
      const p = randPos(10); const size = 8 + Math.random() * 7;
      this.terrain.push(new TerrainPatch(this.scene, 'mud', p.x, p.z, size));
    }

    // obstacles
    for (let i = 0; i < 8; i++) {
      const p = randPos(9);
      this.obstacles.push(new Obstacle(this.scene, 'rock', p.x, p.z));
    }
    for (let i = 0; i < 8; i++) {
      const p = randPos(9);
      this.obstacles.push(new Obstacle(this.scene, 'fence', p.x, p.z));
    }

    // initial flowers
    for (let i = 0; i < 9; i++) {
      const p = randPos(5);
      if (farFromObstacles(p.x, p.z))
        this.spawnFlowerAt(p.x, p.z);
    }
  }

  randomColor() {
    const c = CONFIG.flowerColors;
    return c[(Math.random() * c.length) | 0];
  }

  spawnFlowerAt(x, z, color = null) {
    const f = new Flower(this.scene, color || this.randomColor(), x, z);
    this.flowers.push(f);
    return f;
  }

  spawnFlowerRandom() {
    const margin = CONFIG.worldSize - 4;
    for (let tries = 0; tries < 8; tries++) {
      const x = (Math.random() * 2 - 1) * margin;
      const z = (Math.random() * 2 - 1) * margin;
      if (this.obstacles.every((o) => Math.hypot(o.x - x, o.z - z) > 3.5)) {
        this.spawnFlowerAt(x, z);
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Input — pointer state machine
  // ---------------------------------------------------------------------------
  bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', () => { this.press = null; });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  screenToGround(clientX, clientY) {
    const ndc = new THREE.Vector2(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const pt = this._tmp;
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, pt)) return null;
    const m = CONFIG.worldSize - 1;
    return { x: clamp(pt.x, -m, m), z: clamp(pt.z, -m, m) };
  }

  onDown(e) {
    Audio.resume();
    if (this.fallTimer > 0) return;
    const g = this.screenToGround(e.clientX, e.clientY);
    if (!g) return;
    this.press = {
      t0: this.timeNow, x0: e.clientX, y0: e.clientY,
      g0: g, moved: false, curving: false,
    };
  }

  onMove(e) {
    if (!this.press || this.press.curving) {
      if (this.press && this.press.curving) {
        const g = this.screenToGround(e.clientX, e.clientY);
        if (g) this.commandCurve(g);
      }
      return;
    }
    const dx = e.clientX - this.press.x0, dy = e.clientY - this.press.y0;
    if (Math.hypot(dx, dy) > HOLD_MOVE_PX) {
      this.press.curving = true;
      const g = this.screenToGround(e.clientX, e.clientY);
      if (g) this.commandCurve(g);
    }
  }

  onUp(e) {
    if (!this.press) return;
    const p = this.press; this.press = null;
    const dur = this.timeNow - p.t0;

    if (p.curving) {
      // Release a curve: lock destination at release point, resume straight run.
      const g = this.screenToGround(e.clientX, e.clientY) || p.g0;
      this.mode = 'straight';
      this.beginStraight(g, /*isTurn=*/false);
      return;
    }

    if (dur <= TAP_TIME) {
      // A clean tap. Double-tap (near + quick) => boost.
      const dt = this.timeNow - this.lastTapTime;
      const near = Math.hypot(e.clientX - this.lastTapX, e.clientY - this.lastTapY) < DTAP_PX;
      if (dt < DTAP_WINDOW && near && this.filledBars() >= 1) {
        this.startBoost(p.g0);
        this.lastTapTime = -10;       // consume, avoid triple-trigger
      } else {
        this.commandStraight(p.g0);
        this.lastTapTime = this.timeNow;
        this.lastTapX = e.clientX; this.lastTapY = e.clientY;
      }
    }
  }

  filledBars() { return Math.floor(this.boost + 1e-6); }

  // ---- movement commands ----------------------------------------------------
  commandStraight(g) {
    if (this.fallTimer > 0) return;
    const moving = this.dest && this.distToDest() > CONFIG.arriveRadius && this.mode !== 'idle';
    const onIce = this.currentTerrain() === 'ice';

    if (this.timeNow <= this.perfectOpenUntil) {
      // Tapped inside the yellow window → Perfect turn!
      this.onPerfect();
    } else if (moving) {
      // Tapped before arriving → early direction change.
      if (onIce) { this.fall(); return; }
      this.bull.momentum *= (1 - CONFIG.earlyTurnLoss);
      // dust cloud in the *old* heading direction
      this.dust.emit(this.bull.pos.x, this.bull.pos.z, {
        count: 6, scale: 2.2, life: 0.7, spread: 0.5, grow: 2.0,
        dirx: this.bull.dir.x, dirz: this.bull.dir.z, speed: 2.2, color: 0xe9dcc0,
      });
    }
    this.combo++;
    this.beginStraight(g, true);
  }

  beginStraight(g, isTurn) {
    this.mode = 'straight';
    this.dest = { x: g.x, z: g.z };
    this.travelFrom.copy(this.bull.pos);
    this.travelDist = Math.max(0.001, Math.hypot(g.x - this.bull.pos.x, g.z - this.bull.pos.z));
    this.perfectOpenUntil = -1;
    this.showRings(true);
  }

  commandCurve(g) {
    if (this.fallTimer > 0) return;
    if (this.mode !== 'curve') {
      this.mode = 'curve';
      this.combo++;       // entering a curve counts as a manoeuvre
    }
    this.dest = { x: g.x, z: g.z };
    this.perfectOpenUntil = -1;
    this.showRings(false);            // dest marker only, no timing
  }

  startBoost(g) {
    const n = this.filledBars();
    if (n < 1) return;
    this.boost = 0;
    this.boosting = true;
    this.boostStrength = n;
    this.boostTimer = n * CONFIG.boostDurationPerBar;
    this.mode = 'boost';
    this.dest = { x: g.x, z: g.z };
    this.travelFrom.copy(this.bull.pos);
    this.travelDist = Math.max(0.001, Math.hypot(g.x - this.bull.pos.x, g.z - this.bull.pos.z));
    this.combo++;
    this.perfectOpenUntil = -1;
    this.showRings(false);
    Audio.boost();
    this.dust.emit(this.bull.pos.x, this.bull.pos.z, {
      count: 10 + n * 4, scale: 2.6, life: 0.6, spread: 0.6, grow: 2.2,
      color: 0xfff0b0, rise: 1.6,
    });
    this.showMessage(n >= 3 ? 'MEGA BOOST!' : 'BOOST!', '#ffd54a', 0.7);
  }

  onPerfect() {
    this.bull.momentum = clamp(this.bull.momentum + CONFIG.perfectMomentumReward, 0, CONFIG.momentumMax);
    this.addBoost(CONFIG.boostFillPerPerfect);
    Audio.perfect();
    this.dust.emit(this.bull.pos.x, this.bull.pos.z, {
      count: 8, scale: 2.0, life: 0.6, spread: 0.5, grow: 2.2, color: 0xfff6c8, rise: 1.8,
    });
    this.showMessage('PERFECT!', '#ffe14d', 0.6);
  }

  // ---------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------
  loop(t) {
    if (!this.running) return;
    let dt = (t - this.last) / 1000;
    this.last = t;
    dt = Math.min(dt, 0.05);
    this.timeNow += dt;

    this.updateMovement(dt);
    this.updateInteractions(dt);
    this.updateFlowers(dt);
    this.updateRings();
    this.dust.update(dt);
    this.updateCamera(dt);
    this.updateBullVisual(dt);
    this.syncUI();

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame((tt) => this.loop(tt));
  }

  distToDest() {
    if (!this.dest) return Infinity;
    return Math.hypot(this.dest.x - this.bull.pos.x, this.dest.z - this.bull.pos.z);
  }

  currentTerrain() {
    for (const tp of this.terrain) if (tp.contains(this.bull.pos.x, this.bull.pos.z)) return tp.type;
    return 'grass';
  }

  updateMovement(dt) {
    const b = this.bull;

    // Stationary press held long enough becomes a curve.
    if (this.press && !this.press.curving && !this.press.moved &&
        (this.timeNow - this.press.t0) > HOLD_TIME) {
      this.press.curving = true;
      this.commandCurve(this.press.g0);
    }

    if (this.fallTimer > 0) {
      this.fallTimer -= dt;
      b.speed = expApproach(b.speed, 0, 10, dt);
      b.pos.x += b.dir.x * b.speed * dt;
      b.pos.z += b.dir.z * b.speed * dt;
      return;
    }

    const terrain = this.currentTerrain();
    const onIce = terrain === 'ice';
    const inMud = terrain === 'mud';

    if (this.mode === 'idle') {
      b.momentum = Math.max(0, b.momentum - CONFIG.idleDecayPerSec * dt);
      b.speed = expApproach(b.speed, 0, 6, dt);
      if (b.speed < 0.04) b.speed = 0;
    } else {
      // steer toward destination
      const dx = this.dest.x - b.pos.x, dz = this.dest.z - b.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.0001) {
        const tx = dx / dist, tz = dz / dist;
        let turn = (this.mode === 'curve' ? CONFIG.curveTurnLerp : CONFIG.bullTurnLerp);
        if (onIce) turn *= CONFIG.iceTurnMultiplier;
        if (this.boosting) turn *= 1.4;
        const k = 1 - Math.exp(-turn * dt);
        b.dir.x += (tx - b.dir.x) * k;
        b.dir.z += (tz - b.dir.z) * k;
        const dl = Math.hypot(b.dir.x, b.dir.z) || 1;
        b.dir.x /= dl; b.dir.z /= dl;
      }

      // momentum bookkeeping
      if (this.boosting) {
        // no normal gain; boost holds high speed
      } else if (this.mode === 'straight') {
        if (CONFIG.accelMode === 'exponential') {
          b.momentum += CONFIG.momentumGainLinear * (0.35 + (b.momentum / CONFIG.momentumMax)) *
            (1 + CONFIG.momentumGainExp) * dt;
        } else {
          b.momentum += CONFIG.momentumGainLinear * dt;
        }
      } else if (this.mode === 'curve') {
        b.momentum -= CONFIG.curveMomentumDrain * dt;
      }
      if (inMud && !this.boosting) b.momentum -= CONFIG.mudSlowPerSec * dt;
      b.momentum = clamp(b.momentum, 0, CONFIG.momentumMax);

      // speed from momentum (+ boost)
      let target = CONFIG.minSpeed + (CONFIG.maxSpeed - CONFIG.minSpeed) * (b.momentum / CONFIG.momentumMax);
      if (this.boosting) target += CONFIG.boostSpeedPerBar * this.boostStrength;
      b.speed = expApproach(b.speed, target, this.boosting ? 9 : 5, dt);

      // integrate position
      b.pos.x += b.dir.x * b.speed * dt;
      b.pos.z += b.dir.z * b.speed * dt;

      // dust trail while curving / drifting / boosting
      if (this.mode === 'curve' || this.boosting) {
        this._trailAcc = (this._trailAcc || 0) + dt;
        if (this._trailAcc > 0.045) {
          this._trailAcc = 0;
          this.dust.emit(b.pos.x - b.dir.x * 0.8, b.pos.z - b.dir.z * 0.8, {
            count: 1, scale: this.boosting ? 2.2 : 1.4, life: 0.5, spread: 0.25, grow: 1.6,
            useTrail: true, color: this.boosting ? 0xffe9a8 : 0xe8dec6,
          });
        }
      }

      // arrival (straight / boost only)
      if (dist <= CONFIG.arriveRadius && this.mode !== 'curve') {
        this.onArrive();
      }
    }

    // boost timer
    if (this.boosting) {
      this.boostTimer -= dt;
      if (this.boostTimer <= 0) this.endBoost();
    }

    // clamp to world
    const m = CONFIG.worldSize - 1;
    b.pos.x = clamp(b.pos.x, -m, m);
    b.pos.z = clamp(b.pos.z, -m, m);

    // momentum threshold events
    this.checkMomentumEvents();
  }

  onArrive() {
    if (this.boosting) { this.endBoost(); }
    this.mode = 'idle';
    // open perfect window, scaled by momentum and the leeway setting
    const win = (CONFIG.perfectWindowBase + CONFIG.perfectWindowBonus * (this.bull.momentum / CONFIG.momentumMax)) * this.leewayMult;
    this.perfectOpenUntil = this.timeNow + win;
  }

  endBoost() {
    if (!this.boosting) return;
    this.boosting = false;
    this.boostStrength = 0;
    // credit flowers swallowed during the boost
    if (this.pendingFlowerCredit > 0) {
      this.addBoost(this.pendingFlowerCredit);
      this.pendingFlowerCredit = 0;
    }
  }

  checkMomentumEvents() {
    const full = this.bull.momentum >= CONFIG.momentumMax - 0.01;
    if (full && !this.momentumWasFull) {
      this.momentumWasFull = true;
      this.tryRevealTarget();
    }
    if (this.bull.momentum < CONFIG.momentumMax * 0.8) this.momentumWasFull = false;

    const zero = this.bull.momentum <= 0.01;
    if (zero && !this.momentumWasZero) {
      this.onMomentumZero();
    }
    this.momentumWasZero = zero;
  }

  onMomentumZero() {
    // stopping empties the boost meter and resets the turn combo
    if (this.boost > 0) { this.boost = 0; }
    this.combo = 0;
  }

  // ---------------------------------------------------------------------------
  // Interactions: flowers, obstacles, near-misses, target
  // ---------------------------------------------------------------------------
  updateInteractions(dt) {
    const b = this.bull;
    if (this.crashCooldown > 0) this.crashCooldown -= dt;

    // Flowers
    for (const f of this.flowers) {
      if (f.dead || f.collected) continue;
      if (Math.hypot(f.x - b.pos.x, f.z - b.pos.z) < CONFIG.flowerCollectRadius) {
        this.collectFlower(f);
      }
    }

    // Obstacles
    for (const o of this.obstacles) {
      if (!o.alive) continue;
      const d = Math.hypot(o.x - b.pos.x, o.z - b.pos.z);
      if (d < o.radius + 0.5 && this.crashCooldown <= 0) {
        if (this.boosting && this.boostStrength >= o.boostCost) {
          this.smashObstacle(o);
        } else if (b.speed > 1) {
          this.crash(o);
        }
      } else if (!o.nearMissed && d < CONFIG.nearMissRadius && b.speed > CONFIG.minSpeed + 4 && !this.boosting) {
        o.nearMissed = true;
        this.addBoost(CONFIG.boostFillPerNearMiss);
        this.dust.emit(b.pos.x, b.pos.z, { count: 2, scale: 1.4, life: 0.4, color: 0xcfe9ff });
      }
      if (o.nearMissed && d > CONFIG.nearMissRadius * 1.6) o.nearMissed = false;
    }

    // Target (inventory-slot unlock)
    if (this.target) {
      this.target.spin += dt;
      this.target.mesh.rotation.z = this.target.spin * 1.5;
      this.target.mesh.scale.setScalar(1 + 0.12 * Math.sin(this.target.spin * 4));
      if (Math.hypot(this.target.x - b.pos.x, this.target.z - b.pos.z) < CONFIG.flowerCollectRadius + 0.4) {
        this.collectTarget();
      }
    }
  }

  collectFlower(f) {
    f.collected = true;
    f.remove();
    if (this.boosting) {
      // boosted: instantly consumed, credited after the boost finishes
      this.pendingFlowerCredit += CONFIG.boostFillPerMatch / CONFIG.matchCount;
      Audio.collect();
      return;
    }
    this.addToInventory(f.color);
  }

  addToInventory(color) {
    // Would this complete a colour set?
    const sameCount = this.inventory.filter((c) => c === color).length;
    const completes = sameCount + 1 >= CONFIG.matchCount;

    if (!completes && this.inventory.length >= this.slots) {
      this.fumbleInventory();
      return;
    }

    this.inventory.push(color);
    Audio.collect();
    if (completes) {
      // remove a set of this colour
      let removed = 0;
      this.inventory = this.inventory.filter((c) => {
        if (c === color && removed < CONFIG.matchCount) { removed++; return false; }
        return true;
      });
      this.addBoost(CONFIG.boostFillPerMatch);
      Audio.match();
      this.showMessage(`${color} x${CONFIG.matchCount}!`, '#b6ff9e', 0.6);
      this.flashInventory('match');
    }
    this.invDirty = true;
  }

  fumbleInventory() {
    // full of mismatched colours: drop everything, scatter on the map, lose boost
    const dropped = this.inventory.slice();
    this.inventory = [];
    this.boost = 0;
    this.invDirty = true;
    Audio.crash();
    this.showMessage('INVENTORY FULL!', '#ff8a6a', 0.9);
    this.flashInventory('fail');
    for (const color of dropped) {
      const margin = CONFIG.worldSize - 4;
      this.spawnFlowerAt((Math.random() * 2 - 1) * margin, (Math.random() * 2 - 1) * margin, color);
    }
  }

  smashObstacle(o) {
    o.destroy();
    this.dust.emit(o.x, o.z, {
      count: 14, scale: 2.6, life: 0.7, spread: 1.0, grow: 2.4,
      color: o.type === 'rock' ? 0xb9a48a : 0xc7b48f, rise: 1.4,
    });
    Audio.crash();
    this.addBoost(0.1);
  }

  crash(o) {
    this.bull.momentum = 0;
    this.bull.speed = 0;
    this.boost = 0;
    this.mode = 'idle';
    this.combo = 0;
    this.crashCooldown = 0.7;
    // push the bull back out of the obstacle
    const dx = this.bull.pos.x - o.x, dz = this.bull.pos.z - o.z;
    const d = Math.hypot(dx, dz) || 1;
    this.bull.pos.x = o.x + (dx / d) * (o.radius + 0.8);
    this.bull.pos.z = o.z + (dz / d) * (o.radius + 0.8);
    this.shake = 0.5;
    Audio.crash();
    this.dust.emit(this.bull.pos.x, this.bull.pos.z, {
      count: 8, scale: 2.2, life: 0.6, spread: 0.6, grow: 2.0, color: 0xddd0b8,
    });
    this.showMessage('CRASH!', '#ff7a5a', 0.7);
  }

  fall() {
    this.bull.momentum = 0;
    this.boost = 0;
    this.bull.speed = 0;
    this.mode = 'idle';
    this.combo = 0;
    this.fallTimer = 1.0;
    this.shake = CONFIG.camShakeFall;
    Audio.fall();
    this.showMessage('SLIPPED!', '#9fd0ff', 0.9);
    this.dust.emit(this.bull.pos.x, this.bull.pos.z, {
      count: 10, scale: 2.4, life: 0.8, spread: 0.9, grow: 2.2, color: 0xdff1ff,
    });
  }

  tryRevealTarget() {
    if (this.target || this.slots >= CONFIG.inventorySlotsMax) return;
    const margin = CONFIG.worldSize - 6;
    let x, z;
    do { x = (Math.random() * 2 - 1) * margin; z = (Math.random() * 2 - 1) * margin; }
    while (Math.hypot(x - this.bull.pos.x, z - this.bull.pos.z) < 10);
    const geo = new THREE.RingGeometry(0.7, 1.25, 32);
    const mat = new THREE.MeshBasicMaterial({ color: 0x6cff8f, transparent: true, opacity: 0.95, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, 0.07, z);
    this.scene.add(mesh);
    // a little beacon
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 6, 8),
      new THREE.MeshBasicMaterial({ color: 0x6cff8f, transparent: true, opacity: 0.35 }));
    beam.position.set(x, 3, z); mesh.add(beam); beam.position.y = 3;
    this.target = { x, z, mesh, spin: 0 };
    this.showMessage('NEW TARGET!', '#6cff8f', 0.9);
  }

  collectTarget() {
    this.scene.remove(this.target.mesh);
    this.target = null;
    if (this.slots < CONFIG.inventorySlotsMax) {
      this.slots++;
      this.invDirty = true;
      Audio.unlock();
      this.showMessage('+1 FLOWER SLOT!', '#6cff8f', 1.0);
    }
  }

  addBoost(amount) {
    this.boost = clamp(this.boost + amount, 0, CONFIG.boostBars);
  }

  // ---------------------------------------------------------------------------
  updateFlowers(dt) {
    for (const f of this.flowers) f.update(dt);
    this.flowers = this.flowers.filter((f) => !f.dead);

    this.flowerTimer -= dt;
    if (this.flowerTimer <= 0 && this.flowers.length < CONFIG.flowerMaxActive) {
      this.flowerTimer = CONFIG.flowerSpawnInterval;
      this.spawnFlowerRandom();
    }
  }

  // ---- timing rings ---------------------------------------------------------
  showRings(timing) {
    if (!this.dest) return;
    this.destRing.visible = true;
    this.destRing.position.set(this.dest.x, 0.06, this.dest.z);
    this.destRing.scale.setScalar(1);
    this.destRing.material.color.setHex(0xffffff);
    this.shrinkRing.visible = timing;
    if (timing) {
      this.shrinkRing.position.set(this.dest.x, 0.06, this.dest.z);
      this.shrinkRing.material.color.setHex(0xffffff);
    }
  }

  updateRings() {
    if (!this.dest) { this.destRing.visible = false; this.shrinkRing.visible = false; return; }
    this.destRing.position.set(this.dest.x, 0.06, this.dest.z);

    // perfect window glow
    const perfectOpen = this.timeNow <= this.perfectOpenUntil && this.mode === 'idle';
    if (perfectOpen) {
      this.destRing.visible = true;
      this.destRing.material.color.setHex(0xffe14d);
      const pulse = 1 + 0.25 * Math.sin(this.timeNow * 30);
      this.destRing.scale.setScalar(pulse);
      this.shrinkRing.visible = false;
      return;
    }
    if (this.mode === 'idle' && this.timeNow > this.perfectOpenUntil) {
      // fade rings shortly after arrival
      this.destRing.material.color.setHex(0xffffff);
      this.destRing.scale.setScalar(1);
    }

    if (this.shrinkRing.visible && this.mode === 'straight') {
      const dist = this.distToDest();
      const progress = clamp(1 - dist / this.travelDist, 0, 1);
      const scale = CONFIG.timingRingStart - (CONFIG.timingRingStart - 1) * progress;
      this.shrinkRing.position.set(this.dest.x, 0.06, this.dest.z);
      this.shrinkRing.scale.setScalar(scale);
      // tint toward yellow as it lines up
      const near = clamp((progress - 0.7) / 0.3, 0, 1);
      this.shrinkRing.material.color.setRGB(1, 1, 1 - near * 0.7);
    } else if (this.mode !== 'straight') {
      this.shrinkRing.visible = false;
    }
  }

  // ---- camera ---------------------------------------------------------------
  updateCamera(dt) {
    const b = this.bull;
    const to = this._tmp.set(b.pos.x - this.camFocus.x, 0, b.pos.z - this.camFocus.z);
    const d = Math.hypot(to.x, to.z);
    if (d > CONFIG.camDeadzone) {
      const pull = (d - CONFIG.camDeadzone);
      this.camFocus.x += (to.x / d) * pull;
      this.camFocus.z += (to.z / d) * pull;
    }
    const desired = this._tmp.set(
      this.camFocus.x + this.camOffset.x,
      this.camOffset.y,
      this.camFocus.z + this.camOffset.z);
    const k = 1 - Math.exp(-CONFIG.camLerp * dt);
    this.camera.position.x += (desired.x - this.camera.position.x) * k;
    this.camera.position.y += (desired.y - this.camera.position.y) * k;
    this.camera.position.z += (desired.z - this.camera.position.z) * k;

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.5);
      const s = this.shake;
      this.camera.position.x += (Math.random() - 0.5) * s * 2;
      this.camera.position.y += (Math.random() - 0.5) * s * 2;
    }
    this.camera.lookAt(this.camFocus.x, 0.5, this.camFocus.z);

    // keep the sun/shadow box centred on the bull
    this.sun.position.set(b.pos.x + 12, 28, b.pos.z + 8);
    this.sun.target.position.set(b.pos.x, 0, b.pos.z);
    this.sun.target.updateMatrixWorld();
  }

  // ---- bull visual ----------------------------------------------------------
  updateBullVisual(dt) {
    const b = this.bull;
    this.bullRoot.position.set(b.pos.x, 0, b.pos.z);
    const targetYaw = Math.atan2(b.dir.x, b.dir.z) + this.facingOffset;
    // shortest-angle approach
    let cur = this.bullRoot.rotation.y;
    let diff = ((targetYaw - cur + Math.PI) % TWO_PI) - Math.PI;
    if (diff < -Math.PI) diff += TWO_PI;
    this.bullRoot.rotation.y = cur + diff * (1 - Math.exp(-12 * dt));

    // bob + lean
    const spd = b.speed / CONFIG.maxSpeed;
    b.bob += dt * (6 + b.speed * 1.2);
    const bob = Math.abs(Math.sin(b.bob)) * 0.18 * Math.min(1, spd * 2);
    this.bullRoot.position.y = bob + (this.fallTimer > 0 ? 0 : 0);

    // roll: lean into curve drift
    const targetRoll = (this.mode === 'curve' ? 0.25 : 0) * Math.sign(diff || 0) + (this.fallTimer > 0 ? 1.2 : 0);
    b.roll = expApproach(b.roll, this.fallTimer > 0 ? 1.3 : (this.mode === 'curve' ? -0.18 : 0), 8, dt);
    this.bullRoot.rotation.z = b.roll;
    // slight forward pitch when boosting/fast
    this.bullRoot.rotation.x = (this.boosting ? -0.12 : -0.04 * spd);
  }

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------
  bindUI() {
    this.dom.settingsToggle.addEventListener('click', () => {
      this.dom.settingsPanel.classList.toggle('open');
    });
    this.dom.accelBtn.addEventListener('click', () => {
      CONFIG.accelMode = CONFIG.accelMode === 'linear' ? 'exponential' : 'linear';
      this.dom.accelBtn.textContent = CONFIG.accelMode;
    });
    this.dom.accelBtn.textContent = CONFIG.accelMode;
    this.dom.leeway.addEventListener('input', (e) => {
      this.leewayMult = parseFloat(e.target.value);
      this.dom.leewayVal.textContent = `${this.leewayMult.toFixed(1)}x`;
    });
    this.dom.muteBtn.addEventListener('click', () => {
      const m = !Audio.muted;
      Audio.setMuted(m);
      this.dom.muteBtn.textContent = m ? '🔇' : '🔊';
    });
  }

  showMessage(text, color, dur = 0.8) {
    const el = this.dom.message;
    el.textContent = text;
    el.style.color = color;
    el.classList.remove('show');
    void el.offsetWidth;           // restart animation
    el.classList.add('show');
    clearTimeout(this._msgT);
    this._msgT = setTimeout(() => el.classList.remove('show'), dur * 1000);
  }

  flashInventory(kind) {
    this.dom.inventory.classList.remove('flash-match', 'flash-fail');
    void this.dom.inventory.offsetWidth;
    this.dom.inventory.classList.add(kind === 'fail' ? 'flash-fail' : 'flash-match');
  }

  renderInventory() {
    const inv = this.dom.inventory;
    inv.innerHTML = '';
    for (let i = 0; i < this.slots; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      const color = this.inventory[i];
      if (color) {
        const chip = document.createElement('div');
        chip.className = 'chip';
        chip.style.backgroundImage = `url(assets/Flower${color}.png)`;
        slot.appendChild(chip);
      }
      inv.appendChild(slot);
    }
    this.invDirty = false;
  }

  syncUI() {
    // momentum
    this.dom.momentumFill.style.width = `${(this.bull.momentum / CONFIG.momentumMax) * 100}%`;

    // boost bars
    const filled = this.filledBars();
    this.dom.boostBars.forEach((bar, i) => {
      const frac = clamp(this.boost - i, 0, 1);
      bar.querySelector('.boost-bar-fill').style.width = `${frac * 100}%`;
      bar.classList.toggle('charged', frac >= 1);
    });
    this.dom.boostFx.className = `boost-fx fx-${Math.min(filled, 3)}`;

    // combo
    if (this.combo > 1) {
      this.dom.comboWrap.classList.add('show');
      this.dom.combo.textContent = `${this.combo}`;
    } else {
      this.dom.comboWrap.classList.remove('show');
    }

    // inventory
    if (this.invDirty) this.renderInventory();

    // debug line
    if (this.dom.debug) {
      this.dom.debug.textContent =
        `spd ${this.bull.speed.toFixed(1)} | mom ${this.bull.momentum.toFixed(0)} | ` +
        `${this.currentTerrain()} | boost ${this.boost.toFixed(2)} | combo ${this.combo}`;
    }
  }
}
