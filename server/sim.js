// sim.js — Klunker.io gameplay simulation + netcode core (v2, fresh build)
// Pure, dependency-free, deterministic ES module. The IDENTICAL code drives
// browser-client prediction, the authoritative Node server, bots and tests.
// No Math.random / Date.now / performance.now anywhere in this file:
// randomness is a per-player mulberry32 PRNG (p.rngState); all times are
// caller-supplied sim seconds.
//
// Shared world contract (every Klunker system):
//   Map: { id, name, spawns:[{x,y,z,yaw}], waypoints:[{x,y,z,links:[i]}],
//          boxes:[{x,y,z,w,h,d,color,emissive?}] }
//   boxes: x,y,z is the MIN corner, w/h/d the size, Y up, meters.
//   Player pos = FEET (bottom-center of capsule). Radius .42,
//   height 1.8 / crouched 1.25, eye 1.62 / crouched 1.05.
//   Yaw: 0 faces -Z. forward = (-sin yaw, -cos yaw) in xz, right = (cos yaw, -sin yaw).
//   Pitch: positive = looking up. Movement input {mx, mz}: mx>0 strafe right, mz>0 forward.
//   tryShoot `now` and history times are SECONDS (monotonic, caller-owned).
//
// Movement model (Quake/CPM, 1/120 fixed substeps): see README.md for numbers.

export const PHYS = {
  radius: 0.42,
  height: 1.8,
  crouchHeight: 1.25,
  eyeHeight: 1.62,
  crouchEyeHeight: 1.05,
  gravity: 25.0,               // m/s^2, all classes
  jumpVel: 7.5,                // fallback; real value is per-class (CLASSES)
  crouchJumpMult: 1.12,        // crouch released on the jump substep: vy x1.12 (apex x1.25)
  terminalVel: -46,
  groundFriction: 6.0,         // 1/s, Quake-style exponential-ish stop
  substepHz: 120,              // fixed internal substep: anti-tunnel at bhop speeds
  jumpBufferSubsteps: 12,      // 0.10 s jump buffer
  slideDuration: 0.90,         // s max slide
  slideEndSpeed: 2.8,          // m/s: slide ends below this (or on timer / crouch release)
  slideSteerRate: 1.2,         // rad/s slide-direction steering toward wishdir
  slideMinSpeedMult: 0.82,     // slideMinSpeed = sprint * 0.82 (rounded in CLASSES)
  headshotMult: 2,
  headTop: 0.36,               // top 36cm of the CURRENT capsule height is head
  standHeadY: 1.44,            // 1.8 - 0.36: standing headshot threshold above feet
  hipFovDeg: 75,
};

export const CLASSES = {
  scout:    { name: 'Scout',    hp: 130, weapon: 'sniper',  runSpeed: 7.4, sprintSpeed: 8.8, crouchSpeed: 3.1, jumpVel: 7.9, airCapSpeed: 2.8, groundAccel: 14, airAccel: 10, hardCap: 13.5, slideBoost: 1.8, slideFriction: 0.8, slideMinSpeed: 7.2 },
  assault:  { name: 'Assault',  hp: 100, weapon: 'rifle',   runSpeed: 7.0, sprintSpeed: 8.3, crouchSpeed: 2.9, jumpVel: 7.5, airCapSpeed: 2.8, groundAccel: 14, airAccel: 10, hardCap: 12.8, slideBoost: 1.5, slideFriction: 0.9, slideMinSpeed: 6.8 },
  smg:      { name: 'Gunner',   hp: 90,  weapon: 'smg',     runSpeed: 7.8, sprintSpeed: 9.2, crouchSpeed: 3.3, jumpVel: 8.0, airCapSpeed: 3.0, groundAccel: 17, airAccel: 11, hardCap: 14.2, slideBoost: 2.0, slideFriction: 0.8, slideMinSpeed: 7.5 },
  breacher: { name: 'Breacher', hp: 140, weapon: 'shotgun', runSpeed: 6.6, sprintSpeed: 7.8, crouchSpeed: 2.8, jumpVel: 7.1, airCapSpeed: 2.6, groundAccel: 11, airAccel: 9,  hardCap: 12.0, slideBoost: 1.2, slideFriction: 1.1, slideMinSpeed: 6.4 },
  support:  { name: 'Support',  hp: 110, weapon: 'lmg',     runSpeed: 6.7, sprintSpeed: 7.9, crouchSpeed: 2.8, jumpVel: 7.3, airCapSpeed: 2.6, groundAccel: 12, airAccel: 9,  hardCap: 12.2, slideBoost: 1.3, slideFriction: 1.0, slideMinSpeed: 6.5 },
  duelist:  { name: 'Duelist',  hp: 95,  weapon: 'pistol',  runSpeed: 7.6, sprintSpeed: 9.0, crouchSpeed: 3.4, jumpVel: 8.1, airCapSpeed: 3.0, groundAccel: 16, airAccel: 11, hardCap: 14.0, slideBoost: 1.9, slideFriction: 0.85, slideMinSpeed: 7.4 },
  warden:   { name: 'Warden',   hp: 105, weapon: 'burstrifle', runSpeed: 7.1, sprintSpeed: 8.4, crouchSpeed: 3.0, jumpVel: 7.6, airCapSpeed: 2.9, groundAccel: 15, airAccel: 10, hardCap: 13.0, slideBoost: 1.6, slideFriction: 0.85, slideMinSpeed: 6.9 },
  lancer:   { name: 'Lancer',   hp: 85, weapon: 'railgun', runSpeed: 7.7, sprintSpeed: 9.1, crouchSpeed: 3.2, jumpVel: 8.0, airCapSpeed: 3.0, groundAccel: 16, airAccel: 11, hardCap: 14.0, slideBoost: 1.9, slideFriction: 0.85, slideMinSpeed: 7.4 },
};

// Spread/recoil in DEGREES; times in ms fields follow the *Ms naming, sim `now` is seconds.
export const WEAPONS = {
  sniper: {
    id: 'sniper', name: 'Longshot', damage: 90, pellets: 1, rpm: 45, mode: 'semi',
    magSize: 5, reserveAmmo: 30, reloadMs: 2800,
    falloffStart: 30, falloffEnd: 80, falloffMinMult: 0.85, maxRange: 150,
    spreadBaseDeg: 0.15, spreadMaxDeg: 0.60, bloomPerShotDeg: 0.45, spreadRecoveryDegPerSec: 1.5,
    recoilPerShotDeg: 3.5, recoilCapDeg: 3.5, recoilTauSec: 0.60,
    adsFovDeg: 22, adsSensFactor: 0.25, adsSpreadMult: 0.35, moveSpreadMult: 3.0,
    sightTimeMs: 180, swapMs: 400,
  },
  rifle: {
    id: 'rifle', name: 'ARC-7 Rifle', damage: 22, pellets: 1, rpm: 600, mode: 'auto',
    magSize: 30, reserveAmmo: 120, reloadMs: 2200,
    falloffStart: 12, falloffEnd: 35, falloffMinMult: 0.60, maxRange: 120,
    spreadBaseDeg: 0.55, spreadMaxDeg: 2.20, bloomPerShotDeg: 0.28, spreadRecoveryDegPerSec: 2.2,
    recoilPerShotDeg: 1.1, recoilCapDeg: 5.5, recoilTauSec: 0.18,
    adsFovDeg: 50, adsSensFactor: 0.61, adsSpreadMult: 0.60, moveSpreadMult: 1.8,
    sightTimeMs: 120, swapMs: 300,
  },
  smg: {
    id: 'smg', name: 'Hornet SMG', damage: 16, pellets: 1, rpm: 900, mode: 'auto',
    magSize: 40, reserveAmmo: 160, reloadMs: 2000,
    falloffStart: 6, falloffEnd: 20, falloffMinMult: 0.50, maxRange: 90,
    spreadBaseDeg: 0.85, spreadMaxDeg: 3.20, bloomPerShotDeg: 0.22, spreadRecoveryDegPerSec: 3.0,
    recoilPerShotDeg: 0.7, recoilCapDeg: 4.2, recoilTauSec: 0.14,
    adsFovDeg: 55, adsSensFactor: 0.68, adsSpreadMult: 0.75, moveSpreadMult: 1.5,
    sightTimeMs: 100, swapMs: 250,
  },
  shotgun: {
    id: 'shotgun', name: 'Rampart Shotgun', damage: 14, pellets: 8, rpm: 70, mode: 'semi',
    magSize: 6, reserveAmmo: 30, reloadMs: 2600,
    falloffStart: 4, falloffEnd: 14, falloffMinMult: 0.35, maxRange: 60,
    spreadBaseDeg: 2.6, spreadMaxDeg: 4.5, bloomPerShotDeg: 0, spreadRecoveryDegPerSec: 4.0,
    recoilPerShotDeg: 3.0, recoilCapDeg: 3.0, recoilTauSec: 0.50,
    adsFovDeg: 60, adsSensFactor: 0.75, adsSpreadMult: 0.85, moveSpreadMult: 1.4,
    sightTimeMs: 110, swapMs: 350,
  },
  lmg: {
    id: 'lmg', name: 'Bulwark LMG', damage: 20, pellets: 1, rpm: 550, mode: 'auto',
    magSize: 100, reserveAmmo: 300, reloadMs: 4200,
    falloffStart: 15, falloffEnd: 45, falloffMinMult: 0.55, maxRange: 130,
    spreadBaseDeg: 0.70, spreadMaxDeg: 2.80, bloomPerShotDeg: 0.24, spreadRecoveryDegPerSec: 2.0,
    recoilPerShotDeg: 0.9, recoilCapDeg: 4.5, recoilTauSec: 0.16,
    adsFovDeg: 50, adsSensFactor: 0.61, adsSpreadMult: 0.70, moveSpreadMult: 2.0,
    sightTimeMs: 140, swapMs: 450,
  },
  pistol: {
    id: 'pistol', name: 'Sidearm Pistol', damage: 26, pellets: 1, rpm: 420, mode: 'semi',
    magSize: 12, reserveAmmo: 96, reloadMs: 1600,
    falloffStart: 8, falloffEnd: 28, falloffMinMult: 0.55, maxRange: 110,
    spreadBaseDeg: 0.8, spreadMaxDeg: 2.4, bloomPerShotDeg: 0.18, spreadRecoveryDegPerSec: 2.4,
    recoilPerShotDeg: 1.1, recoilCapDeg: 3.3, recoilTauSec: 0.16,
    adsFovDeg: 58, adsSensFactor: 0.68, adsSpreadMult: 0.7, moveSpreadMult: 1.6,
    sightTimeMs: 90, swapMs: 220,
  },
  burstrifle: {
    id: 'burstrifle', name: 'Triad Burst Rifle', damage: 24, pellets: 1, mode: 'burst', burstCount: 3, burstIntervalSec: 0.083, rpm: 240,
    magSize: 24, reserveAmmo: 120, reloadMs: 2400,
    falloffStart: 14, falloffEnd: 42, falloffMinMult: 0.58, maxRange: 125,
    spreadBaseDeg: 0.5, spreadMaxDeg: 2.0, bloomPerShotDeg: 0.3, spreadRecoveryDegPerSec: 2.1,
    recoilPerShotDeg: 1.0, recoilCapDeg: 5.0, recoilTauSec: 0.2,
    adsFovDeg: 48, adsSensFactor: 0.60, adsSpreadMult: 0.58, moveSpreadMult: 1.9,
    sightTimeMs: 130, swapMs: 320,
  },
  railgun: {
    id: 'railgun', name: 'Railgun', damage: 70, pellets: 1, rpm: 45, mode: 'semi',
    magSize: 5, reserveAmmo: 25, reloadMs: 2800,
    falloffStart: 40, falloffEnd: 90, falloffMinMult: 0.7, maxRange: 200,
    spreadBaseDeg: 0.15, spreadMaxDeg: 0.60, bloomPerShotDeg: 0.45, spreadRecoveryDegPerSec: 1.5,
    recoilPerShotDeg: 3.5, recoilCapDeg: 3.5, recoilTauSec: 0.60,
    adsFovDeg: 22, adsSensFactor: 0.25, adsSpreadMult: 0.35, moveSpreadMult: 3.0,
    sightTimeMs: 180, swapMs: 400,
  },
};

const EPS = 0.001;
const DEG = Math.PI / 180;

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// mulberry32 step on p.rngState (uint32). Exactly 2 draws per pellet in tryShoot.
export function rngNext(p) {
  p.rngState = (p.rngState + 0x6D2B79F5) >>> 0;
  let t = p.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const nextRandom = rngNext;

let autoId = 0;

export function createPlayer(spawn, cls, opts = {}) {
  const key = String(cls || 'assault').toLowerCase();
  const classDef = CLASSES[key] || CLASSES.assault;
  const weapon = WEAPONS[classDef.weapon];
  const s = spawn || {};
  const id = opts.id !== undefined ? opts.id : `p${++autoId}`;
  const name = opts.name || String(id);
  const seedIn = opts.seed !== undefined ? opts.seed : hashSeed(`${key}:${name}:${Math.round(s.x || 0)},${Math.round(s.y || 0)},${Math.round(s.z || 0)}`);
  return {
    id,
    name,
    team: opts.team !== undefined ? opts.team : null,
    cls: key,
    classDef,
    weaponId: classDef.weapon,
    weapon,
    hp: classDef.hp,
    maxHp: classDef.hp,
    alive: true,
    pos: { x: s.x || 0, y: s.y || 0, z: s.z || 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: (s.yaw !== undefined ? s.yaw : (opts.yaw || 0)),
    pitch: 0,
    dir: null, // optional raw-aim override {x,y,z}; normally yaw/pitch are used
    radius: PHYS.radius,
    height: PHYS.height,
    eyeHeight: PHYS.eyeHeight,
    grounded: false,
    crouched: false,
    sliding: false,
    slideTime: 0,
    slideSpeed: 0,
    slideDir: { x: 0, z: 0 },
    ads: false,
    triggerHeld: false,
    _semiLatch: false,
    _burstLatch: false,
    _burstLeft: 0,
    _burstNextAt: -Infinity,
    ammoInMag: weapon.magSize,
    reserveAmmo: weapon.reserveAmmo,
    reloading: false,
    reloadEndsAt: 0,
    lastShotAt: -Infinity,
    bloomDeg: 0,
    recoilPitchDeg: 0,
    speed2d: 0,
    bobPhase: 0,
    lastTakeoffSpeed: 0,
    crouchJumped: false,
    rngState: (seedIn >>> 0) || 1,
    _jumpPrev: false,
    _crouchPrev: false,
    _sprintPrev: false,
    _jumpBuffer: 0,
  };
}

export function respawnPlayer(p, spawn) {
  const s = spawn || {};
  if (spawn) {
    p.pos = { x: s.x || 0, y: s.y || 0, z: s.z || 0 };
    if (s.yaw !== undefined) p.yaw = s.yaw;
  }
  p.vel = { x: 0, y: 0, z: 0 };
  p.pitch = 0;
  p.hp = p.maxHp;
  p.alive = true;
  p.ammoInMag = p.weapon.magSize;
  p.reserveAmmo = p.weapon.reserveAmmo;
  p.reloading = false;
  p.reloadEndsAt = 0;
  p.lastShotAt = -Infinity;
  p.bloomDeg = 0;
  p.recoilPitchDeg = 0;
  p.sliding = false;
  p.slideTime = 0;
  p.slideSpeed = 0;
  p.crouched = false;
  p.grounded = false;
  p.ads = false;
  p.triggerHeld = false;
  p._semiLatch = false;
  p._burstLatch = false;
  p._burstLeft = 0;
  p._burstNextAt = -Infinity;
  p._jumpBuffer = 0;
  p._jumpPrev = p._crouchPrev = p._sprintPrev = false;
  p.speed2d = 0;
  applyCapsule(p);
  return p;
}

function applyCapsule(p) {
  const low = !!(p.crouched || p.sliding);
  p.height = low ? PHYS.crouchHeight : PHYS.height;
  p.eyeHeight = low ? PHYS.crouchEyeHeight : PHYS.eyeHeight;
}

export function speedOf(p) {
  return Math.hypot(p.vel.x, p.vel.z);
}

export function eyePos(p) {
  return { x: p.pos.x, y: p.pos.y + p.eyeHeight, z: p.pos.z };
}

// ADS mouse-sensitivity factor (client applies verbatim; 1.0 when hip).
export function sensFactor(p) {
  return p && p.ads ? p.weapon.adsSensFactor : 1;
}

// ---------------------------------------------------------------- collision

function overlaps(pos, r, h, b) {
  return (
    pos.x - r < b.x + b.w - EPS && pos.x + r > b.x + EPS &&
    pos.y < b.y + b.h - EPS && pos.y + h > b.y + EPS &&
    pos.z - r < b.z + b.d - EPS && pos.z + r > b.z + EPS
  );
}

export function probeGrounded(pos, r, colliders) {
  const boxes = colliders || [];
  for (const b of boxes) {
    const top = b.y + b.h;
    if (pos.y >= top - 0.01 && pos.y <= top + 0.005 &&
        pos.x + r > b.x && pos.x - r < b.x + b.w &&
        pos.z + r > b.z && pos.z - r < b.z + b.d) return true;
  }
  return false;
}

function canStand(pos, r, colliders) {
  const zero = { x: pos.x, y: pos.y, z: pos.z };
  for (const b of colliders || []) {
    if (overlaps(zero, r, PHYS.height, b)) return false;
  }
  return true;
}

/**
 * moveCollide(pos, vel, dt, colliders, r, h) — pos is the FEET point.
 * Axis-separated AABB resolution (X, Z, Y) with internal substeps so a fast
 * body cannot tunnel through a thin wall. Pure: inputs are not mutated.
 * Returns { pos, vel, grounded, onWall, hitHead }.
 */
export function moveCollide(pos, vel, dt, colliders, r = PHYS.radius, h = PHYS.height) {
  const p = { x: pos.x, y: pos.y, z: pos.z };
  const v = { x: vel.x, y: vel.y, z: vel.z };
  const boxes = colliders || [];
  let grounded = false;
  let onWall = false;
  let hitHead = false;
  if (!(dt > 0)) return { pos: p, vel: v, grounded: probeGrounded(p, r, boxes), onWall, hitHead };

  const dist = Math.hypot(v.x, v.y, v.z) * dt;
  const steps = Math.max(1, Math.min(32, Math.ceil(dist / (r * 0.45) || 1)));
  const sdt = dt / steps;

  for (let s = 0; s < steps; s++) {
    p.x += v.x * sdt;
    if (v.x !== 0) {
      for (const b of boxes) {
        if (!overlaps(p, r, h, b)) continue;
        p.x = v.x > 0 ? b.x - r - EPS : b.x + b.w + r + EPS;
        v.x = 0; onWall = true;
      }
    }
    p.z += v.z * sdt;
    if (v.z !== 0) {
      for (const b of boxes) {
        if (!overlaps(p, r, h, b)) continue;
        p.z = v.z > 0 ? b.z - r - EPS : b.z + b.d + r + EPS;
        v.z = 0; onWall = true;
      }
    }
    p.y += v.y * sdt;
    if (v.y !== 0) {
      for (const b of boxes) {
        if (!overlaps(p, r, h, b)) continue;
        if (v.y <= 0) { p.y = b.y + b.h + EPS; grounded = true; }
        else { p.y = b.y - h - EPS; hitHead = true; }
        v.y = 0;
      }
    }
  }
  if (!grounded && v.y <= 0.01 && probeGrounded(p, r, boxes)) grounded = true;
  return { pos: p, vel: v, grounded, onWall, hitHead };
}

// ---------------------------------------------------------------- movement

// Quake/CPM accelerate: add speed along wishDir, never past wishSpeed along it.
function accelerate(vel, wishDir, wishSpeed, accel, dt) {
  const dot = vel.x * wishDir.x + vel.z * wishDir.z;
  const addSpeed = wishSpeed - dot;
  if (addSpeed <= 0) return;
  const add = Math.min(accel * dt * wishSpeed, addSpeed);
  vel.x += wishDir.x * add;
  vel.z += wishDir.z * add;
}

function rotateToward2D(dir, target, maxAngle) {
  // 2D rotation in the (x,z) plane; cross/dot use the same convention.
  const cross = dir.x * target.z - dir.z * target.x;
  const dot = dir.x * target.x + dir.z * target.z;
  let ang = Math.atan2(cross, dot);
  if (ang > maxAngle) ang = maxAngle;
  if (ang < -maxAngle) ang = -maxAngle;
  const c = Math.cos(ang), s = Math.sin(ang);
  return { x: dir.x * c - dir.z * s, z: dir.x * s + dir.z * c };
}

function enterSlide(p) {
  const cls = p.classDef;
  const sp = Math.hypot(p.vel.x, p.vel.z);
  if (sp < 1e-6) {
    p.slideDir = { x: -Math.sin(p.yaw), z: -Math.cos(p.yaw) };
  } else {
    p.slideDir = { x: p.vel.x / sp, z: p.vel.z / sp };
  }
  p.slideSpeed = Math.min(sp + cls.slideBoost, cls.hardCap * 0.90);
  p.vel.x = p.slideDir.x * p.slideSpeed;
  p.vel.z = p.slideDir.z * p.slideSpeed;
  p.vel.y = 0;
  p.sliding = true;
  p.slideTime = 0;
  p.crouched = true;
  applyCapsule(p);
}

function exitSlide(p) {
  p.sliding = false;
  p.slideSpeed = 0;
  p.slideTime = 0;
}

function stepOnce(p, inp, h, colliders) {
  const cls = p.classDef;
  const weapon = p.weapon;
  const boxes = colliders || [];

  // Optional sim-time upkeep (seconds). Hosts that step every tick may pass
  // input.now; tryShoot/finishReloads also finish reloads authoritatively.
  const nowSec = (typeof inp.now === 'number') ? inp.now : (typeof inp.nowSec === 'number' ? inp.nowSec : undefined);
  if (nowSec !== undefined) finishReloadIfDue(p, nowSec);

  // Bloom recovery + recoil decay (per-substep, from dt only).
  if (p.bloomDeg > 0) p.bloomDeg = Math.max(0, p.bloomDeg - weapon.spreadRecoveryDegPerSec * h);
  if (p.recoilPitchDeg > 0) {
    p.recoilPitchDeg *= Math.exp(-h / weapon.recoilTauSec);
    if (p.recoilPitchDeg < 0.001) p.recoilPitchDeg = 0;
  }

  if (typeof inp.yaw === 'number') p.yaw = inp.yaw;
  if (typeof inp.pitch === 'number') p.pitch = inp.pitch;
  p.ads = !!inp.ads && !p.sliding;
  p.triggerHeld = !!inp.fire;
  if (!p.triggerHeld) { p._semiLatch = false; p._burstLatch = false; p._burstLeft = 0; p._burstNextAt = -Infinity; }

  const sinY = Math.sin(p.yaw), cosY = Math.cos(p.yaw);
  const fwd = { x: -sinY, z: -cosY };
  const right = { x: cosY, z: -sinY };
  const mx = inp.mx || 0, mz = inp.mz || 0;
  const len = Math.hypot(mx, mz);
  const analog = Math.min(1, len);
  const hasWish = len > 1e-6;
  const wish = hasWish
    ? { x: (right.x * mx + fwd.x * mz) / len, z: (right.z * mx + fwd.z * mz) / len }
    : { x: 0, z: 0 };

  const jumpEdge = !!inp.jump && !p._jumpPrev;
  if (inp.jump) p._jumpBuffer = PHYS.jumpBufferSubsteps;
  else if (p._jumpBuffer > 0) p._jumpBuffer -= 1;

  if (!p.grounded && p.vel.y <= 0 && probeGrounded(p.pos, p.radius, boxes)) p.grounded = true;
  const grounded0 = p.grounded;
  const crouchHeld = !!inp.crouch;
  const curSpeed = () => Math.hypot(p.vel.x, p.vel.z);
  let tookOff = false;

  const doJump = (mult) => {
    p.vel.y = cls.jumpVel * mult; // exact: no gravity this substep (takeoff)
    p.grounded = false;
    p.lastTakeoffSpeed = curSpeed();
    p._jumpBuffer = 0;
    tookOff = true;
  };

  if (grounded0 && p.sliding) {
    // ---- slide branch: steering only, slide friction, no ground accel ----
    if (jumpEdge) {
      // Slide-jump: horizontal velocity preserved exactly, no crouch boost.
      exitSlide(p);
      p.crouched = crouchHeld;
      p.crouchJumped = false;
      doJump(1);
    } else {
      p.slideTime += h;
      if (hasWish) p.slideDir = rotateToward2D(p.slideDir, wish, PHYS.slideSteerRate * h);
      let sp = curSpeed();
      sp = Math.max(0, sp - sp * cls.slideFriction * h);
      p.slideSpeed = sp;
      p.vel.x = p.slideDir.x * sp;
      p.vel.z = p.slideDir.z * sp;
      p.vel.y = 0;
      if (p.slideTime >= PHYS.slideDuration || sp < PHYS.slideEndSpeed ||
          (!crouchHeld && p.slideTime >= 0.25)) {
        exitSlide(p);
      }
    }
  } else if (grounded0) {
    const crouchEdge = crouchHeld && !p._crouchPrev;
    if (crouchEdge && p._sprintPrev && !inp.jump && curSpeed() >= cls.slideMinSpeed) {
      // Ground slide trigger (b): sprint -> crouch edge at speed.
      enterSlide(p);
    } else if (p._jumpBuffer > 0) {
      // Grounded jump / bhop takeoff: NO friction, NO ground accel this
      // substep — horizontal velocity is preserved bit-for-bit.
      const crouchJump = p._crouchPrev && !crouchHeld;
      p.crouchJumped = crouchJump;
      p.crouched = crouchHeld && !crouchJump;
      doJump(crouchJump ? PHYS.crouchJumpMult : 1);
    } else {
      // Ground friction, then Quake accelerate toward wishSpeed.
      let sp = curSpeed();
      if (sp > 0) {
        const drop = sp * PHYS.groundFriction * h;
        const ns = Math.max(0, sp - drop) / sp;
        p.vel.x *= ns; p.vel.z *= ns;
      }
      let wishSpeed = crouchHeld ? cls.crouchSpeed : (inp.sprint ? cls.sprintSpeed : cls.runSpeed);
      wishSpeed *= analog;
      if (hasWish) accelerate(p.vel, wish, wishSpeed, cls.groundAccel, h);
    }
  } else {
    // ---- airborne: CPM air accelerate + hard cap, then gravity ----
    if (p.sliding) exitSlide(p); // slid off a ledge: slide cancels, velocity kept
    if (hasWish) accelerate(p.vel, wish, cls.airCapSpeed * analog, cls.airAccel, h);
    const sp = curSpeed();
    if (sp > cls.hardCap) {
      const s = cls.hardCap / sp;
      p.vel.x *= s; p.vel.z *= s;
    }
    p.vel.y = Math.max(PHYS.terminalVel, p.vel.y - PHYS.gravity * h);
  }

  // Capsule state for this substep's collision.
  if (p.sliding) p.crouched = true;
  else if (!grounded0 && !tookOff) p.crouched = crouchHeld;
  else if (grounded0 && !tookOff && !p.sliding) {
    if (crouchHeld) p.crouched = true;
    else if (p.crouched && !canStand(p.pos, p.radius, boxes)) { /* stay crouched under ceiling */ }
    else p.crouched = false;
  }
  applyCapsule(p);

  const res = moveCollide(p.pos, p.vel, h, boxes, p.radius, p.height);
  p.pos = res.pos;
  p.vel = res.vel;
  const landed = !grounded0 && res.grounded && !tookOff;
  p.grounded = res.grounded;
  if (p.grounded && p.vel.y < 0) p.vel.y = 0;

  if (landed) {
    p.vel.y = 0;
    const sp = curSpeed();
    if (crouchHeld && p._jumpBuffer <= 0 && sp >= cls.slideMinSpeed) {
      // Landing slide trigger (a): crouch held + speed on touchdown.
      enterSlide(p);
      p.grounded = true;
    } else if (p._jumpBuffer > 0) {
      // Bhop: jump on the landing substep itself, horizontal speed untouched.
      const crouchJump = p._crouchPrev && !crouchHeld;
      p.crouchJumped = crouchJump;
      p.crouched = crouchHeld && !crouchJump;
      p.vel.y = cls.jumpVel * (crouchJump ? PHYS.crouchJumpMult : 1);
      p.lastTakeoffSpeed = sp;
      p._jumpBuffer = 0;
      p.grounded = false;
      tookOff = true;
      applyCapsule(p);
    }
  }

  p._jumpPrev = !!inp.jump;
  p._crouchPrev = crouchHeld;
  p._sprintPrev = !!inp.sprint;
  p.speed2d = curSpeed();
  if (p.grounded && !p.sliding) p.bobPhase += p.speed2d * h * 1.35; // headbob-ready phase
  applyCapsule(p);
}

/**
 * stepPlayer(p, input, dt, colliders)
 * input = { mx, mz, jump, crouch, sprint, yaw, pitch?, ads?, fire?, now? }
 * Fixed 1/120 substeps (dt split into equal substeps <= 1/120), so feeding
 * the same input script at 60 Hz frames or 120 Hz steps is identical.
 * Mutates and returns p. THIS function is client prediction, server
 * authority and bot locomotion — one code path, by design.
 */
export function stepPlayer(p, input, dt, colliders) {
  if (!p || !(dt > 0) || !Number.isFinite(dt)) return p;
  const inp = input || {};
  const maxStep = 1 / PHYS.substepHz;
  const n = Math.max(1, Math.ceil(dt / maxStep - 1e-9));
  const h = dt / n;
  const boxes = colliders || [];
  for (let i = 0; i < n; i++) stepOnce(p, inp, h, boxes);
  return p;
}

// ---------------------------------------------------------------- shooting

export function falloffMult(weapon, dist) {
  if (dist <= weapon.falloffStart) return 1;
  if (dist >= weapon.falloffEnd) return weapon.falloffMinMult;
  const k = (dist - weapon.falloffStart) / (weapon.falloffEnd - weapon.falloffStart);
  return 1 + (weapon.falloffMinMult - 1) * k;
}

export function falloffDamage(base, weapon, dist) {
  return base * falloffMult(weapon, dist);
}

export function startReload(p, now) {
  if (!p || p.reloading || p.ammoInMag >= p.weapon.magSize || p.reserveAmmo <= 0) return false;
  p.reloading = true;
  p.reloadEndsAt = now + p.weapon.reloadMs / 1000;
  return true;
}

export function cancelReload(p) {
  if (p) { p.reloading = false; p.reloadEndsAt = 0; }
}

function finishReloadIfDue(p, now) {
  if (p.reloading && now >= p.reloadEndsAt) {
    const need = p.weapon.magSize - p.ammoInMag;
    const take = Math.min(need, p.reserveAmmo);
    p.ammoInMag += take;
    p.reserveAmmo -= take;
    p.reloading = false;
    p.reloadEndsAt = 0;
  }
}

export function finishReloads(players, now) {
  for (const p of players || []) if (p) finishReloadIfDue(p, now);
}

function rayAABB(origin, dir, b) {
  let tmin = 0, tmax = Infinity;
  const axes = ['x', 'y', 'z'];
  const mins = [b.x, b.y, b.z];
  const maxs = [b.x + b.w, b.y + b.h, b.z + b.d];
  for (let i = 0; i < 3; i++) {
    const o = origin[axes[i]], d = dir[axes[i]];
    if (Math.abs(d) < 1e-12) {
      if (o < mins[i] || o > maxs[i]) return -1;
    } else {
      let t1 = (mins[i] - o) / d;
      let t2 = (maxs[i] - o) / d;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return -1;
    }
  }
  return tmin;
}

export function raycastWorld(origin, dir, colliders, maxDist = Infinity) {
  let best = null;
  const boxes = colliders || [];
  for (let i = 0; i < boxes.length; i++) {
    const t = rayAABB(origin, dir, boxes[i]);
    if (t >= 0 && t <= maxDist && (best === null || t < best.t)) {
      best = {
        t,
        point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t },
        box: boxes[i],
        boxIndex: i,
      };
    }
  }
  return best;
}

export function hasLineOfSight(a, b, colliders) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return true;
  const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
  const hit = raycastWorld(a, dir, colliders || [], dist);
  return hit === null || hit.t >= dist - 0.05;
}

// Ray vs upright capsule (vertical segment feet+r .. feet+h-r, radius r).
// Closest-approach solve between ray and segment; clamps segment param.
function rayCapsule(origin, dir, feet, r, h) {
  const ax = feet.x, ay = feet.y + r, az = feet.z;
  const ey = Math.max(0, h - 2 * r);
  const rx = origin.x - ax, ry = origin.y - ay, rz = origin.z - az;
  const a = 1; // dir is unit
  const dd = dir.y * ey;          // d·e  (e = (0,ey,0))
  const e2 = ey * ey;             // e·e
  const dr = dir.x * rx + dir.y * ry + dir.z * rz; // d·R
  const er = ey * ry;             // e·R
  const denom = a * e2 - dd * dd;
  let t, u;
  if (Math.abs(denom) < 1e-12) { t = -dr; u = 0; }
  else {
    // Solve [a -dd; -dd e2] [t;u] = [-dr; er]
    t = (dd * er - e2 * dr) / denom;
    u = (a * er - dd * dr) / denom;
  }
  if (u < 0 || u > 1) {
    u = Math.max(0, Math.min(1, u));
    t = -dr + dd * u; // closest ray param to the clamped segment point
  }
  if (t < 0) return null;
  const px = origin.x + dir.x * t, py = origin.y + dir.y * t, pz = origin.z + dir.z * t;
  const qx = ax, qy = ay + ey * u, qz = az;
  const ddx = px - qx, ddy = py - qy, ddz = pz - qz;
  const dmin2 = ddx * ddx + ddy * ddy + ddz * ddz;
  if (dmin2 > r * r) return null;
  // Surface entry along the ray (walk back from closest approach by the
  // chord half-length): falloff distance and the wall race use entry t,
  // and the hit point sits on the capsule surface like a tracer impact.
  const tEntry = Math.max(0, t - Math.sqrt(Math.max(0, r * r - dmin2)));
  return {
    t: tEntry,
    point: { x: origin.x + dir.x * tEntry, y: origin.y + dir.y * tEntry, z: origin.z + dir.z * tEntry },
  };
}

// Orthonormal basis around unit dir. Returns {right, up}.
function aimBasis(dir) {
  const upRef = Math.abs(dir.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  let right = {
    x: dir.y * upRef.z - dir.z * upRef.y,
    y: dir.z * upRef.x - dir.x * upRef.z,
    z: dir.x * upRef.y - dir.y * upRef.x,
  };
  const rl = Math.hypot(right.x, right.y, right.z) || 1;
  right = { x: right.x / rl, y: right.y / rl, z: right.z / rl };
  const up = {
    x: right.y * dir.z - right.z * dir.y,
    y: right.z * dir.x - right.x * dir.z,
    z: right.x * dir.y - right.y * dir.x,
  };
  return { right, up };
}

// The direction a shot actually travels: raw aim rotated up by current recoil.
export function getAimDir(p) {
  let dir;
  if (p.dir) {
    const l = Math.hypot(p.dir.x, p.dir.y, p.dir.z) || 1;
    dir = { x: p.dir.x / l, y: p.dir.y / l, z: p.dir.z / l };
  } else {
    const cp = Math.cos(p.pitch);
    dir = { x: -Math.sin(p.yaw) * cp, y: Math.sin(p.pitch), z: -Math.cos(p.yaw) * cp };
  }
  const cap = Math.min(p.recoilPitchDeg || 0, p.weapon.recoilCapDeg) * DEG;
  if (cap <= 0) return dir;
  const { up } = aimBasis(dir);
  const c = Math.cos(cap), s = Math.sin(cap);
  const d = { x: dir.x * c + up.x * s, y: dir.y * c + up.y * s, z: dir.z * c + up.z * s };
  const l = Math.hypot(d.x, d.y, d.z) || 1;
  return { x: d.x / l, y: d.y / l, z: d.z / l };
}

function rejected(p, reason) {
  return [{ type: 'rejected', reason, shooterId: p ? p.id : null }];
}

/**
 * tryShoot(p, colliders, players, now, opts?) — server hitscan resolution.
 * `now` is sim SECONDS. `players` should already be rewound clones when used
 * with lag comp (see LagCompensator); tryShoot itself never rewinds and does
 * NOT mutate `players` (hp/pos) — it returns damage events and only does
 * shooter bookkeeping (ammo, bloom, recoil, rngState, lastShotAt).
 *
 * Accepted shot returns:
 *   [{ type:'shot', shooterId, weaponId, ammoAfter, pellets:[pellet...] }]
 * pellet = { type:'hit'|'miss', pellet, shooterId, targetId|null, weaponId,
 *            dist, point, damage, headshot, falloffMult }
 * Gates return [{ type:'rejected', reason:'reloading'|'empty'|'cooldown'|
 * 'trigger-held'|'origin'|'dead' }] consuming no RNG/ammo/bloom.
 * Rates: full-auto fires whenever the cycle elapsed; semi requires the
 * trigger to be released between shots (stepPlayer maintains p.triggerHeld
 * / the latch from input.fire; direct callers set p.triggerHeld themselves).
 * Burst mode ('burst', burstrifle): one press fires burstCount single-
 * pellet shots burstIntervalSec apart; the rpm cycle gates only the START
 * of a burst, measured from the last pellet fired (lastShotAt), so pellets
 * 2..n are never rpm-gated. Holding the trigger through a completed (or
 * emptied/reloaded) burst latches until release, mirroring semi; releasing
 * mid-burst cancels the remaining pellets. stepPlayer and these gates both
 * clear the burst latch on release.
 * opts: { origin?, dir?, spreadOverrideDeg? } — origin sanity-rejected when
 * >0.5 m from the shooter's eye; spreadOverrideDeg is a test hook (0 draws).
 * Apply damage to the LIVE roster with applyHitEvents(livePlayers, events).
 */
export function tryShoot(p, colliders, players, now, opts = {}) {
  if (!p || !p.alive) return rejected(p, 'dead');
  const weapon = p.weapon;
  finishReloadIfDue(p, now);
  const cycle = 60 / weapon.rpm;

  const isBurst = weapon.mode === 'burst';
  const burstInterval = isBurst ? (weapon.burstIntervalSec || 0.083) : 0;
  if (p.reloading) {
    if (isBurst && (p._burstLeft || 0) > 0) { p._burstLatch = true; p._burstLeft = 0; p._burstNextAt = -Infinity; }
    return rejected(p, 'reloading');
  }
  if (!isBurst && now < p.lastShotAt + cycle) return rejected(p, 'cooldown');
  if (weapon.mode === 'semi' && !p.triggerHeld) p._semiLatch = false;
  if (weapon.mode === 'semi' && p._semiLatch) return rejected(p, 'trigger-held');
  if (isBurst) {
    if (!p.triggerHeld) { p._burstLatch = false; p._burstLeft = 0; p._burstNextAt = -Infinity; }
    if ((p._burstLeft || 0) > 0) {
      // Mid-burst pellet: triggerHeld is guaranteed here (release cleared
      // _burstLeft above); only the burst interval gates this pellet.
      if (now < (p._burstNextAt ?? -Infinity)) return rejected(p, 'cooldown');
    } else {
      if (p._burstLatch || !p.triggerHeld) return rejected(p, 'trigger-held');
      if (now < p.lastShotAt + cycle) return rejected(p, 'cooldown');
    }
  }
  if (p.ammoInMag <= 0) {
    startReload(p, now); // auto-reload; host may cancelReload() to take over
    return rejected(p, 'empty');
  }

  const eye = eyePos(p);
  let origin = eye;
  if (opts.origin) {
    const d = Math.hypot(opts.origin.x - eye.x, opts.origin.y - eye.y, opts.origin.z - eye.z);
    if (d > 0.5) return rejected(p, 'origin');
    origin = { x: opts.origin.x, y: opts.origin.y, z: opts.origin.z };
  }

  // Raw aim (opts.dir > p.dir > yaw/pitch), then recoil rotation upward.
  let raw;
  if (opts.dir) {
    const l = Math.hypot(opts.dir.x, opts.dir.y, opts.dir.z) || 1;
    raw = { x: opts.dir.x / l, y: opts.dir.y / l, z: opts.dir.z / l };
  } else {
    raw = getAimDir(p); // already recoil-rotated; handled below via flag
  }
  let dir = raw;
  if (opts.dir) {
    const cap = Math.min(p.recoilPitchDeg || 0, weapon.recoilCapDeg) * DEG;
    if (cap > 0) {
      const { up } = aimBasis(dir);
      const c = Math.cos(cap), s = Math.sin(cap);
      dir = { x: dir.x * c + up.x * s, y: dir.y * c + up.y * s, z: dir.z * c + up.z * s };
      const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
      dir = { x: dir.x / l, y: dir.y / l, z: dir.z / l };
    }
  }
  const { right, up } = aimBasis(dir);

  // Effective spread (degrees): base+bloom capped, x move factor, x ADS factor.
  let effDeg;
  if (opts.spreadOverrideDeg !== undefined) {
    effDeg = opts.spreadOverrideDeg;
  } else {
    const spd = Math.hypot(p.vel.x, p.vel.z);
    const moveMult = 1 + (weapon.moveSpreadMult - 1) * Math.min(1, spd / 5);
    effDeg = Math.min(weapon.spreadMaxDeg, weapon.spreadBaseDeg + p.bloomDeg) * moveMult;
    if (p.ads) effDeg *= weapon.adsSpreadMult;
  }

  const pellets = [];
  const victims = players || [];
  for (let i = 0; i < weapon.pellets; i++) {
    let d = dir;
    if (effDeg > 0) {
      const rRad = effDeg * Math.sqrt(rngNext(p)) * DEG;
      const theta = 2 * Math.PI * rngNext(p);
      const k = Math.tan(rRad);
      const cx = Math.cos(theta) * k, cy = Math.sin(theta) * k;
      d = {
        x: dir.x + right.x * cx + up.x * cy,
        y: dir.y + right.y * cx + up.y * cy,
        z: dir.z + right.z * cx + up.z * cy,
      };
      const l = Math.hypot(d.x, d.y, d.z) || 1;
      d = { x: d.x / l, y: d.y / l, z: d.z / l };
    }

    const wallHit = raycastWorld(origin, d, colliders || []);
    const wallT = wallHit ? wallHit.t : Infinity;

    let best = null, bestT = Infinity, bestPoint = null;
    for (const v of victims) {
      if (!v || v.id === p.id || !v.alive) continue;
      const hit = rayCapsule(origin, d, v.pos, v.radius, v.height);
      if (hit && hit.t < bestT && hit.t < wallT && hit.t <= weapon.maxRange) {
        best = v; bestT = hit.t; bestPoint = hit.point;
      }
    }

    if (best) {
      const mult = falloffMult(weapon, bestT);
      const headshot = (bestPoint.y - best.pos.y) >= (best.height - PHYS.headTop);
      const damage = weapon.damage * mult * (headshot ? PHYS.headshotMult : 1);
      pellets.push({
        type: 'hit', pellet: i, shooterId: p.id, targetId: best.id,
        weaponId: weapon.id, dist: bestT, point: bestPoint,
        damage, headshot, falloffMult: mult,
      });
    } else if (wallHit && wallT <= weapon.maxRange) {
      pellets.push({
        type: 'miss', pellet: i, shooterId: p.id, targetId: null,
        weaponId: weapon.id, dist: wallT, point: wallHit.point,
        damage: 0, headshot: false, falloffMult: 1,
      });
    } else {
      pellets.push({
        type: 'miss', pellet: i, shooterId: p.id, targetId: null,
        weaponId: weapon.id, dist: Math.min(wallT, weapon.maxRange),
        point: { x: origin.x + d.x * weapon.maxRange, y: origin.y + d.y * weapon.maxRange, z: origin.z + d.z * weapon.maxRange },
        damage: 0, headshot: false, falloffMult: 1,
      });
    }
  }

  // Bookkeeping (accepted shots only; rejected shots consumed nothing above).
  p.ammoInMag -= 1;
  p.lastShotAt = now;
  const bloomCap = Math.max(0, weapon.spreadMaxDeg - weapon.spreadBaseDeg);
  p.bloomDeg = Math.min(bloomCap, p.bloomDeg + weapon.bloomPerShotDeg);
  p.recoilPitchDeg = Math.min(weapon.recoilCapDeg, (p.recoilPitchDeg || 0) + weapon.recoilPerShotDeg);
  if (weapon.mode === 'semi') p._semiLatch = true;
  if (isBurst) {
    // Pellets still owed after this one: mid-burst shots count _burstLeft
    // down; the first pellet of a fresh burst owes burstCount-1 more.
    const left = (p._burstLeft || 0) > 0
      ? Math.max(0, p._burstLeft - 1)
      : Math.max(0, (weapon.burstCount || 1) - 1);
    if (left > 0 && p.ammoInMag > 0) {
      p._burstLeft = left;
      p._burstNextAt = now + burstInterval;
    } else {
      // Burst complete, or the mag just emptied mid-burst: latch until
      // the trigger is released (the empty path below also reloads).
      p._burstLatch = true;
      p._burstLeft = 0;
      p._burstNextAt = -Infinity;
    }
  }
  if (p.ammoInMag === 0) startReload(p, now);

  return [{
    type: 'shot', shooterId: p.id, weaponId: weapon.id,
    ammoAfter: p.ammoInMag, pellets,
  }];
}

/**
 * applyHitEvents(livePlayers, events) — transfer lag-compensated damage onto
 * the live roster by id. Accepts nested shot events (and flat pellet events).
 * Returns kill events [{type:'kill', killerId, victimId, weaponId, headshot}]
 * emitted exactly once per death, in pellet order.
 */
export function applyHitEvents(livePlayers, events) {
  const byId = new Map((livePlayers || []).map((pl) => [pl.id, pl]));
  const deaths = [];
  const applyPellet = (pel) => {
    const targetId = pel.targetId !== undefined ? pel.targetId : pel.hitPlayerId;
    if (targetId === null || targetId === undefined || !(pel.damage > 0)) return;
    const v = byId.get(targetId);
    if (!v || !v.alive) return;
    v.hp = Math.max(0, v.hp - pel.damage);
    if (v.hp <= 0) {
      v.alive = false;
      deaths.push({
        type: 'kill', killerId: pel.shooterId, victimId: targetId,
        weaponId: pel.weaponId, headshot: !!pel.headshot,
      });
    }
  };
  for (const ev of events || []) {
    if (ev.type === 'shot' && Array.isArray(ev.pellets)) ev.pellets.forEach(applyPellet);
    else if (ev.type === 'hit' || ev.type === 'pellet') applyPellet(ev);
  }
  return deaths;
}

// ---------------------------------------------------------------- lag comp

export const MAX_REWIND_SEC = 0.300;   // hard server ceiling on claimed shot times
export const MIN_REWIND_SEC = 0.015;

// History ring buffer of plain pose snapshots (shared frames, matched by id).
// Server records every 0.05 s of sim time; retention default 1.0 s.
export function createHistory(maxAgeSec = 1.0) {
  return { frames: [], maxAgeSec };
}

export function recordHistory(hist, players, t) {
  const poses = (players || []).map((pl) => ({
    id: pl.id,
    x: pl.pos.x, y: pl.pos.y, z: pl.pos.z,
    yaw: pl.yaw, pitch: pl.pitch || 0,
    height: pl.height,
    crouched: !!pl.crouched, sliding: !!pl.sliding,
    alive: pl.alive !== false,
  }));
  hist.frames.push({ t, poses });
  const cutoff = t - hist.maxAgeSec;
  while (hist.frames.length > 1 && hist.frames[0].t < cutoff) hist.frames.shift();
  return hist;
}

function angleLerp(a, b, k) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}

// Interpolated pose for one player id at time t (clamped to frame range).
// Returns a plain pose object or null when history has no such player.
export function sampleHistory(hist, playerId, t) {
  if (!hist || !hist.frames || hist.frames.length === 0) return null;
  const frames = hist.frames;
  const ct = Math.max(frames[0].t, Math.min(frames[frames.length - 1].t, t));
  let i = 0;
  while (i < frames.length - 1 && frames[i + 1].t < ct) i++;
  const aF = frames[i], bF = frames[Math.min(i + 1, frames.length - 1)];
  const sa = aF.poses.find((s) => s.id === playerId);
  const sb = bF.poses.find((s) => s.id === playerId) || sa;
  if (!sa || !sb) return null;
  const span = bF.t - aF.t;
  const k = span > 0 ? Math.min(1, Math.max(0, (ct - aF.t) / span)) : 0;
  const near = k < 0.5 ? sa : sb;
  return {
    id: playerId,
    x: sa.x + (sb.x - sa.x) * k,
    y: sa.y + (sb.y - sa.y) * k,
    z: sa.z + (sb.z - sa.z) * k,
    yaw: angleLerp(sa.yaw, sb.yaw, k),
    pitch: sa.pitch + (sb.pitch - sa.pitch) * k,
    height: near.height,
    crouched: near.crouched, sliding: near.sliding,
    alive: near.alive,
  };
}

/**
 * rewind(hist, players, targetTime, now, opts?)
 * Server hitscan flow (all times sim seconds):
 *   lc.record(livePlayers, now) every 0.05 s;
 *   const rw = rewind(lc.history, livePlayers, clientShotTime, now, {excludeId: shooter.id});
 *   const evts = tryShoot(liveShooter, colliders, rw.players, now);
 *   const kills = applyHitEvents(livePlayers, evts);
 * targetTime is clamped to [now-0.300, now-0.015] (MAX_REWIND anti-cheat cap)
 * and to the recorded frame range; no extrapolation. Returns
 * { players: clones, time, rewoundMs, clamped }. Live players are untouched;
 * the shooter clone (opts.excludeId) keeps its live pose — shoot the live
 * shooter object. Colliders are static world geometry and pass through
 * tryShoot directly (rewind needs no collider argument).
 */
export function rewind(hist, players, targetTime, now, opts = {}) {
  const list = players || [];
  let t = targetTime;
  let clamped = false;
  let nowVal = (typeof now === 'number') ? now : undefined;
  if (nowVal !== undefined) {
    const lo = nowVal - MAX_REWIND_SEC, hi = nowVal - MIN_REWIND_SEC;
    const ct = Math.max(lo, Math.min(hi, t));
    if (ct !== t) { clamped = true; t = ct; }
  }
  const out = list.map((pl) => {
    const c = Object.assign({}, pl);
    c.pos = { x: pl.pos.x, y: pl.pos.y, z: pl.pos.z };
    c.vel = { x: pl.vel.x, y: pl.vel.y, z: pl.vel.z };
    if (opts.excludeId !== undefined && pl.id === opts.excludeId) return c;
    const pose = sampleHistory(hist, pl.id, t);
    if (pose) {
      c.pos = { x: pose.x, y: pose.y, z: pose.z };
      c.yaw = pose.yaw;
      c.pitch = pose.pitch;
      c.height = pose.height;
      c.crouched = pose.crouched;
      c.sliding = pose.sliding;
      c.eyeHeight = (pose.crouched || pose.sliding) ? PHYS.crouchEyeHeight : PHYS.eyeHeight;
      c.alive = pose.alive; // alive at shot time; damage still lands on live roster
    }
    return c;
  });
  return {
    players: out,
    time: t,
    rewoundMs: nowVal !== undefined ? (nowVal - t) * 1000 : 0,
    clamped,
  };
}

export const rewindPlayers = rewind;

/**
 * LagCompensator — server convenience wrapper.
 *   const lc = new LagCompensator(1.0);
 *   lc.record(players, now);                    // every 0.05 s
 *   const rw = lc.rewind(players, shotTime, now);
 */
export class LagCompensator {
  constructor(maxAgeSec = 1.0) {
    this.history = createHistory(maxAgeSec);
    this.maxAgeSec = maxAgeSec;
  }
  record(players, t) { return recordHistory(this.history, players, t); }
  rewind(players, targetTime, now) { return rewind(this.history, players, targetTime, now); }
  sample(playerId, t) { return sampleHistory(this.history, playerId, t); }
  reset() { this.history.frames.length = 0; }
  oldestTime() {
    const f = this.history.frames;
    return f.length ? f[0].t : null;
  }
}
