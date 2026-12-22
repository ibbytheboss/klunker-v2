// ctf-test.mjs — Klunker v2 CAPTURE THE FLAG proof harness.
// Spawns server.mjs locally (BOT_FILL_TARGET=0, scripted humans only) and
// drives real ws clients with input-only movement, on the domination /
// hardpoint / progression harness patterns:
//   (a) join ctf: welcome.mode ctf, team assigned, ctf payload (distinct
//       bases r=6 matching the independent westmost/eastmost-spawn
//       derivation from welcome.mapDef, both flags home, scores 0), dom
//       null + snap hp null; FFA/domination ctf-null spot-checks; 'capture'
//       alias normalises to ctf.
//   (b) pickup+drop: enemy tester drives onto the enemy flag (carried,
//       carrierId=self); an opponent tester shoots the carrier dead (gated
//       clear LOS + ammo, carrier death observed) -> flag dropped near the
//       death position; an owner tester touches it -> returned home.
//   (c) capture: fresh pickup, carrier drives home while own flag is home
//       -> score +1, enemy flag reset home, exactly one ctf_capture.
//   (d) blocked capture: carrier waits inside own base while the carrier's
//       own flag is carried by an enemy -> no score, no capture event.
//   (e) win exactly once + freeze + credit (KLUNKER_CTF_WIN=1 seam,
//       signed-in winner/loser + a guest on the winning team, no firing so
//       no kill xp anywhere): one ctf_win, frozen scores/pickups after
//       further pickup attempts, winner wins=1 xp=+100 exactly once,
//       loser wins=0 xp delta 0, guest gets no career entry.
//   (f) FF-off spot check in ctf: friendly shots consume ammo with clear
//       LOS, 0 hit events, HP unchanged (team-test method).
// Exit 0 = PASS, 1 = FAIL. Run: node ctf-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const MAP = 'overpass'; // real shipped map (floor + waypoint links): the depot fallback has no floor, so testers fall to y=-10 and never satisfy the flag |dy|<=3 pickup gate — driving here uses waypoint routes (see driveToPlan)
const STEP_MS = 50;
const EYE = 1.62;

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail += 1; failures.push(name); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts });
  let body = null; try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}
function postJson(base, pathname, obj) {
  return fetchJson(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) });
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
async function spawnServer(botTarget, { ctfWin } = {}) {
  const port = await freePort();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-ctf-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  if (ctfWin !== undefined) env.KLUNKER_CTF_WIN = String(ctfWin); else delete env.KLUNKER_CTF_WIN;
  const child = spawn(process.execPath, ['server.mjs'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const up = await waitHealth(port);
  return { child, port, base: `http://127.0.0.1:${port}`, url: `ws://127.0.0.1:${port}/`, up, dbPath, log: () => log };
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
  ctf() { const l = this.snaps[this.snaps.length - 1]; return l ? l.ctf : null; }
  flag(team) { const c = this.ctf(); return c ? (c.flags[team] || null) : null; }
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), ctf: ('ctf' in m ? m.ctf : undefined), fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), ctf: ('ctf' in m ? m.ctf : undefined) });
        if (this.snaps.length > 2400) this.snaps.splice(0, this.snaps.length - 2400);
      } else if (m.t === 'event') {
        this.events.push(m);
      }
    });
    this.ws.send(JSON.stringify({ t: 'join', cls: 'assault', map: MAP, ...joinMsg }));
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
      jump: !!inp.jump, crouch: false, sprint: !!inp.sprint, yaw: inp.yaw || 0, pitch: inp.pitch || 0,
      fire: !!inp.fire, ads: !!inp.ads, reload: false, dt: 0.05, tick: this.lastSnapTick,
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
async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return true; await sleep(60); }
  console.log(`  (timeout waiting for ${label})`);
  return false;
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
async function pairOnFreshCtfServer(tag1, tag2, opts) {
  const srv = await spawnServer(0, opts);
  const clients = [];
  const c1 = new Client(srv.url, tag1); clients.push(c1);
  const w1 = await c1.join({ name: tag1, mode: 'ctf' });
  const T1 = w1.team;
  const c2 = new Client(srv.url, tag2); clients.push(c2);
  await c2.join({ name: tag2, mode: 'ctf', team: T1 }); // refused -> opposite team
  return { srv, clients, c1, c2, w1, T1, T2: T1 === 'red' ? 'blue' : 'red' };
}
function expectedBases(welcome) {
  const md = welcome.mapDef;
  const spawns = md.spawns, wps = md.waypoints;
  let wi = 0; spawns.forEach((s, i) => { if (s.x < spawns[wi].x) wi = i; });
  let ei = 0; spawns.forEach((s, i) => { if (s.x > spawns[ei].x) ei = i; });
  const ranked = (s) => wps.map((w, i) => ({ i, d: (w.x - s.x) ** 2 + (w.z - s.z) ** 2 })).sort((a, b) => (a.d - b.d) || (a.i - b.i)).map((e) => e.i);
  const redIdx = ranked(spawns[wi])[0];
  const blueIdx = ranked(spawns[ei]).find((i) => i !== redIdx);
  return { red: wps[redIdx], blue: wps[blueIdx] };
}
async function driveToAndWait(client, point, label, timeoutMs = 40000) {
  client.plan = driveToPlan(point, 0.9);
  const ok = await waitFor(() => { const me = client.self(); return me && distToPt(me, point.x, point.z) <= 1.6; }, timeoutMs, label);
  return ok;
}

// ------------------------------------------------------------------ phases --
async function phaseJoinAndFire() {
  console.log('\n[Phase Join/Fire] (a) ctf join payload + derivation + ffa/domination/alias spot-checks; (f) FF-off in ctf');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshCtfServer('CtfJoinR', 'CtfJoinB');
  check('A0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { clients.forEach((c) => c.close()); await stopServer(srv); return; }
  try {
    check('A1 teams opposite red/blue', (T1 === 'red' || T1 === 'blue') && c2.team === T2, `C1=${T1} C2=${c2.team}`);
    const cf0 = w1.ctf;
    check('A2 welcome.mode=ctf + team assigned', w1.mode === 'ctf' && (T1 === 'red' || T1 === 'blue'), `mode=${w1.mode} team=${T1}`);
    const exp = expectedBases(w1);
    check('A3 ctf payload: bases distinct r=6, both flags home at bases, scores 0, winner null',
      !!(cf0 && cf0.mode === 'ctf' && cf0.bases && cf0.bases.red.r === 6 && cf0.bases.blue.r === 6
        && distXZ(cf0.bases.red, cf0.bases.blue) > 6
        && cf0.flags.red.state === 'home' && cf0.flags.red.carrierId === null && cf0.flags.red.x === cf0.bases.red.x && cf0.flags.red.z === cf0.bases.red.z
        && cf0.flags.blue.state === 'home' && cf0.flags.blue.carrierId === null && cf0.flags.blue.x === cf0.bases.blue.x && cf0.flags.blue.z === cf0.bases.blue.z
        && cf0.scores.red === 0 && cf0.scores.blue === 0 && cf0.winner === null),
      JSON.stringify(cf0));
    check('A4 bases match independent westmost/eastmost-spawn derivation; snapped onto waypoints',
      !!(cf0 && Math.abs(cf0.bases.red.x - exp.red.x) < 0.01 && Math.abs(cf0.bases.red.z - exp.red.z) < 0.01
        && Math.abs(cf0.bases.blue.x - exp.blue.x) < 0.01 && Math.abs(cf0.bases.blue.z - exp.blue.z) < 0.01
        && (w1.mapDef.waypoints || []).some((w) => w.x === cf0.bases.red.x && w.z === cf0.bases.red.z)
        && (w1.mapDef.waypoints || []).some((w) => w.x === cf0.bases.blue.x && w.z === cf0.bases.blue.z)),
      `exp red=(${exp.red.x},${exp.red.z}) blue=(${exp.blue.x},${exp.blue.z}) got=${JSON.stringify(cf0 && cf0.bases)}`);
    check('A5 dom pure null + welcome hp stays numeric health in ctf', w1.dom === null && typeof w1.hp === 'number', `dom=${JSON.stringify(w1.dom)} hp=${JSON.stringify(w1.hp)}`);
    await waitFor(() => c1.snaps.length > 15, 6000, 'ctf snaps');
    const badSnaps = c1.snaps.filter((s) => !s.fromWelcome && !(s.ctf && s.ctf.mode === 'ctf' && s.ctf.bases && s.ctf.flags && s.dom === null && s.hp === null)).length;
    check('A6 every snap carries ctf + dom:null + hp:null', badSnaps === 0, `snaps=${c1.snaps.length} bad=${badSnaps}`);

    const alias = new Client(srv.url, 'CtfAlias'); clients.push(alias);
    const wa = await alias.join({ name: 'CtfAlias', mode: 'capture' });
    check('A7 alias capture normalises to ctf (welcome.mode + ctf present, dom null)', wa.mode === 'ctf' && !!(wa.ctf && wa.ctf.mode === 'ctf') && wa.dom === null && (wa.team === 'red' || wa.team === 'blue'), `mode=${wa.mode} team=${wa.team}`);

    const f1 = new Client(srv.url, 'CtfSpotFfa'); clients.push(f1);
    const wf1 = await f1.join({ name: 'CtfSpotFfa', mode: 'ffa' });
    await waitFor(() => f1.snaps.length > 8, 6000, 'ffa snaps');
    const fBad = f1.snaps.filter((x) => !x.fromWelcome && x.ctf !== null).length;
    check('A8 ffa regression: ctf null on welcome + every snap', wf1.ctf === null && fBad === 0, `welcomeCtf=${JSON.stringify(wf1.ctf)} badSnaps=${fBad}`);

    const d1 = new Client(srv.url, 'CtfSpotDom'); clients.push(d1);
    const wd1 = await d1.join({ name: 'CtfSpotDom', mode: 'domination' });
    await waitFor(() => d1.snaps.length > 8, 6000, 'domination snaps');
    const dBad = d1.snaps.filter((x) => !x.fromWelcome && x.ctf !== null).length;
    check('A9 domination regression: ctf null, dom present', wd1.ctf === null && !!(wd1.dom && wd1.dom.mode === 'domination') && dBad === 0, `domMode=${wd1.dom && wd1.dom.mode} badSnaps=${dBad}`);
    const gr = new Client(srv.url, 'CtfSpotGrain'); clients.push(gr);
    const wg = await gr.join({ name: 'CtfSpotGrain', mode: 'ctf', map: 'grain' });
    const expG = expectedBases(wg);
    check('A10 second-map spot-check: grain bases match the same derivation and are distinct',
      wg.map === 'grain' && !!(wg.ctf && Math.abs(wg.ctf.bases.red.x - expG.red.x) < 0.01 && Math.abs(wg.ctf.bases.red.z - expG.red.z) < 0.01 && Math.abs(wg.ctf.bases.blue.x - expG.blue.x) < 0.01 && Math.abs(wg.ctf.bases.blue.z - expG.blue.z) < 0.01 && distXZ(wg.ctf.bases.red, wg.ctf.bases.blue) > 6),
      `grain bases=${JSON.stringify(wg.ctf && wg.ctf.bases)} exp red=(${expG.red.x},${expG.red.z}) blue=(${expG.blue.x},${expG.blue.z})`);

  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseFire() {
  console.log('\n[Phase Fire] (f) friendly-fire OFF in ctf (fresh room, route-staged friendly target)');
  const srv = await spawnServer(0);
  check('F0 server up (fresh room for FF phase)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const s = new Client(srv.url, 'CtfFireS'); clients.push(s);
    const ws0 = await s.join({ name: 'CtfFireS', mode: 'ctf' });
    const TS = ws0.team;
    const e = new Client(srv.url, 'CtfFireE'); clients.push(e);
    await e.join({ name: 'CtfFireE', mode: 'ctf', team: TS }); // refused -> enemy
    const f = new Client(srv.url, 'CtfFireF'); clients.push(f);
    await f.join({ name: 'CtfFireF', mode: 'ctf', team: TS }); // honoured -> friendly
    console.log(`  info teams: S=${s.team} F=${f.team} E=${e.team}`);
    check('F1 ctf teams assigned (S==F != E)', s.team === TS && f.team === TS && e.team !== TS && (e.team === 'red' || e.team === 'blue'), `S=${s.team} F=${f.team} E=${e.team}`);
    // Stage the friendly on an open waypoint near its spawn (never inside a
    // cover footprint), then route the shooter onto that same point, so the
    // gated shots below are non-vacuous.
    const boxes0 = (ws0.mapDef && ws0.mapDef.boxes) || [];
    const inBox = (pt) => boxes0.some((b) => pt.x > b.x - 0.5 && pt.x < b.x + (b.w || 1) + 0.5 && pt.z > b.z - 0.5 && pt.z < b.z + (b.d || 1) + 0.5);
    const fSpawn = f.self() || s.other(f.id) || { x: 0, z: 0 };
    const wps = (ws0.mapDef && ws0.mapDef.waypoints) || [];
    const staging = wps.filter((w) => !inBox(w)).sort((a, b) => distXZ(a, fSpawn) - distXZ(b, fSpawn))[0] || fSpawn;
    const stagedF = await driveToAndWait(f, staging, 'friendly stages on open waypoint');
    f.plan = null;
    const stagedS = await driveToAndWait(s, staging, 'shooter routes to friendly staging point');
    check('F2 friendly staged on open ground and shooter reached it', stagedF && stagedS && distXZ(s.self() || staging, f.self() || staging) <= 3, `staging=(${staging.x},${staging.z}) sDist=${s.self() && f.self() ? distXZ(s.self(), f.self()).toFixed(1) : '?'}`);
    const fr = await fireAt(s, f, 3, 'FF friendly');
    check('F3 friendly shots fired (ammo consumed, LOS clear)', fr.ammoAfter !== null && fr.ammoBefore !== undefined && fr.ammoAfter < fr.ammoBefore && fr.stats.clearShots >= 1, `ammo ${fr.ammoBefore}->${fr.ammoAfter} stats=${JSON.stringify(fr.stats)}`);
    check('F4 friendly fire OFF in ctf: no hit event, HP unchanged', fr.hits === 0 && fr.hpBefore !== null && fr.hpAfter === fr.hpBefore, `hits=${fr.hits} hp ${fr.hpBefore}->${fr.hpAfter}`);
    s.plan = null; e.plan = null; f.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phasePickupDropReturn() {
  console.log('\n[Phase Pickup/Drop] (b) enemy pickup -> carrier killed midfield -> dropped near death -> owner touch returns home');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshCtfServer('CtfDropR', 'CtfDropB');
  check('B0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { clients.forEach((c) => c.close()); await stopServer(srv); return; }
  try {
    const cf = w1.ctf;
    const enemyBase = cf.bases[T2]; // c1's enemy flag lives here
    const arrived = await driveToAndWait(c1, enemyBase, 'c1 drives to enemy flag base');
    check('B1 carrier tester reached enemy base', arrived, c1.self() ? `pos=(${c1.self().x},${c1.self().z}) base=(${enemyBase.x},${enemyBase.z})` : '?');
    const picked = await waitFor(() => { const f = c1.flag(T2); return f && f.state === 'carried' && f.carrierId === c1.id; }, 15000, 'enemy flag carried by c1');
    check('B2 enemy flag picked up: state carried, carrierId=self', picked, JSON.stringify(c1.flag(T2)));
    // Carry partway home and stop ~14m from the enemy base: killing the
    // carrier at its own base would let the defending owner (c2) standing
    // there instantly return the drop before it can be observed, and the
    // killer in fireAt stops ~12m short, outside the 3m return radius.
    c1.plan = driveToPlan(cf.bases[T1], 0.9);
    const carriedOut = await waitFor(() => { const me = c1.self(); if (!me) return false; const d = distToPt(me, enemyBase.x, enemyBase.z); return d >= 10 && d <= 17; }, 45000, 'carrier carries flag partway home');
    check('B2b carrier carried the flag partway home (clear of the defending base)', carriedOut && (c1.flag(T2) || {}).state === 'carried' && (c1.flag(T2) || {}).carrierId === c1.id, `flag=${JSON.stringify(c1.flag(T2))} pos=${c1.self() ? `(${c1.self().x},${c1.self().z})` : '?'}`);
    c1.plan = null; // carrier stands still and is shot (guest pair: no career xp involved)
    const deathPos = { ...(c1.self() || { x: 0, z: 0 }) };
    // Route the killer to the carrier first (grid route; the straight-line
    // fireAt drive stalls on Overpass cover over this distance), stopping
    // 4-11m short so the killer is outside the 3m instant-return radius
    // when the flag drops and the dropped state stays observable.
    c2.plan = driveToPlan(deathPos, 0.9);
    const routed = await waitFor(() => { const me = c2.self(); const v = c2.other(c1.id); return me && v && distXZ(me, v) >= 4 && distXZ(me, v) <= 11; }, 60000, 'killer routes near carrier');
    check('B3a killer routed to firing position near carrier (4-11m out)', routed, `dist=${c2.self() && c2.other(c1.id) ? distXZ(c2.self(), c2.other(c1.id)).toFixed(1) : '?'}`);
    c2.plan = driveToPlan(deathPos, 0.9); // stay routed near the carrier so LOS pulses can land
    const fr = await fireAt(c2, c1, 18, 'B3 kill carrier');
    // Death is proven by the killer-owned kill event (plus any dead snap in
    // history): reading hp/alive after fireAt can race the 3s respawn.
    const killEv = c2.events.some((e) => e.kind === 'kill' && e.killer === c2.id && e.victim === c1.id);
    const deadSnap = c2.snaps.some((sn) => { const v = sn.byId.get(c1.id); return v && !v.alive; });
    check('B3 carrier killed by opponent tester (kill event + dead carrier observed)', killEv && (deadSnap || fr.hpAfter === 0), `killEv=${killEv} deadSnap=${deadSnap} hpAfter=${fr.hpAfter} hits=${fr.hits} ammo ${fr.ammoBefore}->${fr.ammoAfter} stats=${JSON.stringify(fr.stats)}`);
    const dropped = await waitFor(() => { const f = c2.flag(T2); return f && f.state === 'dropped' && f.carrierId === null; }, 15000, 'flag dropped after carrier death');
    const df = c2.flag(T2);
    check('B4 flag dropped near carrier death position', dropped && df && distToPt(deathPos, df.x, df.z) <= 3, `flag=${JSON.stringify(df)} deathPos=(${deathPos.x},${deathPos.z})`);
    // Owner-team touch: the flag's owner team is c2's team; c2 (which stopped
    // ~12m short for the kill) drives onto the dropped flag -> instant return.
    check('B5a drop stayed down while owner tester was outside return radius', !!(df && distToPt(c2.other(c1.id) && (c2.self() || deathPos), df.x, df.z) > 3), `killerPos=${c2.self() ? `(${c2.self().x},${c2.self().z})` : '?'}`);
    c2.plan = driveToPlan({ x: df.x, z: df.z }, 0.9);
    const returned = await waitFor(() => { const f = c2.flag(T2); return f && f.state === 'home' && f.carrierId === null; }, 45000, 'owner tester touch returns dropped flag home');
    const rf = c2.flag(T2);
    check('B5 owner-team touch returns dropped flag home instantly', returned && rf && rf.x === cf.bases[T2].x && rf.z === cf.bases[T2].z, JSON.stringify(rf));
    c1.plan = null; c2.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseCapture() {
  console.log('\n[Phase Capture] (c) pickup -> carrier home while own flag home -> score +1, enemy flag reset, one ctf_capture');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshCtfServer('CtfCapR', 'CtfCapB');
  check('C0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { clients.forEach((c) => c.close()); await stopServer(srv); return; }
  try {
    const cf = w1.ctf;
    await driveToAndWait(c1, cf.bases[T2], 'c1 drives to enemy flag base');
    const picked = await waitFor(() => { const f = c1.flag(T2); return f && f.state === 'carried' && f.carrierId === c1.id; }, 15000, 'enemy flag carried by c1');
    check('C1 pickup before capture run', picked, JSON.stringify(c1.flag(T2)));
    const homeOk = await driveToAndWait(c1, cf.bases[T1], 'carrier drives to own base');
    check('C2 carrier reached own base', homeOk, c1.self() ? `pos=(${c1.self().x},${c1.self().z})` : '?');
    const scored = await waitFor(() => { const c = c1.ctf(); return c && c.scores[T1] === 1; }, 15000, 'score becomes 1 for carrier team');
    const cAfter = c1.ctf();
    check('C3 capture scores exactly +1 for carrier team', scored && cAfter.scores[T2] === 0, JSON.stringify(cAfter && cAfter.scores));
    const ef = c1.flag(T2);
    check('C4 captured enemy flag reset home', !!(ef && ef.state === 'home' && ef.carrierId === null && ef.x === cf.bases[T2].x && ef.z === cf.bases[T2].z), JSON.stringify(ef));
    await sleep(800);
    const caps = c1.events.filter((e) => e.kind === 'ctf_capture');
    check('C5 ctf_capture emitted exactly once with team/scores/by', caps.length === 1 && caps[0].team === T1 && caps[0].by === c1.id && caps[0].scores && caps[0].scores[T1] === 1 && caps[0].scores[T2] === 0, JSON.stringify(caps));
    c1.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseBlockedCapture() {
  console.log('\n[Phase Blocked] (d) carrier inside own base while OWN flag is carried by an enemy -> no capture');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshCtfServer('CtfBlkR', 'CtfBlkB');
  check('D0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { clients.forEach((c) => c.close()); await stopServer(srv); return; }
  try {
    const cf = w1.ctf;
    const ownBase = cf.bases[T1], enemyBase = cf.bases[T2];
    // c1 takes the enemy flag, then stages OUTSIDE its own base (8m from the
    // centre, clear of cover boxes) so no capture can fire early.
    await driveToAndWait(c1, enemyBase, 'c1 drives to enemy flag base');
    const picked1 = await waitFor(() => { const f = c1.flag(T2); return f && f.state === 'carried' && f.carrierId === c1.id; }, 15000, 'c1 carries enemy flag');
    check('D1 c1 carries the enemy flag', picked1, JSON.stringify(c1.flag(T2)));
    // Stage ON the approach lane, 13m short of the own base on the enemy
    // side: any route past the base radius would capture early (own flag
    // is still home), which is exactly the vacuous outcome to avoid.
    const dx = enemyBase.x - ownBase.x, dz = enemyBase.z - ownBase.z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const staging = { x: ownBase.x + ux * 13, z: ownBase.z + uz * 13 };
    const staged = await driveToAndWait(c1, staging, 'c1 stages outside own base');
    check('D2 c1 staged outside own base radius (>6m) still carrying', staged && distToPt(c1.self() || staging, ownBase.x, ownBase.z) > 6.5, `staging=(${staging.x.toFixed(1)},${staging.z.toFixed(1)}) dist=${c1.self() ? distToPt(c1.self(), ownBase.x, ownBase.z).toFixed(1) : '?'}`);
    // c2 takes c1's team flag, then drives into its OWN base: its own flag
    // is the one c1 carries, so the capture must be blocked.
    await driveToAndWait(c2, ownBase, 'c2 drives to enemy flag base');
    const picked2 = await waitFor(() => { const f = c2.flag(T1); return f && f.state === 'carried' && f.carrierId === c2.id; }, 15000, 'c2 carries c1-team flag');
    check('D3 c2 carries the opposing flag (both flags now carried)', picked2 && (c2.flag(T2) || {}).state === 'carried', `red=${JSON.stringify(c2.flag('red'))} blue=${JSON.stringify(c2.flag('blue'))}`);
    const atHome = await driveToAndWait(c2, enemyBase, 'c2 drives into own base');
    check('D4 c2 carrier reached its own base (inside r=6)', atHome && distToPt(c2.self() || enemyBase, enemyBase.x, enemyBase.z) <= 6, `dist=${c2.self() ? distToPt(c2.self(), enemyBase.x, enemyBase.z).toFixed(1) : '?'}`);
    const s0 = (c2.ctf() || cf).scores;
    await sleep(3000);
    const cEnd = c2.ctf();
    const caps = c2.events.filter((e) => e.kind === 'ctf_capture');
    check('D5 blocked: no score change and no ctf_capture while own flag is carried', !!(cEnd && cEnd.scores.red === s0.red && cEnd.scores.blue === s0.blue && s0.red === 0 && s0.blue === 0 && caps.length === 0 && cEnd.flags[T2].state === 'carried' && cEnd.flags[T1].state === 'carried'), `scores=${JSON.stringify(cEnd && cEnd.scores)} caps=${caps.length} flags=${JSON.stringify(cEnd && cEnd.flags)}`);
    c1.plan = null; c2.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseWin() {
  console.log('\n[Phase Win] (e) KLUNKER_CTF_WIN=1 seam: exactly one ctf_win + freeze + credit exactly once (signed-in winner/loser + guest)');
  const srv = await spawnServer(0, { ctfWin: 1 });
  check('E0 server up (ctf win=1, no bots)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-600));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const regW = await postJson(srv.base, '/register', { name: 'CtfWinAce', password: 'ctf-win-pass-9' });
    const regL = await postJson(srv.base, '/register', { name: 'CtfLoseAce', password: 'ctf-lose-pass-9' });
    check('E1 both accounts registered', !!(regW.body && regW.body.token && regL.body && regL.body.token), `regW=${regW.status} regL=${regL.status}`);
    const w = new Client(srv.url, 'CtfWinAce'); clients.push(w);
    const ww = await w.join({ name: 'CtfWinAce', mode: 'ctf', token: regW.body.token });
    const RED = ww.team, BLU = RED === 'red' ? 'blue' : 'red';
    const l = new Client(srv.url, 'CtfLoseAce'); clients.push(l);
    await l.join({ name: 'CtfLoseAce', mode: 'ctf', token: regL.body.token, team: RED }); // refused -> loser team
    const g = new Client(srv.url, 'CtfGuestWin'); clients.push(g);
    const wg = await g.join({ name: 'CtfGuestWin', mode: 'ctf', team: RED }); // honoured -> guest on winning team
    check('E2 winner/loser/guest teams (W==G != L)', (RED === 'red' || RED === 'blue') && l.team === BLU && g.team === RED, `W=${RED} L=${l.team} G=${g.team}`);
    const preW = await postJson(srv.base, '/login', { name: 'CtfWinAce', password: 'ctf-win-pass-9' });
    const preL = await postJson(srv.base, '/login', { name: 'CtfLoseAce', password: 'ctf-lose-pass-9' });
    check('E3 pre-match xp/wins are 0 for both signed-in testers', preW.body.career.xp === 0 && preW.body.career.wins === 0 && preL.body.career.xp === 0 && preL.body.career.wins === 0,
      `W=${JSON.stringify(preW.body.career)} L=${JSON.stringify(preL.body.career)}`);
    const cf = ww.ctf;
    await driveToAndWait(w, cf.bases[BLU], 'winner drives to enemy flag base');
    const picked = await waitFor(() => { const f = w.flag(BLU); return f && f.state === 'carried' && f.carrierId === w.id; }, 15000, 'winner carries enemy flag');
    check('E4 winner tester picked up the enemy flag (no firing -> no kill xp)', picked, JSON.stringify(w.flag(BLU)));
    await driveToAndWait(w, cf.bases[RED], 'winner carrier drives to own base');
    const won = await waitFor(() => { const c = w.ctf(); return c && c.winner === RED; }, 20000, 'ctf reaches win threshold');
    check('E5 winner set at the winning capture', won, JSON.stringify(w.ctf() && { scores: w.ctf().scores, winner: w.ctf().winner }));
    const winEvents = w.events.filter((e) => e.kind === 'ctf_win');
    check('E6 ctf_win emitted once with winner+scores+by', winEvents.length === 1 && winEvents[0].winner === RED && winEvents[0].by === w.id && winEvents[0].scores && winEvents[0].scores[RED] === 1 && winEvents[0].scores[BLU] === 0, JSON.stringify(winEvents));
    const frozenScores = { ...(w.ctf() || cf).scores };
    await sleep(600);
    const loginW1 = await postJson(srv.base, '/login', { name: 'CtfWinAce', password: 'ctf-win-pass-9' });
    check('E7 winner wins=1 xp=+100 at the win (isolated from kill xp)', loginW1.body.career.xp === preW.body.career.xp + 100 && loginW1.body.career.wins === 1 && loginW1.body.career.level === 1 + Math.floor(loginW1.body.career.xp / 100),
      `pre=${JSON.stringify(preW.body.career)} post=${JSON.stringify(loginW1.body.career)}`);
    // Freeze: further pickup attempts must not move any flag or score.
    w.plan = null;
    const loserFlag = RED; // loser's enemy flag = winning team's flag (reset home by the capture)
    const attempt1 = await driveToAndWait(l, cf.bases[loserFlag], 'loser drives to winner flag base post-win');
    await sleep(3000);
    const cFrozen = w.ctf();
    check('E8 post-win pickup attempt frozen: flag stays home, scores unchanged',
      attempt1 && !!(cFrozen && cFrozen.flags[loserFlag].state === 'home' && cFrozen.flags[loserFlag].carrierId === null
        && cFrozen.scores.red === frozenScores.red && cFrozen.scores.blue === frozenScores.blue),
      `flag=${JSON.stringify(cFrozen && cFrozen.flags[loserFlag])} scores ${JSON.stringify(frozenScores)} -> ${JSON.stringify(cFrozen && cFrozen.scores)}`);
    const winCount2 = w.events.filter((e) => e.kind === 'ctf_win').length;
    const capCount = w.events.filter((e) => e.kind === 'ctf_capture').length;
    check('E9 ctf_win still exactly once (and one capture) after freeze window', winCount2 === 1 && capCount === 1, `wins=${winCount2} captures=${capCount}`);
    w.plan = null; l.plan = null; g.plan = null;
    await sleep(1200);
    const loginW2 = await postJson(srv.base, '/login', { name: 'CtfWinAce', password: 'ctf-win-pass-9' });
    check('E10 winner xp/wins unchanged after freeze attempts + wait (no double credit)', loginW2.body.career.xp === preW.body.career.xp + 100 && loginW2.body.career.wins === 1, JSON.stringify(loginW2.body.career));
    const loginL = await postJson(srv.base, '/login', { name: 'CtfLoseAce', password: 'ctf-lose-pass-9' });
    check('E11 loser wins=0 xp delta 0', loginL.body.career.xp === preL.body.career.xp && loginL.body.career.wins === 0, `pre=${JSON.stringify(preL.body.career)} post=${JSON.stringify(loginL.body.career)}`);
    // Guest on the winning team: no career at welcome, and no career entry
    // in the durable store under the guest's normalized name.
    const dbOk = await waitFor(() => {
      try { const raw = JSON.parse(fs.readFileSync(srv.dbPath, 'utf8')); return !!(raw.careers && raw.careers.ctfwinace && raw.careers.ctfwinace.xp === 100); } catch { return false; }
    }, 8000, 'winner career persisted');
    let guestEntry = 'unread';
    try { const raw = JSON.parse(fs.readFileSync(srv.dbPath, 'utf8')); guestEntry = raw.careers ? (raw.careers.ctfguestwin ?? null) : null; } catch { /* keep unread */ }
    check('E12 guest winner-team player gets no career entry (welcome career null)', wg.career === null && dbOk && guestEntry === null, `welcomeCareer=${JSON.stringify(wg.career)} dbWinnerPersisted=${dbOk} guestEntry=${JSON.stringify(guestEntry)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 720000);
  console.log(`klunker ctf test — map=${MAP} (shipped map, waypoint-route driving)`);
  await phaseJoinAndFire();
  await phaseFire();
  await phasePickupDropReturn();
  await phaseCapture();
  await phaseBlockedCapture();
  await phaseWin();
  clearTimeout(watchdog);
  console.log(`\n=== ctf test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
