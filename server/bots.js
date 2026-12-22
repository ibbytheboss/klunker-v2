// bots.js — Klunker.io bot AI (v2, fresh build)
// Bots think here and move through the SAME stepPlayer() as humans, bots and
// the authoritative server (imported from ./sim.js). No separate locomotion.
// Deterministic: all randomness from bot.rngState (mulberry32); sim time is
// bot.t (accumulated clamped dt). No Math.random / Date.now anywhere.
//
// Host loop (browser prediction, server authority and tests all do this):
//   const input = botTick(bot, players, colliders, dt);   // players includes bot.player
//   stepPlayer(bot.player, input, dt, colliders);         // input carries yaw/pitch/fire
//   if (bot.fire) { const ev = tryShoot(bot.player, colliders, players, now); ... }
//
// botTick(bot, players, colliders, dt, map?) — the first four args are the
// parent contract; `map` (or createBot opts.map / opts.waypoints, or a map
// object passed as `colliders`) supplies the waypoint graph
// [{x,y,z,links:[i]}]. Movement input has no fire/pitch channel in the base
// contract, so botTick ALSO exposes per-tick bot.fire, bot.aimYaw, bot.aimPitch,
// bot.aimPoint{x,y,z}, bot.aimTargetId — and folds pitch/fire into the
// returned input object for hosts that pass it straight to stepPlayer.

import { createPlayer, PHYS } from './sim.js';

export const DIFFICULTIES = Object.freeze({
  easy: {
    fovDeg: 100, range: 30, reactionSec: 0.45, turnRate: 2.2,
    maxAimErrRad: 0.070, fireGateRad: 0.090, loseMemorySec: 1.2,
    aimHeight: 1.25, leadFactor: 0,
    strafePeriod: 1.4, strafeJitter: 0.4, jumpPeriod: [2.2, 3.5],
    crouchCooldown: [3.0, 4.5], burstOn: 0.35, burstOff: 0.55,
  },
  normal: {
    fovDeg: 120, range: 45, reactionSec: 0.28, turnRate: 3.6,
    maxAimErrRad: 0.035, fireGateRad: 0.045, loseMemorySec: 2.0,
    aimHeight: 1.45, leadFactor: 0.5,
    strafePeriod: 0.9, strafeJitter: 0.3, jumpPeriod: [1.2, 2.0],
    crouchCooldown: [1.8, 2.8], burstOn: 0.60, burstOff: 0.35,
  },
  hard: {
    fovDeg: 150, range: 60, reactionSec: 0.12, turnRate: 6.0,
    maxAimErrRad: 0.012, fireGateRad: 0.020, loseMemorySec: 3.0,
    aimHeight: 1.62, leadFactor: 1.0,
    strafePeriod: 0.55, strafeJitter: 0.2, jumpPeriod: [0.6, 1.1],
    crouchCooldown: [0.9, 1.5], burstOn: 0.90, burstOff: 0.18,
  },
});

const TAU = Math.PI * 2;
const R = PHYS.radius;

function mulberry(p) {
  p.rngState = (p.rngState + 0x6D2B79F5) >>> 0;
  let t = p.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function wrapAngle(a) {
  let d = a % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
const angleDiff = (a, b) => wrapAngle(a - b); // signed shortest a-b
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const yawTo = (dx, dz) => Math.atan2(-dx, -dz); // yaw=0 faces -Z

function getPos(p) {
  if (p.pos) return p.pos;
  if (p.position) return p.position;
  return p;
}
function getVel(p) {
  if (p.vel) return p.vel;
  return { x: p.vx || 0, y: p.vy || 0, z: p.vz || 0 };
}
function getHp(p) {
  if (typeof p.hp === 'number') return p.hp;
  if (typeof p.health === 'number') return p.health;
  return 1;
}
function isAlive(p) {
  return !!p && p.alive !== false && getHp(p) > 0;
}
function isEnemy(self, cand, selfTeam, candTeam) {
  if (!cand || cand === self) return false;
  if (cand.id !== undefined && self.id !== undefined && cand.id === self.id) return false;
  if (selfTeam === null || selfTeam === undefined || candTeam === null || candTeam === undefined) return true;
  return candTeam !== selfTeam;
}

// Accept contract boxes {x,y,z,w,h,d} (MIN corner) and {min,max} AABBs.
function normalizeBoxes(src) {
  if (!src) return [];
  const arr = Array.isArray(src) ? src : (Array.isArray(src.boxes) ? src.boxes : []);
  return arr.map((b) => {
    if (b && typeof b.w === 'number') return b;
    if (b && b.min && b.max) {
      return { x: b.min.x, y: b.min.y, z: b.min.z, w: b.max.x - b.min.x, h: b.max.y - b.min.y, d: b.max.z - b.min.z };
    }
    return b;
  });
}

function pointInInflated(p, b, inflate) {
  return (
    p.x > b.x - inflate && p.x < b.x + b.w + inflate &&
    p.y > b.y - inflate && p.y < b.y + b.h + inflate &&
    p.z > b.z - inflate && p.z < b.z + b.d + inflate
  );
}

// Exact slab segment-vs-inflated-AABB test. True when the open segment
// a->b passes through any inflated box.
function segmentObstructed(a, b, boxes, inflate) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  for (const bx of boxes) {
    if (!bx || typeof bx.w !== 'number') continue;
    const mins = [bx.x - inflate, bx.y - inflate, bx.z - inflate];
    const maxs = [bx.x + bx.w + inflate, bx.y + bx.h + inflate, bx.z + bx.d + inflate];
    const o = [a.x, a.y, a.z], d = [dx, dy, dz];
    let tmin = 0, tmax = 1, ok = true;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-12) {
        if (o[i] <= mins[i] || o[i] >= maxs[i]) { ok = false; break; }
      } else {
        let t1 = (mins[i] - o[i]) / d[i];
        let t2 = (maxs[i] - o[i]) / d[i];
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin >= tmax) { ok = false; break; }
      }
    }
    if (ok && tmin < tmax) return true;
  }
  return false;
}

function nearestWaypoint(wps, pos) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < wps.length; i++) {
    const d = dist3(wps[i], pos);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function edgeCost(a, b) {
  const dy = b.y - a.y;
  const base = dist3(a, b);
  return base * (1 + 0.8 * Math.max(0, dy - 0.5)) + (dy > 1.0 ? 2.0 : 0) + (a.y - b.y > 2.5 ? 1.0 : 0);
}

// A* over the waypoint graph. Returns array of waypoint indices start..goal,
// or [] when unreachable. banned: Set of directed 'a>b' edges (cost Infinity).
export function planPath(waypoints, startIdx, goalIdx, banned) {
  const wps = waypoints || [];
  const n = wps.length;
  if (startIdx < 0 || goalIdx < 0 || startIdx >= n || goalIdx >= n) return [];
  if (startIdx === goalIdx) return [startIdx];
  const g = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  // Binary heap keyed (f, h, index) — deterministic tie-break.
  const heap = [];
  const less = (a, b) => (a.f !== b.f ? a.f < b.f : (a.h !== b.h ? a.h < b.h : a.i < b.i));
  const pushH = (node) => {
    heap.push(node);
    let i = heap.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (!less(heap[i], heap[par])) break;
      const t = heap[i]; heap[i] = heap[par]; heap[par] = t;
      i = par;
    }
  };
  const popH = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = 2 * i + 2;
        let m = i;
        if (l < heap.length && less(heap[l], heap[m])) m = l;
        if (r < heap.length && less(heap[r], heap[m])) m = r;
        if (m === i) break;
        const t = heap[i]; heap[i] = heap[m]; heap[m] = t;
        i = m;
      }
    }
    return top;
  };
  const hOf = (i) => dist3(wps[i], wps[goalIdx]);
  g[startIdx] = 0;
  pushH({ f: hOf(startIdx), h: hOf(startIdx), i: startIdx });
  while (heap.length) {
    const cur = popH().i;
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goalIdx) break;
    const links = wps[cur].links || [];
    for (const nb of links) {
      if (nb < 0 || nb >= n || closed[nb]) continue;
      if (banned && banned.has(`${cur}>${nb}`)) continue;
      const ng = g[cur] + edgeCost(wps[cur], wps[nb]);
      if (ng < g[nb]) {
        g[nb] = ng;
        came[nb] = cur;
        const h = hOf(nb);
        pushH({ f: ng + h, h, i: nb });
      }
    }
  }
  if (!Number.isFinite(g[goalIdx])) return [];
  const path = [];
  let cur = goalIdx;
  while (cur !== -1) {
    path.push(cur);
    if (cur === startIdx) break;
    cur = came[cur];
  }
  path.reverse();
  return path[0] === startIdx ? path : [];
}

export function createBot(opts = {}) {
  const difficultyKey = String(opts.difficulty || 'normal').toLowerCase();
  const difficulty = DIFFICULTIES[difficultyKey] ? difficultyKey : 'normal';
  const spawn = opts.spawn || { x: 0, y: 0, z: 0 };
  const player = opts.player || createPlayer(spawn, opts.cls || 'assault', {
    id: opts.id !== undefined ? opts.id : 'bot',
    name: opts.name || String(opts.id || 'bot'),
    team: opts.team !== undefined ? opts.team : null,
    yaw: opts.yaw || 0,
    seed: opts.seed !== undefined ? opts.seed : 1,
  });
  const seed = (opts.seed !== undefined ? opts.seed : (player.rngState || 1)) >>> 0;
  const waypoints = opts.waypoints || (opts.map && opts.map.waypoints) || null;
  const bot = {
    id: player.id,
    name: player.name,
    team: player.team,
    difficulty,
    diff: difficultyKey,
    player,
    selfIndex: -1,
    pos: { x: player.pos.x, y: player.pos.y, z: player.pos.z },
    yaw: player.yaw || 0,
    grounded: !!player.grounded,
    crouched: !!player.crouched,
    alive: true,
    t: 0,
    tick: 0,
    rngState: seed || 1,
    mode: 'seek', // seek | combat | engage-move | idle
    waypoints,
    path: [],
    pathIdx: 0,
    pathGoalWp: -1,
    replans: 0,
    bannedEdges: new Set(),
    goalWpIndex: (opts.goalWp !== undefined && opts.goalWp !== null) ? opts.goalWp : null,
    patrolGoalIdx: -1,
    dwellUntil: 0,
    visitedWp: [],
    targetId: null,
    lastSeenPos: null,
    lastSeenAt: -99,
    acquiredAt: 0,
    targetLostAt: -99,
    desiredWp: null,
    stuck: {
      anchor: { x: player.pos.x, y: player.pos.y, z: player.pos.z },
      anchorT: 0,
      events: 0,
      eventTimes: [],
      avoidSide: 1,
      unstickUntil: 0,
      unstickKind: null,
      afterReverse: false,
    },
    combat: {
      strafeDir: 1,
      nextFlipAt: 0,
      nextJumpAt: 0,
      crouchUntil: 0,
      nextCrouchAt: 0,
      nextSlideCrouchAt: 0,
      burstUntil: 0,
      nextBurstAt: 0,
      aimErrYaw: 0,
      aimErrPitch: 0,
      flips: 0,
    },
    fire: false,
    aimYaw: player.yaw || 0,
    aimPitch: 0,
    aimPoint: null,
    aimTargetId: null,
    lastInput: null,
    _prevPos: { x: player.pos.x, y: player.pos.y, z: player.pos.z },
    _emptyPathAt: null,
  };
  bot.setGoal = (i) => {
    bot.goalWpIndex = (i === null || i === undefined) ? null : i;
    bot.dwellUntil = 0;
    return bot.goalWpIndex;
  };
  return bot;
}

function zeroInput(bot) {
  bot.fire = false;
  bot.aimTargetId = null;
  const inp = { mx: 0, mz: 0, jump: false, crouch: false, sprint: false, yaw: bot.yaw, pitch: bot.aimPitch || 0, fire: false };
  bot.lastInput = inp;
  return inp;
}

function noteVisited(bot, idx) {
  const v = bot.visitedWp;
  if (idx >= 0 && v[v.length - 1] !== idx) v.push(idx);
}

function effectiveGoal(bot) {
  if (bot.goalWpIndex !== null && bot.goalWpIndex !== undefined) return bot.goalWpIndex;
  return bot.patrolGoalIdx;
}

function pickPatrolGoal(bot) {
  const wps = bot.waypoints || [];
  if (!wps.length) { bot.patrolGoalIdx = -1; return -1; }
  const near = nearestWaypoint(wps, bot.pos);
  let pick = near;
  for (let tries = 0; tries < 8; tries++) {
    const c = Math.floor(mulberry(bot) * wps.length);
    if (c !== near) { pick = c; break; }
  }
  if (pick === near && wps.length > 1) pick = (near + 1) % wps.length;
  bot.patrolGoalIdx = pick;
  return pick;
}

function doPlan(bot, goalIdx) {
  const wps = bot.waypoints || [];
  const start = nearestWaypoint(wps, bot.pos);
  const path = planPath(wps, start, goalIdx, bot.bannedEdges);
  bot.path = path;
  bot.pathIdx = 0;
  bot.pathGoalWp = goalIdx;
  bot.replans += 1;
  bot._emptyPathAt = path.length ? null : bot.t;
  if (path.length) noteVisited(bot, path[0]);
  return path;
}

function smoothing(bot, boxes) {
  const wps = bot.waypoints;
  if (!wps || !bot.path.length) return;
  const eyeLike = { x: bot.pos.x, y: bot.pos.y + 0.9, z: bot.pos.z };
  while (bot.pathIdx + 2 < bot.path.length) {
    const nxt = wps[bot.path[bot.pathIdx + 2]];
    const target = { x: nxt.x, y: nxt.y + 0.9, z: nxt.z };
    if (segmentObstructed(eyeLike, target, boxes, R)) break;
    bot.pathIdx += 1;
    noteVisited(bot, bot.path[bot.pathIdx]);
  }
}

function resetAnchor(bot) {
  bot.stuck.anchor = { x: bot.pos.x, y: bot.pos.y, z: bot.pos.z };
  bot.stuck.anchorT = bot.t;
}

function probeBlockedPoint(bot, boxes, px, py, pz) {
  const pt = { x: px, y: py, z: pz };
  for (const b of boxes) {
    if (b && typeof b.w === 'number' && pointInInflated(pt, b, R)) return b;
  }
  return null;
}

// Obstacle nudge for a desired horizontal dir {x,z} (unit). Returns corrected
// dir; may set flags.brake / flags.jump for the both-blocked case.
function obstacleCorrect(bot, boxes, desired, flags) {
  const fx = -Math.sin(bot.yaw), fz = -Math.cos(bot.yaw);
  const rx = Math.cos(bot.yaw), rz = -Math.sin(bot.yaw);
  const px = bot.pos.x + fx * 0.97, py = bot.pos.y + 0.9, pz = bot.pos.z + fz * 0.97;
  const blocked = probeBlockedPoint(bot, boxes, px, py, pz);
  if (!blocked) return desired;
  const rightBox = probeBlockedPoint(bot, boxes, px + rx * 0.84, py, pz + rz * 0.84);
  const leftBox = probeBlockedPoint(bot, boxes, px - rx * 0.84, py, pz - rz * 0.84);
  if (!rightBox && !leftBox) {
    const side = bot.t < (bot._avoidUntil || 0) ? bot.stuck.avoidSide
      : (mulberry(bot) < 0.5 ? 1 : -1);
    bot.stuck.avoidSide = side;
    bot._avoidUntil = bot.t + 0.4;
    const tx = rx * side, tz = rz * side;
    let cx = desired.x + tx * 0.85, cz = desired.z + tz * 0.85;
    const l = Math.hypot(cx, cz) || 1;
    return { x: cx / l, z: cz / l };
  }
  if (!rightBox || !leftBox) {
    const side = !rightBox ? 1 : -1;
    bot.stuck.avoidSide = side;
    bot._avoidUntil = bot.t + 0.4;
    const tx = rx * side, tz = rz * side;
    let cx = desired.x + tx * 0.85, cz = desired.z + tz * 0.85;
    const l = Math.hypot(cx, cz) || 1;
    return { x: cx / l, z: cz / l };
  }
  // Both sides blocked: brake; hop if the blocker top is steppable.
  flags.brake = true;
  if (bot.grounded && (blocked.y + blocked.h) - bot.pos.y <= 1.1) flags.jump = true;
  return desired;
}

function turnToward(bot, desiredYaw, rate, dt) {
  const d = angleDiff(desiredYaw, bot.yaw);
  const maxTurn = rate * dt;
  bot.yaw += clamp(d, -maxTurn, maxTurn);
  return bot.yaw;
}

// mx/mz for world dir relative to BOT BODY yaw (post-turn).
function localInput(bot, dirX, dirZ, scale = 1) {
  const fx = -Math.sin(bot.yaw), fz = -Math.cos(bot.yaw);
  const rx = Math.cos(bot.yaw), rz = -Math.sin(bot.yaw);
  let mx = (dirX * rx + dirZ * rz) * scale;
  let mz = (dirX * fx + dirZ * fz) * scale;
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  return { mx: clamp(mx, -1, 1), mz: clamp(mz, -1, 1) };
}

export function botTick(bot, players, colliders, dt, map) {
  if (!bot) return { mx: 0, mz: 0, jump: false, crouch: false, sprint: false, yaw: 0, pitch: 0, fire: false };
  const rawDt = (typeof dt === 'number' && Number.isFinite(dt)) ? dt : 0;
  if (!(rawDt > 0)) return zeroInput(bot);

  // Resolve world data: explicit map arg > map-like colliders > bot fields.
  const collidersSrc = colliders;
  if (map && Array.isArray(map.waypoints)) bot.waypoints = map.waypoints;
  else if (collidersSrc && !Array.isArray(collidersSrc) && Array.isArray(collidersSrc.waypoints)) bot.waypoints = collidersSrc.waypoints;
  if (!bot.waypoints && bot.player && bot.player.waypoints) bot.waypoints = bot.player.waypoints;
  let boxes;
  if (bot._boxesSrc === collidersSrc && bot._boxesCache) boxes = bot._boxesCache;
  else {
    boxes = normalizeBoxes(collidersSrc);
    bot._boxesSrc = collidersSrc;
    bot._boxesCache = boxes;
  }
  const wps = bot.waypoints || [];

  // Resolve self.
  const list = (Array.isArray(players) && players.length) ? players : (bot.player ? [bot.player] : []);
  let self = null;
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === bot.id) { self = list[i]; bot.selfIndex = i; break; }
  }
  if (!self && bot.player && list.indexOf(bot.player) >= 0) self = bot.player;
  if (!self || !isAlive(self)) {
    bot.alive = false;
    bot.path = [];
    bot.targetId = null;
    bot.fire = false;
    bot.aimTargetId = null;
    bot.mode = 'idle';
    return zeroInput(bot);
  }

  const h = clamp(rawDt, 0, 0.1);
  bot.t += h;
  bot.tick += 1;
  bot.alive = true;
  const pos = getPos(self);
  const vel = getVel(self);
  bot.pos = { x: pos.x, y: pos.y, z: pos.z };
  bot.grounded = !!self.grounded;
  bot.crouched = !!self.crouched;
  const selfTeam = (self.team !== undefined ? self.team : bot.team);
  const diff = DIFFICULTIES[bot.difficulty] || DIFFICULTIES.normal;
  const speed = Math.hypot(vel.x || 0, vel.z || 0);

  // Teleport / respawn detection.
  const teleported = dist3(bot.pos, bot._prevPos) > 10;
  bot._prevPos = { x: bot.pos.x, y: bot.pos.y, z: bot.pos.z };
  if (teleported) {
    bot.path = [];
    bot.targetId = null;
    bot.lastSeenPos = null;
    bot.stuck.eventTimes = [];
    resetAnchor(bot);
  }

  // ---- target acquisition ----
  const eye = { x: pos.x, y: pos.y + (self.eyeHeight || PHYS.eyeHeight), z: pos.z };
  let visibleCand = null, visibleDist = Infinity, visiblePos = null;
  for (const cand of list) {
    if (!isEnemy(self, cand, selfTeam, cand.team)) continue;
    if (!isAlive(cand)) continue;
    const cp = getPos(cand);
    const hd = dist2d(pos, cp);
    if (hd > diff.range) continue;
    const yawC = yawTo(cp.x - pos.x, cp.z - pos.z);
    if (Math.abs(angleDiff(yawC, bot.yaw)) > diff.fovDeg * Math.PI / 360) continue;
    const chest = { x: cp.x, y: cp.y + 1.2, z: cp.z };
    if (segmentObstructed(eye, chest, boxes, R)) continue;
    if (hd < visibleDist) { visibleDist = hd; visibleCand = cand; visiblePos = cp; }
  }
  let target = null;
  if (visibleCand) {
    const cur = bot.targetId !== null ? list.find((p) => p && p.id === bot.targetId) : null;
    if (cur && isAlive(cur) && cur !== visibleCand) {
      const curPos = getPos(cur);
      const curDist = dist2d(pos, curPos);
      // Retarget only when the new candidate is >5m closer.
      if (visibleDist < curDist - 5) target = visibleCand;
      else target = cur;
    } else {
      target = visibleCand;
    }
    if (bot.targetId !== target.id) {
      bot.targetId = target.id;
      bot.acquiredAt = bot.t;
      bot.combat.nextBurstAt = Math.min(bot.combat.nextBurstAt, bot.t); // burst may start; reaction gates fire
    }
    bot.lastSeenPos = { x: visiblePos.x, y: visiblePos.y, z: visiblePos.z };
    bot.lastSeenAt = bot.t;
  } else if (bot.targetId !== null) {
    const cur = list.find((p) => p && p.id === bot.targetId);
    if (cur && isAlive(cur) && bot.t - bot.lastSeenAt <= diff.loseMemorySec &&
        Math.abs(angleDiff(yawTo(bot.lastSeenPos.x - pos.x, bot.lastSeenPos.z - pos.z), bot.yaw)) <= diff.fovDeg * Math.PI / 360 + 0.3) {
      target = cur; // memory pursuit (no fire: LOS test fails below)
    } else {
      bot.targetId = null;
      bot.targetLostAt = bot.t;
    }
  }
  const reacting = target && (bot.t >= bot.acquiredAt + diff.reactionSec);
  const inCombat = !!(target && reacting);
  const visibleNow = !!(visibleCand && target && visibleCand === target);

  // ---- aim solution (computed whenever a target/memory exists) ----
  let aimPoint = null, trueYaw = bot.yaw, truePitch = 0;
  if (target) {
    const tp = visibleNow ? visiblePos : bot.lastSeenPos;
    const tv = getVel(target);
    const hd = dist2d(pos, tp);
    const leadK = hd * 0.02 * diff.leadFactor;
    aimPoint = {
      x: tp.x + (tv.x || 0) * leadK,
      y: tp.y + diff.aimHeight,
      z: tp.z + (tv.z || 0) * leadK,
    };
    trueYaw = yawTo(aimPoint.x - pos.x, aimPoint.z - pos.z);
    truePitch = Math.atan2(aimPoint.y - eye.y, Math.max(0.001, Math.hypot(aimPoint.x - pos.x, aimPoint.z - pos.z)));
  }

  // ---- goal / path management (seek) ----
  if (wps.length && bot.goalWpIndex === null && bot.goalWpIndex !== undefined && bot.patrolGoalIdx < 0) {
    pickPatrolGoal(bot);
  }
  const goalIdx = effectiveGoal(bot);
  let arrivedFinal = false;
  let dwell = false;
  if (bot.t < bot.dwellUntil) dwell = true;

  if (wps.length && goalIdx >= 0 && goalIdx < wps.length && !dwell) {
    const pathValid = bot.path.length > 0 && bot.pathIdx < bot.path.length &&
      bot.path.every((i) => i >= 0 && i < wps.length);
    let needPlan = false;
    if (teleported) needPlan = true;
    else if (!pathValid) {
      // Empty-path (unreachable goal) backoff: retry at most every 3 s so a
      // disconnected goal idles instead of replanning every tick.
      if (bot._emptyPathAt === null || bot.t - bot._emptyPathAt >= 3.0) needPlan = true;
    } else if (bot.pathGoalWp !== goalIdx) needPlan = true;
    if (needPlan) doPlan(bot, goalIdx);
  }

  // Advance along path; returns current target waypoint or null.
  let currentWp = null;
  let currentWpIdx = -1;
  let isFinalWp = false;
  if (wps.length && bot.path.length && bot.pathIdx < bot.path.length && !inCombat) {
    smoothing(bot, boxes);
    const idx = bot.path[bot.pathIdx];
    currentWp = wps[idx];
    currentWpIdx = idx;
    isFinalWp = bot.pathIdx === bot.path.length - 1;
    const hd = dist2d(bot.pos, currentWp);
    const arriveR = isFinalWp ? 0.6 : 0.9;
    let passed = false;
    if (hd < 2.0) {
      const dx = currentWp.x - pos.x, dz = currentWp.z - pos.z;
      const dl = Math.hypot(dx, dz) || 1;
      if (((dx / dl) * (vel.x || 0) + (dz / dl) * (vel.z || 0)) < 0) passed = true;
    }
    if ((hd < arriveR || passed) && bot.pathIdx < bot.path.length - 1) {
      bot.pathIdx += 1;
      noteVisited(bot, bot.path[bot.pathIdx]);
      bot.stuck.eventTimes = [];
      resetAnchor(bot);
      smoothing(bot, boxes);
      currentWpIdx = bot.path[bot.pathIdx];
      currentWp = wps[currentWpIdx];
      isFinalWp = bot.pathIdx === bot.path.length - 1;
    } else if (hd < arriveR && isFinalWp) {
      arrivedFinal = true;
    }
    if (arrivedFinal) {
      if (bot.goalWpIndex === null || bot.goalWpIndex === undefined) {
        // Patrol: dwell, then pick a fresh goal.
        bot.dwellUntil = bot.t + 0.8;
        bot.path = [];
        pickPatrolGoal(bot);
      } else {
        bot.mode = 'idle';
      }
    }
  }

  // ---- movement decisions ----
  let mx = 0, mz = 0, jump = false, sprint = false;
  let crouch = false;
  let desiredYaw = bot.yaw;
  let moving = false;
  const flags = { brake: false, jump: false };

  if (inCombat && target) {
    bot.mode = 'combat';
    const tp = bot.lastSeenPos;
    const distT = dist2d(pos, tp);
    desiredYaw = trueYaw;
    turnToward(bot, desiredYaw, diff.turnRate, h);
    const yawA = trueYaw;
    const fwdA = { x: -Math.sin(yawA), z: -Math.cos(yawA) };
    const rightA = { x: Math.cos(yawA), z: -Math.sin(yawA) };
    const cbt = bot.combat;
    // Strafe flips (never while closer than 2 m).
    if (bot.t >= cbt.nextFlipAt && distT >= 2) {
      cbt.strafeDir *= -1;
      cbt.flips += 1;
      cbt.nextFlipAt = bot.t + diff.strafePeriod + (mulberry(bot) * 2 - 1) * diff.strafeJitter;
    }
    let desX, desZ;
    if (distT > 18) {
      desX = fwdA.x; desZ = fwdA.z;
      sprint = true;
    } else if (distT > 4) {
      desX = fwdA.x * 0.35 + rightA.x * cbt.strafeDir * 0.85;
      desZ = fwdA.z * 0.35 + rightA.z * cbt.strafeDir * 0.85;
    } else {
      desX = fwdA.x * -0.6 + rightA.x * cbt.strafeDir * 0.85;
      desZ = fwdA.z * -0.6 + rightA.z * cbt.strafeDir * 0.85;
    }
    const dl = Math.hypot(desX, desZ) || 1;
    const li = localInput(bot, desX / dl, desZ / dl);
    mx = li.mx; mz = li.mz;
    moving = true;

    // Combat jump-hop (grounded only, in range).
    if (bot.grounded && distT < 25 && bot.t >= cbt.nextJumpAt) {
      jump = true;
      cbt.nextJumpAt = bot.t + diff.jumpPeriod[0] + mulberry(bot) * (diff.jumpPeriod[1] - diff.jumpPeriod[0]);
    }
    // Burst state machine + aim-error sampling + burst crouch.
    if (bot.t >= cbt.nextBurstAt && bot.t >= cbt.burstUntil) {
      cbt.burstUntil = bot.t + diff.burstOn;
      cbt.nextBurstAt = cbt.burstUntil + diff.burstOff;
      cbt.aimErrYaw = (mulberry(bot) + mulberry(bot) - 1) * diff.maxAimErrRad;
      cbt.aimErrPitch = (mulberry(bot) + mulberry(bot) - 1) * diff.maxAimErrRad;
      if (bot.grounded && bot.t >= cbt.nextCrouchAt) {
        cbt.crouchUntil = bot.t + 0.35 + mulberry(bot) * 0.25;
        cbt.nextCrouchAt = bot.t + diff.crouchCooldown[0] + mulberry(bot) * (diff.crouchCooldown[1] - diff.crouchCooldown[0]);
      }
    }
    if (bot.t < cbt.crouchUntil && bot.grounded) crouch = true;
    // Slide-crouch once per approach in the 8–14 m band at speed.
    if (!crouch && bot.grounded && speed > 4.5 && distT >= 8 && distT <= 14 && bot.t >= cbt.nextSlideCrouchAt) {
      cbt.crouchUntil = Math.max(cbt.crouchUntil, bot.t + 0.45);
      cbt.nextSlideCrouchAt = bot.t + 4.0;
      crouch = true;
    }
  } else if (target && bot.lastSeenPos && bot.t - bot.lastSeenAt <= diff.loseMemorySec && !dwell) {
    // Memory pursuit: steer to last seen position (obstacle probe helps),
    // stop and drop the target on arrival. No fire without LOS.
    bot.mode = 'engage-move';
    const dx = bot.lastSeenPos.x - pos.x, dz = bot.lastSeenPos.z - pos.z;
    const dl = Math.hypot(dx, dz);
    if (dl < 1.0) {
      bot.targetId = null;
      bot.mode = 'idle';
    } else {
      let des = { x: dx / dl, z: dz / dl };
      des = obstacleCorrect(bot, boxes, des, flags);
      desiredYaw = yawTo(des.x, des.z);
      turnToward(bot, desiredYaw, diff.turnRate, h);
      const li = localInput(bot, des.x, des.z);
      mx = li.mx; mz = li.mz;
      sprint = dl > 6;
      moving = true;
      if (flags.jump && bot.grounded) jump = true;
      if (flags.brake) { mx = 0; mz = 0; }
    }
  } else if (currentWp && !dwell) {
    bot.mode = 'seek';
    const dx = currentWp.x - pos.x, dz = currentWp.z - pos.z;
    const dl = Math.hypot(dx, dz) || 1;
    let des = { x: dx / dl, z: dz / dl };
    des = obstacleCorrect(bot, boxes, des, flags);
    desiredYaw = yawTo(des.x, des.z);
    turnToward(bot, desiredYaw, diff.turnRate, h);
    let scale = 1;
    if (isFinalWp) scale = clamp(dl / 2.5, 0.25, 1);
    const li = localInput(bot, des.x, des.z, scale);
    mx = li.mx; mz = li.mz;
    moving = true;
    const finalDist = bot.path.length ? dist2d(pos, wps[bot.path[bot.path.length - 1]]) : dl;
    sprint = finalDist > 6 && !visibleCand;
    // Terrain hop toward a raised next waypoint.
    if (bot.grounded && currentWp.y - pos.y > 0.4 && dl < 2.2) jump = true;
    if (flags.jump && bot.grounded) jump = true;
    if (flags.brake) { mx = 0; mz = 0; }
  } else {
    bot.mode = 'idle';
    if (bot.t >= bot.dwellUntil) bot.dwellUntil = 0;
  }

  // ---- stuck detection + unstick ladder (seek only) ----
  const stk = bot.stuck;
  const inputMagPre = Math.hypot(mx, mz);
  if (bot.mode === 'seek' && inputMagPre > 0.3 && !arrivedFinal && !crouch && bot.t - stk.anchorT >= 0.6) {
    const disp = dist2d(bot.pos, stk.anchor);
    if (disp < 0.35) {
      stk.events += 1;
      stk.eventTimes.push(bot.t);
      const within = (sec) => stk.eventTimes.filter((t) => bot.t - t <= sec).length;
      const prev = stk.eventTimes.length >= 2 ? stk.eventTimes[stk.eventTimes.length - 2] : null;
      const sincePrev = prev !== null ? bot.t - prev : Infinity;
      if (within(6) >= 3) {
        stk.unstickKind = 'brake';
        stk.unstickUntil = bot.t + 0.5;
        stk.afterReverse = false;
      } else if (sincePrev < 2.0) {
        stk.unstickKind = 'l2rev';
        stk.unstickUntil = bot.t + 0.3;
        stk.afterReverse = true;
        stk.avoidSide = -stk.avoidSide;
      } else if (sincePrev < 4.0) {
        // L3: ban the current directed edge and force a replan.
        if (bot.path.length && bot.pathIdx > 0) {
          bot.bannedEdges.add(`${bot.path[bot.pathIdx - 1]}>${bot.path[bot.pathIdx]}`);
        }
        stk.unstickKind = 'l1';
        stk.unstickUntil = bot.t + 0.45;
        stk.afterReverse = false;
        bot.path = [];
        bot._emptyPathAt = null;
      } else {
        stk.unstickKind = 'l1';
        stk.unstickUntil = bot.t + 0.45;
        stk.afterReverse = false;
        const lastMx = bot.lastInput ? bot.lastInput.mx : 0;
        stk.avoidSide = lastMx < 0 ? 1 : (lastMx > 0 ? -1 : (mulberry(bot) < 0.5 ? 1 : -1));
      }
    }
    resetAnchor(bot);
  } else if (bot.mode === 'seek' && bot.t - stk.anchorT >= 0.6) {
    resetAnchor(bot);
  }

  if (stk.unstickKind && bot.t < stk.unstickUntil) {
    if (stk.unstickKind === 'l1') {
      mx = stk.avoidSide * 1.0; mz = 0.3;
    } else if (stk.unstickKind === 'l2rev') {
      mx = 0; mz = -0.8;
      if (bot.grounded) jump = true;
    } else if (stk.unstickKind === 'brake') {
      mx = 0; mz = 0;
    }
    moving = true;
  } else if (stk.unstickKind === 'l2rev' && stk.afterReverse) {
    stk.unstickKind = 'l1';
    stk.unstickUntil = bot.t + 0.45;
    stk.afterReverse = false;
    mx = stk.avoidSide * 1.0; mz = 0.3;
  } else if (stk.unstickKind) {
    stk.unstickKind = null;
  }

  // ---- fire + aim outputs ----
  const cbt = bot.combat;
  let fire = false;
  if (inCombat && visibleNow) {
    if (bot.t >= cbt.burstUntil && bot.t >= cbt.nextBurstAt) {
      // (burst start handled in combat movement; safety resample)
    }
    const inBurst = bot.t < cbt.burstUntil;
    const gateOk = Math.abs(angleDiff(trueYaw, bot.yaw)) <= diff.fireGateRad;
    fire = inBurst && gateOk;
    const jitYaw = (mulberry(bot) - 0.5) * diff.maxAimErrRad * 0.33;
    const jitPitch = (mulberry(bot) - 0.5) * diff.maxAimErrRad * 0.33;
    bot.aimYaw = trueYaw + cbt.aimErrYaw + jitYaw;
    bot.aimPitch = truePitch + cbt.aimErrPitch + jitPitch;
  } else {
    if (cbt.burstUntil > bot.t && !visibleNow) cbt.burstUntil = bot.t; // LOS loss aborts burst
    bot.aimYaw = inCombat ? trueYaw : bot.yaw;
    bot.aimPitch = inCombat ? truePitch : 0;
  }
  bot.fire = !!fire;
  bot.aimPoint = aimPoint;
  bot.aimTargetId = target ? target.id : null;

  // Crouch output only while grounded/sliding (never crouch in the air);
  // the sim's ground sprint->crouch slide trigger consumes the edge.
  if (crouch && !bot.grounded && !self.sliding) crouch = false;

  const inp = {
    mx: clamp(mx, -1, 1),
    mz: clamp(mz, -1, 1),
    jump: !!jump,
    crouch: !!crouch,
    sprint: !!sprint && !crouch,
    yaw: bot.yaw,
    pitch: bot.aimPitch,
    fire: bot.fire,
  };
  if (!moving && bot.mode !== 'combat') { inp.mx = 0; inp.mz = 0; }
  bot.lastInput = inp;
  bot.desiredWp = currentWp ? { x: currentWp.x, y: currentWp.y, z: currentWp.z } : null;
  return inp;
}

export default { createBot, botTick, planPath, DIFFICULTIES };
