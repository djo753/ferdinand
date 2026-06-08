// =============================================================================
// World: asset loading, ground, and all the scene entities
// (Flowers, Obstacles, TerrainPatches) plus the Dust particle system.
// =============================================================================

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/jsm/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';

const BASE = 'assets/';

// -----------------------------------------------------------------------------
// Asset loading
// -----------------------------------------------------------------------------
export const Assets = {
  tex: {},        // name -> THREE.Texture
  bull: null,     // prepared bull Group (feet at y=0, centred, scaled)
};

function loadTexture(loader, name, { color = true, repeat = 0 } = {}) {
  return new Promise((resolve, reject) => {
    loader.load(`${BASE}${name}.png`, (t) => {
      if (color) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      if (repeat) {
        // Mirrored wrap hides seams on the non-tileable portrait grass texture.
        t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
        t.repeat.set(repeat, repeat);
      }
      Assets.tex[name] = t;
      resolve(t);
    }, undefined, reject);
  });
}

export async function loadAssets() {
  const texLoader = new THREE.TextureLoader();
  const texNames = [
    'GrassField1', 'GrassField2', 'Fence', 'Rock1',
    'IcePatch1', 'IcePatch2', 'Mud1', 'Mud2',
    'DustCloud', 'DustTrail',
    ...CONFIG.flowerColors.map((c) => `Flower${c}`),
  ];

  const jobs = texNames.map((n) =>
    loadTexture(texLoader, n, { repeat: n.startsWith('GrassField') ? CONFIG.groundRepeat : 0 }));

  // Bull GLB
  const gltfLoader = new GLTFLoader();
  const bullJob = new Promise((resolve, reject) => {
    gltfLoader.load(`${BASE}BullRed.glb`, (gltf) => {
      const model = gltf.scene;
      model.traverse((o) => {
        if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; }
      });
      // Centre on XZ, drop so feet sit at y=0, scale to a target height.
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      model.position.set(-center.x, -box.min.y, -center.z);
      const pivot = new THREE.Group();
      pivot.add(model);
      const s = CONFIG.bullScale / size.y;
      pivot.scale.setScalar(s);
      Assets.bull = pivot;
      resolve(pivot);
    }, undefined, reject);
  });

  await Promise.all([...jobs, bullJob]);
  return Assets;
}

// -----------------------------------------------------------------------------
// Ground
// -----------------------------------------------------------------------------
export function buildGround(scene) {
  const S = CONFIG.worldSize * 2;
  const geo = new THREE.PlaneGeometry(S, S, 1, 1);
  const mat = new THREE.MeshStandardMaterial({
    map: Assets.tex.GrassField1,
    roughness: 1,
    metalness: 0,
  });
  const ground = new THREE.Mesh(geo, mat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Soft border so the player can read the play-area edge.
  const edgeGeo = new THREE.RingGeometry(CONFIG.worldSize - 0.4, CONFIG.worldSize, 64);
  const edgeMat = new THREE.MeshBasicMaterial({
    color: 0x5a3a1a, transparent: true, opacity: 0.35, side: THREE.DoubleSide,
  });
  const edge = new THREE.Mesh(edgeGeo, edgeMat);
  edge.rotation.x = -Math.PI / 2;
  edge.position.y = 0.02;
  scene.add(edge);
  return ground;
}

// -----------------------------------------------------------------------------
// Flowers
// -----------------------------------------------------------------------------
const FLOWER_SIZE = 1.7;

export class Flower {
  constructor(scene, color, x, z) {
    this.color = color;
    this.x = x; this.z = z;
    this.age = 0;
    this.collected = false;
    this.dead = false;

    const geo = new THREE.PlaneGeometry(FLOWER_SIZE, FLOWER_SIZE);
    const mat = new THREE.MeshBasicMaterial({
      map: Assets.tex[`Flower${color}`],
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mat = mat;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(x, 0.05, z);
    this.mesh.scale.setScalar(0.01);
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.scene = scene;
  }

  // Returns the visible scale fraction (also used as a "freshness" feel).
  update(dt) {
    if (this.collected || this.dead) return;
    this.age += dt;
    const { flowerGrowTime, flowerLifetime, flowerWitherTime } = CONFIG;

    let scale = 1, opacity = 1;
    if (this.age < flowerGrowTime) {
      // Pop in with a tiny overshoot.
      const t = this.age / flowerGrowTime;
      scale = 1.15 * Math.sin(t * Math.PI * 0.5);
    } else if (this.age > flowerLifetime - flowerWitherTime) {
      // Wither: shrink + fade + a gentle sink toward the ground.
      const t = (this.age - (flowerLifetime - flowerWitherTime)) / flowerWitherTime;
      scale = 1 - 0.6 * t;
      opacity = 1 - t;
    }
    // gentle idle bob in scale
    scale *= 1 + 0.04 * Math.sin(this.age * 3 + this.x);
    this.mesh.scale.setScalar(scale);
    this.mat.opacity = opacity;

    if (this.age >= flowerLifetime) this.remove(true);
  }

  remove(withered = false) {
    if (this.dead) return;
    this.dead = true;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

// -----------------------------------------------------------------------------
// Obstacles (billboard sprites that always face the camera)
// -----------------------------------------------------------------------------
export class Obstacle {
  constructor(scene, type, x, z) {
    this.type = type;                              // 'rock' | 'fence'
    this.x = x; this.z = z;
    this.alive = true;
    this.nearMissed = false;
    this.boostCost = type === 'rock' ? CONFIG.rockBoostCost : CONFIG.fenceBoostCost;

    const texName = type === 'rock' ? 'Rock1' : 'Fence';
    const h = type === 'rock' ? 3.2 : 2.6;
    const w = type === 'rock' ? 3.4 : 3.6;
    const mat = new THREE.SpriteMaterial({
      map: Assets.tex[texName], transparent: true, depthWrite: false,
    });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.scale.set(w, h, 1);
    this.sprite.position.set(x, h / 2, z);
    this.sprite.center.set(0.5, 0);                // anchor bottom on ground
    this.sprite.position.y = 0.0;
    scene.add(this.sprite);
    this.scene = scene;
    this.radius = CONFIG.obstacleHitRadius * (type === 'rock' ? 1.0 : 1.15);
  }

  destroy() {
    if (!this.alive) return;
    this.alive = false;
    this.scene.remove(this.sprite);
    this.sprite.material.dispose();
  }
}

// -----------------------------------------------------------------------------
// Terrain patches (flat ground decals defining ice / mud zones)
// -----------------------------------------------------------------------------
export class TerrainPatch {
  constructor(scene, type, x, z, size) {
    this.type = type;                              // 'ice' | 'mud'
    this.x = x; this.z = z;
    this.radius = size * 0.42;
    const texName = type === 'ice'
      ? (Math.random() < 0.5 ? 'IcePatch1' : 'IcePatch2')
      : (Math.random() < 0.5 ? 'Mud1' : 'Mud2');
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshBasicMaterial({
      map: Assets.tex[texName], transparent: true, depthWrite: false,
      opacity: type === 'ice' ? 0.92 : 1.0,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.rotation.z = Math.random() * Math.PI * 2;
    this.mesh.position.set(x, 0.025, z);
    this.mesh.renderOrder = 0;
    scene.add(this.mesh);
  }

  contains(x, z) {
    const dx = x - this.x, dz = z - this.z;
    return dx * dx + dz * dz < this.radius * this.radius;
  }
}

// -----------------------------------------------------------------------------
// Dust particle system (pooled sprites). Used for perfect turns, drifting,
// early-turn clouds, boost trails and obstacle smashes.
// -----------------------------------------------------------------------------
export class DustSystem {
  constructor(scene, poolSize = 80) {
    this.scene = scene;
    this.parts = [];
    const cloudMat = () => new THREE.SpriteMaterial({
      map: Assets.tex.DustCloud, transparent: true, depthWrite: false,
      opacity: 0, color: 0xffffff,
    });
    for (let i = 0; i < poolSize; i++) {
      const sp = new THREE.Sprite(cloudMat());
      sp.visible = false;
      scene.add(sp);
      this.parts.push({ sp, life: 0, maxLife: 1, vy: 0, vx: 0, vz: 0, grow: 1, baseScale: 1 });
    }
    this._i = 0;
  }

  _next() {
    // Round-robin; reuse the oldest if all are busy.
    for (let n = 0; n < this.parts.length; n++) {
      this._i = (this._i + 1) % this.parts.length;
      if (this.parts[this._i].life <= 0) return this.parts[this._i];
    }
    return this.parts[this._i];
  }

  emit(x, z, {
    count = 1, scale = 2, spread = 0.4, life = 0.6, color = 0xffffff,
    rise = 1.2, grow = 1.8, useTrail = false, dirx = 0, dirz = 0, speed = 0,
  } = {}) {
    for (let i = 0; i < count; i++) {
      const p = this._next();
      p.sp.material.map = useTrail ? Assets.tex.DustTrail : Assets.tex.DustCloud;
      p.sp.material.color.setHex(color);
      p.sp.visible = true;
      p.life = life; p.maxLife = life;
      p.baseScale = scale * (0.7 + Math.random() * 0.6);
      p.grow = grow;
      p.vy = rise * (0.6 + Math.random() * 0.6);
      p.vx = dirx * speed + (Math.random() - 0.5) * spread;
      p.vz = dirz * speed + (Math.random() - 0.5) * spread;
      p.sp.position.set(
        x + (Math.random() - 0.5) * spread,
        0.4 + Math.random() * 0.3,
        z + (Math.random() - 0.5) * spread);
      p.sp.scale.setScalar(p.baseScale);
      p.sp.material.opacity = 0.0;
    }
  }

  update(dt) {
    for (const p of this.parts) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const k = Math.max(0, p.life / p.maxLife);     // 1 -> 0
      // Fade in fast then out; expand over lifetime.
      p.sp.material.opacity = Math.min(1, (1 - k) * 4) * k * 0.9;
      const sc = p.baseScale * (1 + (1 - k) * p.grow);
      p.sp.scale.setScalar(sc);
      p.sp.position.x += p.vx * dt;
      p.sp.position.z += p.vz * dt;
      p.sp.position.y += p.vy * dt;
      p.vy *= (1 - dt * 1.5);
      if (p.life <= 0) p.sp.visible = false;
    }
  }
}
