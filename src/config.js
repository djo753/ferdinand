// =============================================================================
// Ferdinand — central tunables.
// Everything that designers might want to tweak lives here. A few of these are
// also exposed live in the in-game Settings panel (see game.js / index.html).
// =============================================================================

export const CONFIG = {
  // ---- World -------------------------------------------------------------
  worldSize: 55,            // half-extent of the square play area (-55..55)
  groundRepeat: 11,         // grass texture tiling across the ground

  // ---- Movement / momentum ----------------------------------------------
  accelMode: 'linear',      // 'linear' | 'exponential'  (live toggle)
  minSpeed: 5.5,            // units/sec when momentum is 0 (still moving)
  maxSpeed: 30,             // units/sec at full momentum
  momentumMax: 100,
  momentumGainLinear: 16,   // momentum/sec while running straight (linear mode)
  momentumGainExp: 0.9,     // shaping for exponential mode (faster as it fills)
  idleDecayPerSec: 70,      // momentum bleed once arrived with no new tap
  arriveRadius: 0.65,       // distance at which we count as "arrived"
  bullTurnLerp: 11,         // how fast heading snaps toward a straight target

  // ---- Perfect-turn timing ----------------------------------------------
  perfectWindowBase: 0.20,  // seconds the yellow window stays open (low momentum)
  perfectWindowBonus: 0.14, // extra window seconds added at full momentum
  perfectMomentumReward: 20,
  earlyTurnLoss: 0.5,       // fraction of momentum lost on an early direction change
  timingRingStart: 3.2,     // start radius multiple of destination ring

  // ---- Curve / drift (tap & hold) ---------------------------------------
  curveTurnLerp: 4.5,       // slower turn => visible drift while curving
  curveMomentumDrain: 10,   // momentum/sec lost while curving

  // ---- Boost -------------------------------------------------------------
  boostBars: 3,
  boostFillPerMatch: 0.7,   // boost bars gained per 3-flower colour match
  boostFillPerPerfect: 0.16,
  boostFillPerNearMiss: 0.22,
  boostSpeedPerBar: 14,     // extra top speed per consumed bar
  boostDurationPerBar: 0.55,// boost lasts this long per consumed bar
  nearMissRadius: 2.6,      // distance for a "near miss" credit

  // ---- Flowers -----------------------------------------------------------
  flowerColors: ['Blue', 'Pink', 'Purple', 'Red', 'White', 'Yellow'],
  flowerGrowTime: 0.45,     // seconds to scale up after spawning
  flowerLifetime: 11,       // total seconds alive before fully withered
  flowerWitherTime: 3.5,    // last seconds during which it visibly withers
  flowerSpawnInterval: 1.3, // seconds between spawns
  flowerMaxActive: 16,
  flowerCollectRadius: 1.35,
  matchCount: 3,            // same-colour flowers needed to consume a set
  inventorySlotsStart: 5,
  inventorySlotsMax: 8,

  // ---- Obstacles ---------------------------------------------------------
  rockBoostCost: 3,         // boost bars required to smash a rock
  fenceBoostCost: 1,        // boost bars required to smash a fence
  obstacleHitRadius: 1.25,

  // ---- Terrain -----------------------------------------------------------
  iceTurnMultiplier: 0.4,   // ice lowers turn responsiveness (more drift)
  mudSlowPerSec: 26,        // momentum drained per second while in mud (unboosted)

  // ---- Camera ------------------------------------------------------------
  camHeight: 23,
  camBack: 17,              // camera distance behind bull (+Z)
  camDeadzone: 2.2,
  camLerp: 3.5,
  camShakeFall: 0.9,        // shake magnitude on a fall

  // ---- Bull --------------------------------------------------------------
  bullScale: 2.0,
};
