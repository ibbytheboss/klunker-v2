// railgun-test.mjs — Klunker v2 v1.13 RAILGUN slice proof harness
// (lancer class + railgun semi weapon).
//   (a) sim-level: exact lancer/railgun tables; semi latch (one press = one
//       shot, hold through >2 rpm cycles does not refire, release required);
//       rpm-cycle gate on an early re-press (sim-precise — ws timing at
//       50ms inputs is too coarse for the gate edge, so the live phase only
//       asserts "no shot inside the cycle, shot after it"); empty-mag
//       auto-reload refills to 5 with reserve 25->20; falloffMult + sim
//       damage at 10m/65m; seeded RNG baselines pistol 3031308301 / rifle
//       1767636961 / shotgun 2775543513 unchanged, railgun baseline recorded.
//   (b) joins on Overpass: cls lancer -> welcome hp 85 weapon railgun ammo 5;
//       alias railgunner (and rail/railgun) behaves as lancer; snap rows
//       carry weapon railgun; unknown class still falls back to assault.
//   (c) live authoritative damage, LOS-gated on clear Overpass lanes:
//       70 body damage (100->30 + shooter hit event, tester alive), 140
//       headshot one-shot kill on assault, long-range falloff damage reduced
//       beyond 40m (~54 at ~78m), live semi latch + rpm gate, live reload.
//   (f) bot spot-check: fill-24 room welcome.players contains a lancer bot
//       row with weapon railgun (welcome-time assert).
//   (d) static audit: ui.js LANCER card, app.js UI2SIM + offline cycle,
//       server CLS_ALIAS + BOT_CLASSES, sim/bots byte-identical copies,
//       kgl.js/audio.js rifle fallthrough (no explicit railgun case),
//       VERSION bumped to 1.14.0 at parent integration.
// Gun Game ladder unchanged by design (railgun is class-only).
// Exit 0 = PASS, 1 = FAIL. Run: node railgun-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createPlayer, stepPlayer, tryShoot, falloffMult, CLASSES, WEAPONS } from './sim.js';
import { createBot, botTick } from './bots.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const ROOT = path.dirname(HERE);
const MAP = 'overpass'; // real shipped map with clear long lanes (gun-test pattern)
const STEP_MS = 50;
const EYE = 1.62;
const DT = 1 / 120;

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail += 1; failures.push(name); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
const approx = (a, b, tol) => Math.abs(a - b) <= tol;
async function waitFor(fn, timeoutMs = 10000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return true; await sleep(80); }
  console.log(`  (timeout waiting for ${label})`);
  return fn();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
async function waitHealth(port, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/health`, (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.once('error', () => resolve(false));
      req.setTimeout(1500, () => { req.destroy(); resolve(false); });
    });
    if (ok) return true;
    await sleep(150);
  }
  return false;
}
async function spawnServer(botTarget) {
  const port = await freePort();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-rail-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  const child = spawn(process.execPath, ['server.mjs'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const up = await waitHealth(port);
  return { child, port, base: `http://127.0.0.1:${port}`, url: `ws://127.0.0.1:${port}/`, up, log: () => log };
}
async function stopServer(srv) {
  if (!srv || !srv.child) return;
  try { srv.child.kill('SIGTERM'); } catch { /* gone */ }
  await Promise.race([new Promise((r) => srv.child.once('exit', r)), sleep(2500)]);
  try { srv.child.kill('SIGKILL'); } catch { /* gone */ }
}

// ---------------------------------------------------------------- clients --
class Client {
  constructor(url, name) {
    this.name = name; this.url = url;
    this.ws = null; this.welcome = null; this.id = null; this.team = undefined;
    this.seq = 0; this.lastSnapTick = 0; this.snaps = []; this.events = [];
    this.plan = null; this.timer = null; this.closed = false;
  }
  self() {
    if (!this.id) return null;
    const last = this.snaps[this.snaps.length - 1];
    return last ? (last.byId.get(this.id) || null) : null;
  }
  other(id) {
    const last = this.snaps[this.snaps.length - 1];
    return last ? (last.byId.get(id) || null) : null;
  }
  hitEventsTo(victimId) { return this.events.filter((e) => e.kind === 'hit' && e.victim === victimId); }
  async join(joinMsg) {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`${this.name}: open timeout`)), 8000);
      this.ws.once('open', () => { clearTimeout(to); resolve(); });
      this.ws.once('error', reject);
    });
    this.ws.on('message', (data) => {
      let m; try { m = JSON.parse(String(data)); } catch { return; }
      if (m.t === 'welcome') {
        this.welcome = m; this.id = m.id; this.team = m.team;
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])) });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])) });
        if (this.snaps.length > 2400) this.snaps.splice(0, this.snaps.length - 2400);
      } else if (m.t === 'event') {
        this.events.push(m);
      }
    });
    this.ws.send(JSON.stringify({ t: 'join', name: this.name, cls: 'assault', map: MAP, mode: 'ffa', ...joinMsg }));
    const t0 = Date.now();
    while (!this.welcome && Date.now() - t0 < 8000) await sleep(40);
    if (!this.welcome) throw new Error(`${this.name}: no welcome`);
    this.timer = setInterval(() => this.tick(), STEP_MS);
    return this.welcome;
  }
  tick() {
    if (this.closed || !this.ws || this.ws.readyState !== 1) return;
    const plan = this.plan ? this.plan(this) : null;
    const self = this.self();
    const inp = plan || { mx: 0, mz: 0, yaw: self ? self.yaw : 0, pitch: 0, fire: false, ads: false };
    this.ws.send(JSON.stringify({
      t: 'input', seq: this.seq++, mx: clamp(inp.mx || 0, -1, 1), mz: clamp(inp.mz || 0, -1, 1),
      jump: !!inp.jump, crouch: !!inp.crouch, sprint: !!inp.sprint, yaw: inp.yaw || 0, pitch: inp.pitch || 0,
      fire: !!inp.fire, ads: !!inp.ads, reload: !!inp.reload, dt: 0.05, tick: this.lastSnapTick,
    }));
  }
  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    try { this.ws && this.ws.close(); } catch { /* ignore */ }
  }
}

function aimAt(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const dy = to.y - (from.y + EYE);
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz) || 0.001) };
}
function distXZ(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
function distToPt(a, x, z) { return Math.hypot(a.x - x, a.z - z); }
function rayClear(from, to, boxes) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  const maxT = len - 0.3;
  for (const b of boxes || []) {
    const lo = { x: b.x, y: b.y, z: b.z };
    const hi = { x: b.x + (b.w ?? 1), y: b.y + (b.h ?? 1), z: b.z + (b.d ?? 1) };
    let tmin = 0, tmax = Infinity, ok = true;
    for (const ax of ['x', 'y', 'z']) {
      if (Math.abs(d[ax]) < 1e-9) { if (from[ax] < lo[ax] || from[ax] > hi[ax]) { ok = false; break; } }
      else {
        let t1 = (lo[ax] - from[ax]) / d[ax]; let t2 = (hi[ax] - from[ax]) / d[ax];
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) { ok = false; break; }
      }
    }
    if (ok && tmax >= 0 && tmin < maxT) return false;
  }
  return true;
}
function holdPlan(point) {
  return (c) => {
    const me = c.self();
    if (!me) return { mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false };
    const dx = point.x - me.x, dz = point.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.0) return { mx: 0, mz: 0, yaw: me.yaw, pitch: 0, fire: false };
    return { mx: 0, mz: 1, yaw: Math.atan2(-dx, -dz), pitch: 0, fire: false, sprint: d > 8 };
  };
}
// Drive to a fixed point with the domination/hardpoint anti-stuck pattern
// (progress watch + alternating strafe pulses) so cover boxes on the depot
// east-west lane do not stall the tester against a wall.
function driveToPlan(point, stopDist = 0.9) {
  // Grid-route driving (input-only): A* over a 0.5m XZ grid (solid boxes =
  // tops above 0.3m, inflated by the capsule radius), followed by pure
  // pursuit with replanning from the tester's live position whenever it
  // leaves the route or stops making progress in the world frame. (The
  // earlier node-steering versions stalled on Overpass: progress was
  // measured toward the current node, which a wall slide kept resetting.)
  const CELL = 0.5, INFLATE = 0.45;
  const st = { route: null, idx: 0, lastReplanAt: 0, anchorPos: null, anchorAt: 0, strafeUntil: 0, strafeDir: 1, stuckCount: 0 };
  function buildRoute(c) {
    const md = (c.welcome && c.welcome.mapDef) || {};
    const me = c.self();
    if (!me) return [{ x: point.x, z: point.z }];
    const boxes = (Array.isArray(md.boxes) ? md.boxes : []).filter((b) => (b.y || 0) + (b.h ?? 1) > 0.3 && (b.y || 0) >= -0.01);
    const cellBlocked = (x, z) => boxes.some((b) => x > b.x - INFLATE && x < b.x + (b.w ?? 1) + INFLATE && z > b.z - INFLATE && z < b.z + (b.d ?? 1) + INFLATE);
    const toCell = (pt) => [Math.round(pt.x / CELL), Math.round(pt.z / CELL)];
    const freeCellNear = (pt) => {
      const [cx, cz] = toCell(pt);
      if (!cellBlocked(cx * CELL, cz * CELL)) return [cx, cz];
      for (let r = 1; r <= 16; r++) {
        let best = null, bd = Infinity;
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = (cx + dx) * CELL, z = (cz + dz) * CELL;
          if (cellBlocked(x, z)) continue;
          const d = (x - pt.x) ** 2 + (z - pt.z) ** 2;
          if (d < bd) { bd = d; best = [cx + dx, cz + dz]; }
        }
        if (best) return best;
      }
      return [cx, cz];
    };
    const startC = freeCellNear(me), goalC = freeCellNear(point);
    const sKey = `${startC[0]},${startC[1]}`, gKey = `${goalC[0]},${goalC[1]}`;
    const minX = Math.min(startC[0], goalC[0]) - 16, maxX = Math.max(startC[0], goalC[0]) + 16;
    const minZ = Math.min(startC[1], goalC[1]) - 16, maxZ = Math.max(startC[1], goalC[1]) + 16;
    const heap = []; const push = (f, k) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const par = (i - 1) >> 1; if (heap[par][0] <= heap[i][0]) break; [heap[par], heap[i]] = [heap[i], heap[par]]; i = par; } };
    const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const gScore = new Map([[sKey, 0]]); const came = new Map(); const closed = new Set();
    const hCost = (cx, cz) => Math.hypot(cx - goalC[0], cz - goalC[1]) * CELL;
    push(hCost(startC[0], startC[1]), sKey);
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let found = false, guard = 0;
    while (heap.length && guard++ < 60000) {
      const [, cur] = pop();
      if (closed.has(cur)) continue;
      closed.add(cur);
      if (cur === gKey) { found = true; break; }
      const [cx, cz] = cur.split(',').map(Number);
      for (const [dx, dz] of DIRS) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) continue;
        if (cellBlocked(nx * CELL, nz * CELL)) continue;
        if (dx && dz && (cellBlocked((cx + dx) * CELL, cz * CELL) || cellBlocked(cx * CELL, (cz + dz) * CELL))) continue;
        const nk = `${nx},${nz}`;
        const ng = (gScore.get(cur) ?? Infinity) + Math.hypot(dx, dz) * CELL;
        if (ng < (gScore.get(nk) ?? Infinity)) { gScore.set(nk, ng); came.set(nk, cur); push(ng + hCost(nx, nz), nk); }
      }
    }
    if (!found && sKey !== gKey) return [{ x: point.x, z: point.z }];
    const cells = [];
    let cur = gKey; const seen = new Set();
    while (cur && !seen.has(cur)) { seen.add(cur); const [x, z] = cur.split(',').map(Number); cells.unshift({ x: x * CELL, z: z * CELL }); cur = came.get(cur); }
    cells.push({ x: point.x, z: point.z });
    return cells.length ? cells : [{ x: point.x, z: point.z }];
  }
  return (c) => {
    const me = c.self();
    if (!me) return { mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false };
    const now = Date.now();
    if (distToPt(me, point.x, point.z) <= stopDist) return { mx: 0, mz: 0, yaw: me.yaw, pitch: 0, fire: false };
    if (!st.route) { st.route = buildRoute(c); st.idx = 0; st.lastReplanAt = now; st.anchorPos = { x: me.x, z: me.z }; st.anchorAt = now; }
    // World-frame stuck detection: barely moved in 1.2s while driving.
    if (st.anchorPos && now - st.anchorAt > 1200) {
      const moved = Math.hypot(me.x - st.anchorPos.x, me.z - st.anchorPos.z);
      if (moved < 0.35) {
        st.stuckCount += 1;
        st.strafeUntil = now + 500; st.strafeDir *= -1;
        if (st.stuckCount >= 2) { st.route = buildRoute(c); st.idx = 0; st.stuckCount = 0; st.lastReplanAt = now; }
      } else st.stuckCount = 0;
      st.anchorPos = { x: me.x, z: me.z }; st.anchorAt = now;
    }
    if (now - st.lastReplanAt > 9000) { st.route = buildRoute(c); st.idx = 0; st.lastReplanAt = now; }
    const route = st.route;
    while (st.idx < route.length - 1 && distToPt(me, route[st.idx].x, route[st.idx].z) <= 1.1) st.idx += 1;
    if (st.idx > 0 && distToPt(me, route[st.idx].x, route[st.idx].z) > 4) {
      // Tester left the route (respawn/push): snap to the nearest upcoming
      // node, or replan if it is simply gone.
      let bi = st.idx, bd = Infinity;
      for (let i = st.idx; i < Math.min(route.length, st.idx + 80); i++) { const d = distToPt(me, route[i].x, route[i].z); if (d < bd) { bd = d; bi = i; } }
      if (bd <= 3) st.idx = bi;
      else { st.route = buildRoute(c); st.idx = 0; st.lastReplanAt = now; return driveToPlanTick(c, me, now); }
    }
    return driveToPlanTick(c, me, now);
    function driveToPlanTick(c2, me2, now2) {
      const rt = st.route;
      let target = rt[rt.length - 1];
      if (distToPt(me2, point.x, point.z) <= 2.5) target = { x: point.x, z: point.z };
      else {
        let acc = 0, prev = { x: me2.x, z: me2.z };
        for (let i = st.idx; i < rt.length; i++) {
          acc += Math.hypot(rt[i].x - prev.x, rt[i].z - prev.z);
          if (acc >= 1.8) { target = rt[i]; break; }
          prev = rt[i];
        }
      }
      const dx = target.x - me2.x, dz = target.z - me2.z;
      const d = Math.hypot(dx, dz);
      const strafing = now2 < st.strafeUntil;
      return { mx: strafing ? st.strafeDir * 0.9 : 0, mz: 1, yaw: Math.atan2(-dx, -dz), pitch: 0, fire: false, jump: strafing, sprint: d > 4 };
    }
  };
}
function drivePlan(targetId, stopDist, fire = null) {
  const st = { stuckSince: 0, lastDist: Infinity, strafeUntil: 0, strafeDir: 1, pulseAt: 0, pulses: 0, orbitDir: 1, blockedSince: 0 };
  return (c) => {
    const me = c.self(); const tgt = c.other(targetId);
    if (!me || !tgt) return { mx: 0, mz: 0, yaw: me ? me.yaw : 0, pitch: 0, fire: false };
    const d = distXZ(me, tgt);
    const aim = aimAt(me, { x: tgt.x, y: tgt.y + 1.0, z: tgt.z });
    const now = Date.now();
    const boxes = (c.welcome && c.welcome.mapDef && c.welcome.mapDef.boxes) || [];
    const eye = { x: me.x, y: me.y + EYE, z: me.z };
    const chest = { x: tgt.x, y: tgt.y + 1.0, z: tgt.z };
    const clear = rayClear(eye, chest, boxes);
    if (fire && fire.stats) { if (clear) fire.stats.clearFrames = (fire.stats.clearFrames || 0) + 1; else fire.stats.blockedFrames = (fire.stats.blockedFrames || 0) + 1; }
    if (d > stopDist) {
      if (d < st.lastDist - 0.3) { st.lastDist = d; st.stuckSince = now; }
      if (st.stuckSince && now - st.stuckSince > 1400) { st.strafeUntil = now + 700; st.strafeDir *= -1; st.stuckSince = now; }
      st.lastDist = Math.min(st.lastDist, d);
      const mx = now < st.strafeUntil ? st.strafeDir * 0.9 : 0;
      return { mx, mz: 1, yaw: aim.yaw, pitch: aim.pitch, fire: false, ads: false, sprint: d > 18 };
    }
    st.lastDist = d;
    let firing = false;
    if (fire && st.pulses < fire.pulses) {
      if (now >= st.pulseAt) {
        if (!fire.requireLOS || clear) {
          firing = true; st.pulses += 1; st.pulseAt = now + 550;
          if (fire.stats) fire.stats.clearShots = (fire.stats.clearShots || 0) + 1;
          if (fire.onPulseStart) fire.onPulseStart(st.pulses);
        } else { st.pulseAt = now + 150; if (fire.stats) fire.stats.blockedHolds = (fire.stats.blockedHolds || 0) + 1; }
      }
    }
    if (!clear && !firing) {
      if (!st.blockedSince) st.blockedSince = now;
      if (now - st.blockedSince > 2500) { st.orbitDir *= -1; st.blockedSince = now; }
      const holdMz = d < stopDist - 1 ? -0.35 : 0.15;
      return { mx: st.orbitDir, mz: holdMz, yaw: aim.yaw, pitch: aim.pitch, fire: false, ads: false, sprint: false };
    }
    st.blockedSince = 0;
    return { mx: 0, mz: 0, yaw: aim.yaw, pitch: aim.pitch, fire: firing, ads: firing, sprint: false };
  };
}
async function fireAt(shooter, victim, pulses, label) {
  let hpBefore = null;
  const stats = { clearShots: 0, blockedHolds: 0 };
  const hitsBefore = shooter.hitEventsTo(victim.id).length;
  const ammoBefore = (shooter.self() || {}).ammo;
  shooter.plan = drivePlan(victim.id, 12, { pulses, requireLOS: true, stats, onPulseStart: (n) => { if (n === 1) { const v = shooter.other(victim.id); hpBefore = v ? v.hp : null; } } });
  const arrived = await waitFor(() => { const s = shooter.self(); const v = shooter.other(victim.id); return s && v && distXZ(s, v) <= 13.5; }, 30000, `${label} reach`);
  check(`${label} shooter reached target`, arrived, `dist=${shooter.self() && shooter.other(victim.id) ? distXZ(shooter.self(), shooter.other(victim.id)).toFixed(1) : '?'}`);
  await waitFor(() => stats.clearShots >= pulses, 25000, `${label} clear-LOS pulses`);
  await sleep(1000);
  shooter.plan = null;
  const vSnap = shooter.other(victim.id); const sSnap = shooter.self();
  return {
    hpBefore, hpAfter: vSnap ? vSnap.hp : null,
    hits: shooter.hitEventsTo(victim.id).length - hitsBefore,
    ammoBefore, ammoAfter: sSnap ? sSnap.ammo : null,
    stats,
  };
}


async function driveToAndWait(client, point, label, timeoutMs = 60000) {
  client.plan = driveToPlan(point, 0.9);
  const ok = await waitFor(() => { const me = client.self(); return me && distToPt(me, point.x, point.z) <= 1.6; }, timeoutMs, label);
  return ok;
}


// Stationary railgun fire plan: hold position, aim at an offset on the
// victim, fire short presses spaced beyond the 45rpm cycle (1333ms) so the
// sim semi latch is cleared by a real release between presses. LOS-gated on
// the aim ray vs welcome.mapDef boxes; clearShots counts gated presses.
function railAimPlan(targetId, { aimOff = 1.0, pulses = 1, spacingMs = 1700, stats = null, onPulseStart = null } = {}) {
  const st = { pulseAt: 0, pulses: 0, fireUntil: 0 };
  return (c) => {
    const me = c.self(); const tgt = c.other(targetId);
    if (!me || !tgt) return { mx: 0, mz: 0, yaw: me ? me.yaw : 0, pitch: 0, fire: false, ads: false };
    const aimPt = { x: tgt.x, y: tgt.y + aimOff, z: tgt.z };
    const aim = aimAt(me, aimPt);
    const boxes = (c.welcome && c.welcome.mapDef && c.welcome.mapDef.boxes) || [];
    const eye = { x: me.x, y: me.y + EYE, z: me.z };
    const clear = rayClear(eye, aimPt, boxes);
    if (stats) { if (clear) stats.clearFrames = (stats.clearFrames || 0) + 1; else stats.blockedFrames = (stats.blockedFrames || 0) + 1; }
    const now = Date.now();
    let firing = false;
    if (now < st.fireUntil) firing = true;
    else if (st.pulses < pulses && now >= st.pulseAt) {
      if (clear) {
        firing = true; st.pulses += 1; st.fireUntil = now + 150; st.pulseAt = now + spacingMs;
        if (stats) stats.clearShots = (stats.clearShots || 0) + 1;
        if (onPulseStart) onPulseStart(st.pulses);
      } else st.pulseAt = now + 200;
    }
    return { mx: 0, mz: 0, yaw: aim.yaw, pitch: aim.pitch, fire: firing, ads: true, sprint: false };
  };
}
function holdFirePlan(pitch = 0.6) {
  return () => ({ mx: 0, mz: 0, yaw: 0, pitch, fire: true, ads: true, sprint: false });
}
function pulsePressPlan(spacingMs = 1700, holdMs = 150) {
  const st = { nextAt: 0, fireUntil: 0 };
  return () => {
    const now = Date.now();
    let firing = false;
    if (now < st.fireUntil) firing = true;
    else if (now >= st.nextAt) { firing = true; st.fireUntil = now + holdMs; st.nextAt = now + spacingMs; }
    return { mx: 0, mz: 0, yaw: 0, pitch: 0.6, fire: firing, ads: true, sprint: false };
  };
}


// ------------------------------------------------------------------- sim --
function driveWindows(p, windows, tEnd) {
  const shots = [];
  let t = 0;
  while (t < tEnd) {
    const fire = windows.some(([a, b]) => t >= a && t < b);
    stepPlayer(p, { mx: 0, mz: 0, fire, ads: true, now: t }, DT, []);
    if (fire) {
      const ev = tryShoot(p, [], [p], t);
      if (ev && ev[0] && ev[0].type === 'shot') shots.push({ t, ammoAfter: ev[0].ammoAfter });
    }
    t += DT;
  }
  return shots;
}
function driveSegments(p, pattern) {
  const shots = [];
  let t = 0;
  for (const [fire, dur] of pattern) {
    const steps = Math.round(dur / DT);
    for (let i = 0; i < steps; i++) {
      stepPlayer(p, { mx: 0, mz: 0, fire, ads: false, now: t }, DT, []);
      if (fire) {
        const ev = tryShoot(p, [], [p], t);
        if (ev && ev[0] && ev[0].type === 'shot') shots.push({ t: +t.toFixed(4), ammoAfter: ev[0].ammoAfter, pellets: ev[0].pellets.length });
      }
      t += DT;
    }
  }
  return shots;
}

function phaseSim() {
  console.log('\n[Phase A] sim lancer/railgun semantics + RNG baselines');
  const cd = CLASSES.lancer, wp = WEAPONS.railgun, sn = WEAPONS.sniper;
  check('A0 lancer+railgun tables match spec (sniper reload/spread mirror)',
    !!cd && cd.name === 'Lancer' && cd.hp === 85 && cd.weapon === 'railgun' && cd.runSpeed === 7.7 && cd.sprintSpeed === 9.1 && cd.crouchSpeed === 3.2 && cd.jumpVel === 8.0 && cd.airCapSpeed === 3.0 && cd.groundAccel === 16 && cd.airAccel === 11 && cd.hardCap === 14.0 && cd.slideBoost === 1.9 && cd.slideFriction === 0.85 && cd.slideMinSpeed === 7.4
    && !!wp && wp.id === 'railgun' && wp.name === 'Railgun' && wp.damage === 70 && wp.pellets === 1 && wp.mode === 'semi' && wp.rpm === 45 && wp.magSize === 5 && wp.reserveAmmo === 25 && wp.reloadMs === 2800 && wp.reloadMs === sn.reloadMs && wp.falloffStart === 40 && wp.falloffEnd === 90 && wp.falloffMinMult === 0.7 && wp.maxRange === 200
    && wp.spreadBaseDeg === sn.spreadBaseDeg && wp.spreadMaxDeg === sn.spreadMaxDeg && wp.bloomPerShotDeg === sn.bloomPerShotDeg && wp.spreadRecoveryDegPerSec === sn.spreadRecoveryDegPerSec && wp.recoilPerShotDeg === sn.recoilPerShotDeg && wp.recoilCapDeg === sn.recoilCapDeg && wp.recoilTauSec === sn.recoilTauSec && wp.adsFovDeg === sn.adsFovDeg && wp.adsSensFactor === sn.adsSensFactor && wp.adsSpreadMult === sn.adsSpreadMult && wp.moveSpreadMult === sn.moveSpreadMult && wp.sightTimeMs === sn.sightTimeMs && wp.swapMs === sn.swapMs,
    `lancer hp=${cd && cd.hp} railgun dmg=${wp && wp.damage} mag=${wp && wp.magSize} reserve=${wp && wp.reserveAmmo} reloadMs=${wp && wp.reloadMs}`);

  const p1 = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'r1', name: 'Rail1', seed: 777 });
  check('A1 createPlayer lancer: hp85 railgun ammo5 reserve25',
    p1.hp === 85 && p1.maxHp === 85 && p1.weaponId === 'railgun' && p1.ammoInMag === 5 && p1.reserveAmmo === 25,
    `hp=${p1.hp} weapon=${p1.weaponId} ammo=${p1.ammoInMag}`);

  const hold = driveWindows(p1, [[0, 4.0]], 4.0);
  check('A2 one press held 4s (>2 rpm cycles of 1.333s) = exactly 1 shot, ammo 5->4, latched',
    hold.length === 1 && hold[0].ammoAfter === 4 && p1.ammoInMag === 4 && p1._semiLatch === true,
    `shots=${hold.map((s) => s.t.toFixed(3)).join(',')} ammo=${p1.ammoInMag}`);

  const p3 = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'r3', name: 'Rail3', seed: 777 });
  const reps = driveWindows(p3, [[0, 0.2], [1.6, 1.8], [3.2, 3.4]], 3.6);
  check('A3 release + re-press after cycle fires again (3 presses = 3 shots, ammo 2)',
    reps.length === 3 && p3.ammoInMag === 2, `shots=${reps.map((s) => s.t.toFixed(3)).join(',')} ammo=${p3.ammoInMag}`);

  const p4 = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'r4', name: 'Rail4', seed: 777 });
  const early = driveWindows(p4, [[0, 0.2], [0.5, 0.7], [1.5, 1.7]], 2.0);
  check('A4 rpm gate: re-press at 0.5s (inside 1.333s cycle) does not fire early; next shot >=1.5s',
    early.length === 2 && !early.some((s) => s.t > 0.2 && s.t < 1.4) && early[1].t >= 1.49,
    `shots=${early.map((s) => s.t.toFixed(3)).join(',')}`);

  const p5 = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'r5', name: 'Rail5', seed: 777 });
  const rel = driveWindows(p5, [[0, 0.2], [1.4, 1.6], [2.8, 3.0], [4.2, 4.4], [5.6, 5.8], [9.0, 9.2]], 10.0);
  check('A5 empty mag (5 shots) auto-reloads to 5, reserve 25->20, fires again after reload',
    rel.length === 6 && p5.ammoInMag === 4 && p5.reserveAmmo === 20 && p5.reloading === false,
    `shots=${rel.length} ammo=${p5.ammoInMag} reserve=${p5.reserveAmmo}`);

  const p6 = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'r6', name: 'Rail6', seed: 1 });
  p6.ammoInMag = 0; p6.triggerHeld = true;
  const ev6 = tryShoot(p6, [], [p6], 0);
  check('A6 empty trigger does nothing (rejected empty, auto-reload starts, no round consumed)',
    ev6[0].type === 'rejected' && ev6[0].reason === 'empty' && p6.ammoInMag === 0 && p6.reloading === true,
    `ev=${ev6[0].reason} reloading=${p6.reloading}`);

  check('A7 falloffMult: 1.0 at <=40m, 0.85 at 65m, 0.7 at >=90m',
    approx(falloffMult(WEAPONS.railgun, 10), 1, 0.001) && approx(falloffMult(WEAPONS.railgun, 40), 1, 0.001)
    && approx(falloffMult(WEAPONS.railgun, 65), 0.85, 0.001) && approx(falloffMult(WEAPONS.railgun, 90), 0.7, 0.001)
    && approx(falloffMult(WEAPONS.railgun, 150), 0.7, 0.001),
    `m65=${falloffMult(WEAPONS.railgun, 65)} m90=${falloffMult(WEAPONS.railgun, 90)}`);

  const mkDmgProbe = (dist) => {
    const sh = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'sh', name: 'Sh', seed: 7 });
    const vc = createPlayer({ x: 0, y: 0, z: -dist, yaw: Math.PI }, 'assault', { id: 'vc', name: 'Vc', seed: 9 });
    const pitch = Math.atan2(1.0 - EYE, dist);
    stepPlayer(sh, { mx: 0, mz: 0, fire: true, ads: true, pitch, now: 0 }, DT, []);
    const ev = tryShoot(sh, [], [sh, vc], 0);
    const pel = ev && ev[0] && ev[0].pellets ? ev[0].pellets.find((x) => x.type === 'hit') : null;
    return pel;
  };
  const pel10 = mkDmgProbe(10);
  check('A8 sim torso hit at 10m deals exactly 70 (no falloff, no headshot)',
    !!pel10 && pel10.damage === 70 && pel10.headshot === false, `pel=${JSON.stringify(pel10 && { damage: pel10.damage, headshot: pel10.headshot, dist: pel10.dist })}`);
  const pel65 = mkDmgProbe(65);
  check('A9 sim torso hit at 65m deals ~59.5 (70 x 0.85 falloff)',
    !!pel65 && approx(pel65.damage, 59.5, 2) && pel65.headshot === false, `pel=${JSON.stringify(pel65 && { damage: pel65.damage, headshot: pel65.headshot, dist: pel65.dist })}`);

  // Seeded baselines (burst-test A10-A12 patterns, seed 12345). Adding the
  // railgun table entry must not disturb other weapons' rngState end-states.
  const semi = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'duelist', { id: 'probe', name: 'Probe', seed: 12345 });
  const semiShots = driveSegments(semi, [[true, 0.5], [false, 0.5], [true, 0.5]]);
  check('A10 pistol baseline unchanged (2 shots, ammo 10, rngState 3031308301)',
    semiShots.length === 2 && semi.ammoInMag === 10 && semi.rngState === 3031308301, `rng=${semi.rngState}`);
  const auto = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'assault', { id: 'probe', name: 'Probe', seed: 12345 });
  const autoShots = driveSegments(auto, [[true, 0.35]]);
  check('A11 rifle baseline unchanged (4 shots, ammo 26, rngState 1767636961)',
    autoShots.length === 4 && auto.ammoInMag === 26 && auto.rngState === 1767636961, `rng=${auto.rngState}`);
  const sg = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'breacher', { id: 'probe', name: 'Probe', seed: 12345 });
  const sgShots = driveSegments(sg, [[true, 0.5], [false, 0.5], [true, 0.3]]);
  check('A12 shotgun baseline unchanged (2 shots x 8 pellets, ammo 4, rngState 2775543513)',
    sgShots.length === 2 && sgShots.every((s) => s.pellets === 8) && sg.ammoInMag === 4 && sg.rngState === 2775543513, `rng=${sg.rngState}`);
  const rg = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'lancer', { id: 'probe', name: 'Probe', seed: 12345 });
  const rgShots = driveSegments(rg, [[true, 0.5], [false, 0.5], [true, 0.5]]);
  check('A13 railgun baseline recorded (seed 12345, 2 shots, ammo 3, rngState 3031308301)',
    rgShots.length === 2 && rg.ammoInMag === 3 && rg.rngState === 3031308301, `shots=${rgShots.length} rng=${rg.rngState}`);
}

// ------------------------------------------------------------ live phases --
async function stageAt(c, x, z, label) {
  c.plan = driveToPlan({ x, z }, 0.9);
  const ok = await waitFor(() => { const me = c.self(); return me && Math.hypot(me.x - x, me.z - z) <= 1.6; }, 60000, label);
  c.plan = null;
  await sleep(500);
  return ok;
}

async function phaseLive() {
  console.log('\n[Phase B+C] joins + live railgun damage/latch/reload (Overpass, BOT_FILL_TARGET=0)');
  const srv = await spawnServer(0);
  check('B0 server up (BOT_FILL_TARGET=0)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  const mk = async (name, msg) => { const c = new Client(srv.url, name); clients.push(c); await c.join(msg); return c; };
  try {
    const s = await mk('RailS', { cls: 'lancer' });
    check('B1 join cls=lancer -> welcome hp/maxHp 85, weapon railgun, snap ammo 5 + weapon railgun',
      s.welcome.cls === 'lancer' && s.welcome.weapon === 'railgun' && s.welcome.hp === 85 && s.welcome.maxHp === 85
      && (s.self() || {}).weapon === 'railgun' && (s.self() || {}).ammo === 5 && (s.self() || {}).hp === 85,
      `cls=${s.welcome.cls} weapon=${s.welcome.weapon} hp=${s.welcome.hp} ammo=${(s.self() || {}).ammo}`);
    const a = await mk('RailAlias', { cls: 'railgunner' });
    check('B2 alias cls=railgunner behaves as lancer (hp 85, railgun, ammo 5)',
      a.welcome.weapon === 'railgun' && a.welcome.hp === 85 && a.welcome.maxHp === 85 && (a.self() || {}).ammo === 5,
      `weapon=${a.welcome.weapon} hp=${a.welcome.hp} cls-welcome=${a.welcome.cls}`);
    a.close();
    const a2 = await mk('RailAlias2', { cls: 'rail' });
    const a3 = await mk('RailAlias3', { cls: 'railgun' });
    check('B3 aliases rail + railgun -> lancer (hp 85, railgun)',
      a2.welcome.weapon === 'railgun' && a2.welcome.hp === 85 && a3.welcome.weapon === 'railgun' && a3.welcome.hp === 85,
      `rail=${a2.welcome.weapon}/${a2.welcome.hp} railgun=${a3.welcome.weapon}/${a3.welcome.hp}`);
    a2.close(); a3.close();
    const u = await mk('RailUnknown', { cls: 'nosuchclass' });
    check('B4 unknown class still falls back to assault/rifle hp100',
      u.welcome.weapon === 'rifle' && u.welcome.hp === 100 && u.welcome.maxHp === 100,
      `weapon=${u.welcome.weapon} hp=${u.welcome.hp}`);
    u.close();
    await sleep(300);

    // --- C: body damage 70 at close range (clear lane (-38,-26)->(-32,-26), 6m)
    const v = await mk('RailVictim', { cls: 'assault' });
    const stagedV = await stageAt(v, -32, -26, 'C stage victim');
    const stagedS = await stageAt(s, -38, -26, 'C stage shooter');
    const statsB = { clearShots: 0, clearFrames: 0, blockedFrames: 0 };
    const hitsB0 = s.hitEventsTo(v.id).length;
    const hpB0 = (s.other(v.id) || {}).hp;
    const ammoB0 = (s.self() || {}).ammo;
    s.plan = railAimPlan(v.id, { aimOff: 1.0, pulses: 3, stats: statsB });
    await waitFor(() => s.hitEventsTo(v.id).length > hitsB0, 20000, 'C body hit event');
    await sleep(800);
    s.plan = null;
    const hitEvB = s.hitEventsTo(v.id).slice(hitsB0);
    const vSnapB = s.other(v.id); const sSnapB = s.self();
    check('C1 body hit: tester-owned 70-damage hit event + victim 100->30, ammo consumed, staged on clear LOS',
      stagedV && stagedS && hitEvB.length >= 1 && hitEvB[0].dmg === 70 && hitEvB[0].head === false
      && hpB0 === 100 && vSnapB && vSnapB.hp === 30 && ammoB0 === 5 && sSnapB && sSnapB.ammo < ammoB0 && statsB.clearShots >= 1,
      `stagedV=${stagedV} stagedS=${stagedS} hits=${hitEvB.map((e) => e.dmg).join(',')} hp ${hpB0}->${vSnapB && vSnapB.hp} ammo ${ammoB0}->${sSnapB && sSnapB.ammo} clearShots=${statsB.clearShots}`);

    // --- C: headshot 140 one-shot kill on assault (lane (28,-24)->(34,-24), 6m)
    const h = await mk('RailHead', { cls: 'assault' });
    const stagedH = await stageAt(h, 34, -24, 'C stage head victim');
    const stagedS2 = await stageAt(s, 28, -24, 'C stage head shooter');
    const killsBefore = s.events.filter((e) => e.kind === 'kill' && e.killer === s.id && e.victim === h.id).length;
    const statsH = { clearShots: 0, clearFrames: 0, blockedFrames: 0 };
    s.plan = railAimPlan(h.id, { aimOff: 1.62, pulses: 3, stats: statsH });
    await waitFor(() => s.events.some((e) => e.kind === 'kill' && e.killer === s.id && e.victim === h.id), 25000, 'C headshot kill');
    await sleep(800);
    s.plan = null;
    const killEv = s.events.find((e) => e.kind === 'kill' && e.killer === s.id && e.victim === h.id);
    const hSnap = s.other(h.id); const sSnapH = s.self();
    check('C2 headshot: 140 one-shot kill on assault (kill event head=true weapon railgun, victim hp 0)',
      stagedH && stagedS2 && !!killEv && killEv.head === true && killEv.weapon === 'railgun'
      && killsBefore === 0 && hSnap && hSnap.hp === 0 && hSnap.alive === false && statsH.clearShots >= 1,
      `kill=${JSON.stringify(killEv && { weapon: killEv.weapon, head: killEv.head })} victim=${JSON.stringify(hSnap && { hp: hSnap.hp, alive: hSnap.alive })} clearShots=${statsH.clearShots}`);
    check('C3 tester alive after damage exchanges', !!(sSnapH && sSnapH.alive && sSnapH.hp > 0), `shooter=${JSON.stringify(sSnapH && { hp: sSnapH.hp, alive: sSnapH.alive, ammo: sSnapH.ammo })}`);

    // --- C: falloff at ~78m (lane spawn0 (-36,-24) -> spawn7 (32,14), clear)
    const f = await mk('RailFar', { cls: 'assault' });
    const stagedF = await stageAt(f, 32, 14, 'C stage far victim');
    const stagedS3 = await stageAt(s, -36, -24, 'C stage far shooter');
    const hitsF0 = s.hitEventsTo(f.id).length;
    const hpF0 = (s.other(f.id) || {}).hp;
    const statsF = { clearShots: 0, clearFrames: 0, blockedFrames: 0 };
    s.plan = railAimPlan(f.id, { aimOff: 1.0, pulses: 3, stats: statsF });
    await waitFor(() => s.hitEventsTo(f.id).length > hitsF0, 30000, 'C falloff hit event');
    await sleep(800);
    s.plan = null;
    const hitEvF = s.hitEventsTo(f.id).slice(hitsF0);
    const fSnap = s.other(f.id);
    const dF = hitEvF.length ? hitEvF[0].dmg : null;
    const distF = hitEvF.length ? hitEvF[0].dist : null;
    check('C4 falloff: hit beyond 40m deals reduced damage (~54 at ~78m, < 70 close-range, > 0)',
      stagedF && stagedS3 && dF !== null && dF < 70 && dF >= 45 && dF <= 62 && distF > 60 && statsF.clearShots >= 1
      && fSnap && hpF0 === 100 && fSnap.hp === 100 - dF,
      `hits=${hitEvF.map((e) => `${e.dmg}@${e.dist}m`).join(',')} hp ${hpF0}->${fSnap && fSnap.hp} clearShots=${statsF.clearShots}`);
    h.close(); f.close(); v.close();
    await sleep(300);

    // --- C: live semi latch + rpm gate + reload on a fresh lancer client
    const r = await mk('RailLatch', { cls: 'lancer' });
    r.plan = holdFirePlan(0.6);
    const to4 = await waitFor(() => (r.self() || {}).ammo === 4, 8000, 'latch first shot');
    await sleep(4000); // held through >2 cycles (1.333s each): must stay latched at 4
    const heldAmmo = (r.self() || {}).ammo;
    check('C5 live held trigger fires exactly once and latches (ammo 5->4, still 4 after 4s hold)',
      to4 && heldAmmo === 4, `ammoAfterHold=${heldAmmo}`);
    r.plan = null;
    await sleep(700);
    r.plan = holdFirePlan(0.6);
    const to3 = await waitFor(() => (r.self() || {}).ammo === 3, 8000, 'latch second shot');
    r.plan = null;
    check('C6 live release + re-press fires again (ammo 4->3)', to3, `ammo=${(r.self() || {}).ammo}`);
    // RPM gate (coarse live version): release briefly, press again well
    // inside the 1333ms cycle and hold — no shot before the cycle elapses,
    // shot once it does. Precise edge is sim-proved in A4.
    await sleep(300);
    r.plan = holdFirePlan(0.6);
    await sleep(800);
    const earlyAmmo = (r.self() || {}).ammo;
    const to2 = await waitFor(() => (r.self() || {}).ammo === 2, 3000, 'rpm-gated shot');
    r.plan = null;
    check('C7 live rpm gate: early re-press does not fire inside cycle, fires after (ammo 3 -> 2)',
      earlyAmmo === 3 && to2, `ammoInsideCycle=${earlyAmmo} ammo=${(r.self() || {}).ammo}`);
    // Empty the mag with spaced presses (ammo 2 -> 1 -> 0, auto-reload), then
    // ammo must refill to 5. Sim A5 proves reserve 25->20.
    await sleep(400);
    r.plan = pulsePressPlan(1700, 150);
    const toEmpty = await waitFor(() => { const sn2 = r.self(); return sn2 && (sn2.ammo === 0 || sn2.reloading === true); }, 12000, 'mag emptied');
    r.plan = null;
    const sawReloading = r.snaps.some((sn2) => (sn2.byId.get(r.id) || {}).reloading === true);
    const toFull = await waitFor(() => (r.self() || {}).ammo === 5, 10000, 'reload refill to 5');
    check('C8 live reload: emptied mag refills to 5 (auto-reload 2800ms; reserve decrement sim-proved in A5)',
      toEmpty && toFull && (r.self() || {}).ammo === 5,
      `toEmpty=${toEmpty} sawReloading=${sawReloading} ammo=${(r.self() || {}).ammo}`);
    r.close();
  } finally {
    clients.forEach((x) => x.close());
    await stopServer(srv);
  }
}

async function phaseBots() {
  console.log('\n[Phase E] lancer bot in fill-24 room (welcome-time assert)');
  const srv = await spawnServer(24);
  check('E0 server up (BOT_FILL_TARGET=24)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const c = new Client(srv.url, 'RailWitness');
  try {
    const w = await c.join({ cls: 'assault' });
    const rows = Array.isArray(w.players) ? w.players : [];
    const lancerBots = rows.filter((p) => p.bot && p.cls === 'lancer');
    check('E1 welcome.players contains a lancer bot with weapon railgun ammo 5',
      lancerBots.length >= 1 && lancerBots.every((p) => p.weapon === 'railgun' && p.ammo === 5 && p.maxHp === 85),
      `lancerBots=${JSON.stringify(lancerBots.map((p) => ({ cls: p.cls, weapon: p.weapon, ammo: p.ammo, maxHp: p.maxHp })))} total=${rows.length}`);
  } finally {
    c.close();
    await stopServer(srv);
  }
}

function phaseStatic() {
  console.log('\n[Phase D] static audit');
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const ui = read('ui.js'), app = read('app.js'), srv = read('server/server.mjs');
  const kgl = read('kgl.js'), audio = read('audio.js');
  check('D1 ui.js LANCER card (id lancer, name LANCER, weapon RAILGUN, glass-cannon blurb)',
    ui.includes("id: 'lancer'") && ui.includes('LANCER') && ui.includes("weapon: 'RAILGUN'") && ui.includes('70-damage rail'));
  check('D2 app.js UI2SIM maps lancer + railgun -> lancer',
    app.includes("lancer:'lancer'") && app.includes("railgun:'lancer'"));
  check('D3 app.js offline bot cycle includes lancer (8-class cycle)',
    app.includes("'warden','lancer'") && app.includes('[i%8]'));
  check('D4 server CLS_ALIAS maps lancer canonical + railgunner/rail/railgun -> lancer',
    srv.includes("lancer: 'lancer'") && srv.includes("railgunner: 'lancer'") && srv.includes("rail: 'lancer'") && srv.includes("railgun: 'lancer'"));
  check('D5 server BOT_CLASSES includes lancer (8 classes)',
    /const BOT_CLASSES = \['assault', 'smg', 'scout', 'breacher', 'support', 'duelist', 'warden', 'lancer'\]/.test(srv));
  const simA = fs.readFileSync(path.join(ROOT, 'sim.js'));
  const simB = fs.readFileSync(path.join(ROOT, 'server/sim.js'));
  check('D6 sim.js copies byte-identical', simA.equals(simB), `${simA.length}B`);
  const botsA = fs.readFileSync(path.join(ROOT, 'bots.js'));
  const botsB = fs.readFileSync(path.join(ROOT, 'server/bots.js'));
  check('D7 bots.js copies byte-identical, no CLS_ALIAS/BOT_CLASSES in bots (server-only tables)',
    botsA.equals(botsB) && !botsA.toString().includes('CLS_ALIAS') && !botsA.toString().includes('BOT_CLASSES'),
    `${botsA.length}B`);
  check('D8 kgl.js rifle default branch covers railgun (no explicit railgun case)',
    kgl.includes('// rifle (default)') && !kgl.includes('railgun'));
  check('D9 audio.js rifle fallback covers railgun (no explicit railgun case)',
    audio.includes('unknown ids fall back to rifle') && !audio.includes('railgun'));
  const pkg = JSON.parse(read('server/package.json'));
  check('D10 VERSION at 1.14.0 after parent integration bump',
    srv.includes('klunker-v2-server/1.14.0') && pkg.version === '1.14.0', `package=${pkg.version}`);
}

async function main() {
  console.log('railgun-test — lancer/railgun slice proof');
  phaseSim();
  await phaseLive();
  await phaseBots();
  phaseStatic();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('railgun-test crashed:', e && e.stack || e); process.exit(1); });
