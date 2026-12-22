// infected-test.mjs — Klunker v2 INFECTION proof harness.
// Spawns server.mjs locally (BOT_FILL_TARGET=0 except the bot-fill spot
//check, scripted humans only) and drives real ws clients with input-only
// movement, on the ctf-test.mjs patterns (tick=lastSnapTick, grid-A*
// driveToPlan, LOS-gated fireAt):
//   (a) join payload + first-infected seed (first human) + counts,
//       dom/ctf null, snap hp null, welcome hp numeric; ffa/domination
//       inf-null spot-checks; 'infection' alias canonicalises; bot-fill
//       spot-check still seeds the human.
//   (b) touch conversion: infected drives onto a survivor -> flips, one
//       infected_convert, counts update, side persists in snap; a late
//       joiner after conversions is a survivor.
//   (c) infected fire ignored (ammo unchanged, no hit events, victim HP
//       unchanged); survivor guns damage infected; same-side FF off.
//   (d) infected win: convert the last survivor -> one infected_win
//       (winner infected), post-win touch frozen (no conversion, scores
//       frozen).
//   (e) survivor win via KLUNKER_INFECTED_ROUND_SEC=3 seam: one
//       infected_win (winner survivors) after expiry with a survivor alive.
//   (f) credit: signed-in winner wins=1 xp=+100 exactly once (isolated, no
//       firing anywhere in the credit phases), loser wins=0 xp delta 0,
//       guest on the winning side gets no career entry; late joiner after
//       conversions is a survivor (also in b).
// Exit 0 = PASS, 1 = FAIL. Run: node infected-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const MAP = 'overpass'; // real shipped map (floor + waypoint links), as in ctf-test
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
async function spawnServer(botTarget, { roundSec } = {}) {
  const port = await freePort();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-inf-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  if (roundSec !== undefined) env.KLUNKER_INFECTED_ROUND_SEC = String(roundSec); else delete env.KLUNKER_INFECTED_ROUND_SEC;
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
  inf() { const l = this.snaps[this.snaps.length - 1]; return l ? l.inf : null; }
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), ctf: ('ctf' in m ? m.ctf : undefined), inf: ('inf' in m ? m.inf : undefined), fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), ctf: ('ctf' in m ? m.ctf : undefined), inf: ('inf' in m ? m.inf : undefined) });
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

async function driveToAndWait(client, point, label, timeoutMs = 60000) {
  client.plan = driveToPlan(point, 0.9);
  const ok = await waitFor(() => { const me = client.self(); return me && distToPt(me, point.x, point.z) <= 1.6; }, timeoutMs, label);
  return ok;
}
// Drive the infected tester onto a stationary survivor's live position
// (replanned continuously, so respawns/movement cannot strand it).
function chasePlan(targetId) {
  return (c) => {
    const me = c.self(); const tgt = c.other(targetId);
    if (!me || !tgt) return { mx: 0, mz: 0, yaw: me ? me.yaw : 0, pitch: 0, fire: false };
    const dx = tgt.x - me.x, dz = tgt.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d <= 1.0) return { mx: 0, mz: 0, yaw: Math.atan2(-dx, -dz), pitch: 0, fire: false };
    return { mx: 0, mz: 1, yaw: Math.atan2(-dx, -dz), pitch: 0, fire: false, sprint: d > 6 };
  };
}
async function convertWith(infected, victim, label) {
  // Grid-A* driving to the victim's live position, replanned every few
  // seconds (straight-line chasePlan stalls on Overpass cover).
  const deadline = Date.now() + 150000;
  while (Date.now() < deadline) {
    const v0 = infected.other(victim.id);
    if (v0 && v0.inf === true) { infected.plan = null; return true; }
    if (!v0) { await sleep(300); continue; }
    infected.plan = driveToPlan({ x: v0.x, z: v0.z }, 0.9);
    const hit = await waitFor(() => {
      const v = infected.other(victim.id);
      if (v && v.inf === true) return true;
      const me = infected.self();
      return me && v && distXZ(me, v) <= 1.8;
    }, 8000, label);
    if (hit) { await sleep(600); infected.plan = null; const v = infected.other(victim.id); return !!(v && v.inf === true); }
  }
  console.log(`  (timeout waiting for ${label})`);
  infected.plan = null;
  return false;
}

// ------------------------------------------------------------------ phases --
async function phaseJoin() {
  console.log('\n[Phase Join] (a) payload + seed + counts + nulls + alias + ffa/dom spot-checks');
  const srv = await spawnServer(0);
  check('A0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const c1 = new Client(srv.url, 'InfSeedFirst'); clients.push(c1);
    const w1 = await c1.join({ name: 'InfSeedFirst', mode: 'infected' });
    const inf0 = w1.inf;
    check('A1 first human seeded infected: welcome.mode + inf payload (ids=[self], 1 infected, timer ~180, winner null)',
      w1.mode === 'infected' && !!(inf0 && inf0.mode === 'infected' && Array.isArray(inf0.infectedIds) && inf0.infectedIds.length === 1 && inf0.infectedIds[0] === c1.id
        && inf0.infectedCount === 1 && inf0.winner === null && inf0.roundEndsInSec > 170 && inf0.roundEndsInSec <= 180
        && inf0.scores && inf0.scores.infected === 1 && inf0.scores.survivors === 0),
      `mode=${w1.mode} inf=${JSON.stringify(inf0)}`);
    check('A2 welcome hp numeric health + dom/ctf null in infected', typeof w1.hp === 'number' && w1.dom === null && w1.ctf === null, `hp=${JSON.stringify(w1.hp)} dom=${JSON.stringify(w1.dom)} ctf=${JSON.stringify(w1.ctf)}`);
    const c2 = new Client(srv.url, 'InfSecond'); clients.push(c2);
    const w2 = await c2.join({ name: 'InfSecond', mode: 'infected' });
    const inf2 = w2.inf;
    const selfRow2 = (w2.players || []).find((p) => p.id === c2.id);
    const firstRow2 = (w2.players || []).find((p) => p.id === c1.id);
    check('A3 second joiner is survivor: inf counts 1/1, own row inf=false, first row inf=true',
      !!(inf2 && inf2.infectedCount === 1 && inf2.survivors === 1 && inf2.infectedIds[0] === c1.id && selfRow2 && selfRow2.inf === false && firstRow2 && firstRow2.inf === true),
      `inf=${JSON.stringify(inf2)} selfInf=${selfRow2 && selfRow2.inf} firstInf=${firstRow2 && firstRow2.inf}`);
    const c3 = new Client(srv.url, 'InfThird'); clients.push(c3);
    const w3 = await c3.join({ name: 'InfThird', mode: 'infected' });
    check('A4 third joiner survivor, still exactly one infected', !!(w3.inf && w3.inf.infectedCount === 1 && w3.inf.survivors === 2 && w3.inf.infectedIds[0] === c1.id), JSON.stringify(w3.inf));
    await waitFor(() => c1.snaps.length > 15, 6000, 'infected snaps');
    const badSnaps = c1.snaps.filter((s) => !s.fromWelcome && !(s.inf && s.inf.mode === 'infected' && s.dom === null && s.hp === null && s.ctf === null)).length;
    check('A5 every snap carries inf + dom:null + hp:null + ctf:null', badSnaps === 0, `snaps=${c1.snaps.length} bad=${badSnaps}`);
    const rowBad = c1.snaps.filter((s) => !s.fromWelcome && (s.players || []).some((p) => typeof p.inf !== 'boolean')).length;
    check('A6 every snap player row carries boolean inf', rowBad === 0, `badSnaps=${rowBad}`);
    const alias = new Client(srv.url, 'InfAlias'); clients.push(alias);
    const wa = await alias.join({ name: 'InfAlias', mode: 'infection' });
    check('A7 alias infection canonicalises to infected (mode + inf present, survivor)', wa.mode === 'infected' && !!(wa.inf && wa.inf.mode === 'infected' && wa.inf.infectedCount === 1) && !(wa.inf.infectedIds || []).includes(alias.id), `mode=${wa.mode} inf=${JSON.stringify(wa.inf)}`);
    const f1 = new Client(srv.url, 'InfSpotFfa'); clients.push(f1);
    const wf1 = await f1.join({ name: 'InfSpotFfa', mode: 'ffa' });
    await waitFor(() => f1.snaps.length > 8, 6000, 'ffa snaps');
    const fBad = f1.snaps.filter((x) => !x.fromWelcome && x.inf !== null).length;
    check('A8 ffa regression: inf null on welcome + every snap', wf1.inf === null && fBad === 0, `welcomeInf=${JSON.stringify(wf1.inf)} badSnaps=${fBad}`);
    const d1 = new Client(srv.url, 'InfSpotDom'); clients.push(d1);
    const wd1 = await d1.join({ name: 'InfSpotDom', mode: 'domination' });
    await waitFor(() => d1.snaps.length > 8, 6000, 'domination snaps');
    const dBad = d1.snaps.filter((x) => !x.fromWelcome && x.inf !== null).length;
    check('A9 domination regression: inf null, dom present', wd1.inf === null && !!(wd1.dom && wd1.dom.mode === 'domination') && dBad === 0, `domMode=${wd1.dom && wd1.dom.mode} badSnaps=${dBad}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseBotFill() {
  console.log('\n[Phase BotFill] (a) BOT_FILL_TARGET=8: first human still the single seeded infected');
  const srv = await spawnServer(8);
  check('A10 server up (bot fill on)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const h = new Client(srv.url, 'InfBotHuman'); clients.push(h);
    const w = await h.join({ name: 'InfBotHuman', mode: 'infected' });
    await waitFor(() => h.snaps.length > 10, 6000, 'bot room snaps');
    const inf = h.inf() || w.inf;
    const row = h.self();
    check('A11 human seeded despite bot fill: exactly one infected and it is the human (row inf=true)',
      !!(inf && inf.infectedCount === 1 && inf.infectedIds[0] === h.id && row && row.inf === true),
      `inf=${JSON.stringify(inf)} players=${h.snaps.length ? (h.snaps[h.snaps.length - 1].players || []).length : '?'}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseConvert() {
  console.log('\n[Phase Convert] (b) touch conversion flips survivor, one event, counts update, late joiner survivor');
  const srv = await spawnServer(0);
  check('B0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const inf = new Client(srv.url, 'InfConvSrc'); clients.push(inf);
    const wi = await inf.join({ name: 'InfConvSrc', mode: 'infected' });
    const vic = new Client(srv.url, 'InfConvVic'); clients.push(vic);
    await vic.join({ name: 'InfConvVic', mode: 'infected' });
    const third = new Client(srv.url, 'InfConvThird'); clients.push(third);
    await third.join({ name: 'InfConvThird', mode: 'infected' });
    check('B1 setup: joiner is the seeded infected, victim is survivor', !!(wi.inf && wi.inf.infectedIds[0] === inf.id) && (vic.self() || {}).inf === false, `infIds=${JSON.stringify(wi.inf && wi.inf.infectedIds)}`);
    const vicPosBefore = vic.self() ? { x: vic.self().x, z: vic.self().z } : null;
    const converted = await convertWith(inf, vic, 'touch conversion');
    const evs = inf.events.filter((e) => e.kind === 'infected_convert' && e.victim === vic.id);
    const after = inf.inf();
    check('B2 conversion: victim flips infected in snap, exactly one infected_convert {victim,by}, counts 2 infected / 1 survivor',
      converted && evs.length === 1 && evs[0].by === inf.id && evs[0].infectedCount === 2 && evs[0].survivors === 1
        && (vic.self() || {}).inf === true && !!(after && after.infectedCount === 2 && after.survivors === 1 && after.infectedIds.includes(inf.id) && after.infectedIds.includes(vic.id)),
      `evs=${JSON.stringify(evs)} inf=${JSON.stringify(after)}`);
    await sleep(1500);
    const evs2 = inf.events.filter((e) => e.kind === 'infected_convert' && e.victim === vic.id);
    check('B3 no duplicate conversion for the same victim while touching', evs2.length === 1, `count=${evs2.length}`);
    const late = new Client(srv.url, 'InfLateJoin'); clients.push(late);
    const wl = await late.join({ name: 'InfLateJoin', mode: 'infected' });
    check('B4 late joiner after conversions joins as survivor (never instantly infected)',
      !!(wl.inf && wl.inf.infectedCount === 2 && !wl.inf.infectedIds.includes(late.id) && (late.self() || {}).inf === false),
      `inf=${JSON.stringify(wl.inf)}`);
    inf.plan = null; vic.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseFire() {
  console.log('\n[Phase Fire] (c) infected fire ignored; survivor guns damage infected; same-side FF off');
  const srv = await spawnServer(0);
  check('C0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const inf = new Client(srv.url, 'InfFireSrc'); clients.push(inf);
    const wi = await inf.join({ name: 'InfFireSrc', mode: 'infected' });
    const vic = new Client(srv.url, 'InfFireVic'); clients.push(vic);
    await vic.join({ name: 'InfFireVic', mode: 'infected' });
    const mate = new Client(srv.url, 'InfFireMate'); clients.push(mate);
    await mate.join({ name: 'InfFireMate', mode: 'infected' });
    check('C1 setup: first is infected, other two survivors', !!(wi.inf && wi.inf.infectedIds[0] === inf.id) && (vic.self() || {}).inf === false && (mate.self() || {}).inf === false, JSON.stringify(wi.inf));
    // 1) Infected holds fire with clear LOS at ~12m: must spend nothing.
    const stats = { clearFrames: 0, blockedFrames: 0 };
    const infAmmoBefore = (inf.self() || {}).ammo;
    const vicHpBefore = (inf.other(vic.id) || {}).hp;
    const hitsBefore = inf.hitEventsTo(vic.id).length;
    inf.plan = drivePlan(vic.id, 12, { pulses: 0, requireLOS: false, stats });
    // drivePlan only fires with pulses>0; use a hold-fire wrapper instead:
    const basePlan = inf.plan;
    inf.plan = (c) => { const p = basePlan(c); return { ...p, fire: true, ads: true }; };
    const reached = await waitFor(() => { const s = inf.self(); const v = inf.other(vic.id); return s && v && distXZ(s, v) <= 14 && stats.clearFrames >= 5; }, 60000, 'infected reaches clear-LOS firing position');
    await sleep(1200);
    inf.plan = null;
    const infRow = inf.self(); const vicRow = inf.other(vic.id);
    check('C2 infected fire ignored: reached position with clear LOS frames, ammo unchanged, victim HP unchanged, no hit events to victim',
      reached && stats.clearFrames >= 5 && (infRow || {}).ammo === infAmmoBefore && (vicRow || {}).hp === vicHpBefore && inf.hitEventsTo(vic.id).length === hitsBefore,
      `reached=${reached} clear=${stats.clearFrames} ammo ${infAmmoBefore}->${infRow && infRow.ammo} vicHp ${vicHpBefore}->${vicRow && vicRow.hp} hits=${inf.hitEventsTo(vic.id).length - hitsBefore} dist=${infRow && vicRow ? distXZ(infRow, vicRow).toFixed(1) : '?'}`);
    check('C2b no conversion happened at firing range (victim still survivor)', (inf.other(vic.id) || {}).inf === false, `victimInf=${(inf.other(vic.id) || {}).inf}`);
    // 2) Survivor gun damages the infected.
    const dmg = await fireAt(vic, inf, 3, 'C3 survivor shoots infected');
    check('C3 survivor gun damages infected: hit events + HP drop + ammo spent',
      dmg.hits >= 1 && dmg.hpBefore !== null && dmg.hpAfter !== null && dmg.hpAfter < dmg.hpBefore && dmg.ammoAfter < dmg.ammoBefore && dmg.stats.clearShots >= 1,
      `hits=${dmg.hits} hp ${dmg.hpBefore}->${dmg.hpAfter} ammo ${dmg.ammoBefore}->${dmg.ammoAfter} stats=${JSON.stringify(dmg.stats)}`);
    // 3) Same-side (survivor vs survivor) FF off. Stage both survivors on
    // an open waypoint near mate's spawn first (straight-line fireAt driving
    // stalls across Overpass cover), then shoot point-blank range.
    const boxes0 = (wi.mapDef && wi.mapDef.boxes) || [];
    const inBox = (pt) => boxes0.some((b) => pt.x > b.x - 0.5 && pt.x < b.x + (b.w || 1) + 0.5 && pt.z > b.z - 0.5 && pt.z < b.z + (b.d || 1) + 0.5);
    const mateSpawn = mate.self() || { x: 0, z: 0 };
    const staging = ((wi.mapDef && wi.mapDef.waypoints) || []).filter((w) => !inBox(w)).sort((a, b) => distXZ(a, mateSpawn) - distXZ(b, mateSpawn))[0] || mateSpawn;
    const stagedMate = await driveToAndWait(mate, staging, 'FF mate stages on open waypoint', 60000);
    mate.plan = null;
    const stagedVic = await driveToAndWait(vic, staging, 'FF shooter routes to staging point', 60000);
    vic.plan = null;
    check('C3b survivors staged together for the FF spot-check', stagedMate && stagedVic && distXZ(vic.self() || staging, mate.self() || staging) <= 3, `staging=(${staging.x},${staging.z}) dist=${vic.self() && mate.self() ? distXZ(vic.self(), mate.self()).toFixed(1) : '?'}`);
    const ff = await fireAt(vic, mate, 3, 'C4 survivor shoots survivor');
    check('C4 same-side FF off: ammo spent with clear LOS, no hit events, HP unchanged',
      ff.ammoAfter !== null && ff.ammoAfter < ff.ammoBefore && ff.stats.clearShots >= 1 && ff.hits === 0 && ff.hpBefore !== null && ff.hpAfter === ff.hpBefore,
      `hits=${ff.hits} hp ${ff.hpBefore}->${ff.hpAfter} ammo ${ff.ammoBefore}->${ff.ammoAfter} stats=${JSON.stringify(ff.stats)}`);
    inf.plan = null; vic.plan = null; mate.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseInfectedWin() {
  console.log('\n[Phase InfectedWin] (d) convert last survivor -> one infected_win(infected), post-win touch frozen');
  const srv = await spawnServer(0);
  check('D0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const inf = new Client(srv.url, 'InfWinSrc'); clients.push(inf);
    await inf.join({ name: 'InfWinSrc', mode: 'infected' });
    const vic = new Client(srv.url, 'InfWinVic'); clients.push(vic);
    await vic.join({ name: 'InfWinVic', mode: 'infected' });
    const converted = await convertWith(inf, vic, 'final conversion');
    const won = await waitFor(() => { const p = inf.inf(); return p && p.winner === 'infected'; }, 15000, 'infected win payload');
    const wins = inf.events.filter((e) => e.kind === 'infected_win');
    check('D1 infected win exactly once when survivors reach 0 (winner + frozen scores 0/2)',
      converted && won && wins.length === 1 && wins[0].winner === 'infected' && wins[0].scores && wins[0].scores.survivors === 0 && wins[0].scores.infected === 2,
      `wins=${JSON.stringify(wins)} inf=${JSON.stringify(inf.inf())}`);
    // Post-win: a late survivor joins and stands next to the infected; the
    // frozen round must not convert them or move the scores.
    const late = new Client(srv.url, 'InfPostWin'); clients.push(late);
    const wl = await late.join({ name: 'InfPostWin', mode: 'infected' });
    const lateIsSurvivor = !!(wl.inf && !wl.inf.infectedIds.includes(late.id) && (late.self() || {}).inf === false);
    inf.plan = chasePlan(late.id);
    await sleep(4000);
    inf.plan = null;
    const convLate = inf.events.filter((e) => e.kind === 'infected_convert' && e.victim === late.id);
    const wins2 = inf.events.filter((e) => e.kind === 'infected_win');
    const pAfter = inf.inf();
    check('D2 post-win freeze: late joiner survivor untouched by touch, no new convert/win events, scores still frozen 0/2',
      lateIsSurvivor && convLate.length === 0 && wins2.length === 1 && (late.self() || {}).inf === false
        && !!(pAfter && pAfter.winner === 'infected' && pAfter.scores.survivors === 0 && pAfter.scores.infected === 2 && pAfter.roundEndsInSec === 0),
      `lateSurvivor=${lateIsSurvivor} convLate=${convLate.length} wins=${wins2.length} lateInf=${(late.self() || {}).inf} inf=${JSON.stringify(pAfter)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseSurvivorWin() {
  console.log('\n[Phase SurvivorWin] (e) KLUNKER_INFECTED_ROUND_SEC=3 seam: survivors win at expiry, exactly once');
  const srv = await spawnServer(0, { roundSec: 3 });
  check('E0 server up (round=3s)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const inf = new Client(srv.url, 'InfTimerSrc'); clients.push(inf);
    await inf.join({ name: 'InfTimerSrc', mode: 'infected' });
    const vic = new Client(srv.url, 'InfTimerVic'); clients.push(vic);
    await vic.join({ name: 'InfTimerVic', mode: 'infected' });
    const won = await waitFor(() => { const p = vic.inf(); return p && p.winner === 'survivors'; }, 20000, 'survivor win at timer expiry');
    const wins = vic.events.filter((e) => e.kind === 'infected_win');
    const vicAlive = (vic.self() || {}).alive === true;
    check('E1 survivors win at expiry with a survivor alive (one infected_win, scores 1/1)',
      won && vicAlive && wins.length === 1 && wins[0].winner === 'survivors' && wins[0].scores && wins[0].scores.survivors === 1 && wins[0].scores.infected === 1,
      `wins=${JSON.stringify(wins)} vicAlive=${vicAlive} inf=${JSON.stringify(vic.inf())}`);
    await sleep(2000);
    const wins2 = vic.events.filter((e) => e.kind === 'infected_win');
    check('E2 survivor win still exactly once after the freeze window', wins2.length === 1 && (vic.inf() || {}).winner === 'survivors', `wins=${wins2.length}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseCreditInfectedWin() {
  console.log('\n[Phase Credit] (f) signed-in infected winner credited exactly once (no firing anywhere); loser/guest nothing');
  const srv = await spawnServer(0);
  check('F0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-600));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const regW = await postJson(srv.base, '/register', { name: 'InfWinAce', password: 'inf-win-pass-9' });
    const regL = await postJson(srv.base, '/register', { name: 'InfLoseAce', password: 'inf-lose-pass-9' });
    check('F1 both accounts registered', !!(regW.body && regW.body.token && regL.body && regL.body.token), `regW=${regW.status} regL=${regL.status}`);
    const w = new Client(srv.url, 'InfWinAce'); clients.push(w);
    const ww = await w.join({ name: 'InfWinAce', mode: 'infected', token: regW.body.token }); // first human -> infected
    const l = new Client(srv.url, 'InfLoseAce'); clients.push(l);
    await l.join({ name: 'InfLoseAce', mode: 'infected', token: regL.body.token }); // survivor
    const g = new Client(srv.url, 'InfGuestWin'); clients.push(g);
    const wg = await g.join({ name: 'InfGuestWin', mode: 'infected' }); // survivor guest
    check('F2 setup: signed-in winner is the seeded infected, loser+guest survivors',
      !!(ww.inf && ww.inf.infectedIds[0] === w.id) && (l.self() || {}).inf === false && (g.self() || {}).inf === false, JSON.stringify(ww.inf));
    const preW = await postJson(srv.base, '/login', { name: 'InfWinAce', password: 'inf-win-pass-9' });
    const preL = await postJson(srv.base, '/login', { name: 'InfLoseAce', password: 'inf-lose-pass-9' });
    check('F3 pre-match xp/wins are 0 for both signed-in testers', preW.body.career.xp === 0 && preW.body.career.wins === 0 && preL.body.career.xp === 0 && preL.body.career.wins === 0,
      `W=${JSON.stringify(preW.body.career)} L=${JSON.stringify(preL.body.career)}`);
    const c1 = await convertWith(w, l, 'convert loser (signed-in survivor)');
    const c2 = await convertWith(w, g, 'convert guest (last survivor)');
    const won = await waitFor(() => { const p = w.inf(); return p && p.winner === 'infected'; }, 15000, 'infected win in credit phase');
    const wins = w.events.filter((e) => e.kind === 'infected_win');
    const kills = w.events.filter((e) => e.kind === 'kill');
    check('F4 infected win by conversion only (no kill events anywhere), exactly once',
      c1 && c2 && won && wins.length === 1 && wins[0].winner === 'infected' && kills.length === 0,
      `c1=${c1} c2=${c2} wins=${JSON.stringify(wins)} kills=${kills.length}`);
    const loginW1 = await postJson(srv.base, '/login', { name: 'InfWinAce', password: 'inf-win-pass-9' });
    check('F5 winner wins=1 xp=+100 exactly (isolated: no firing, so no kill xp)',
      loginW1.body.career.xp === preW.body.career.xp + 100 && loginW1.body.career.wins === 1 && loginW1.body.career.level === 1 + Math.floor(loginW1.body.career.xp / 100),
      `pre=${JSON.stringify(preW.body.career)} post=${JSON.stringify(loginW1.body.career)}`);
    await sleep(1500);
    const loginW2 = await postJson(srv.base, '/login', { name: 'InfWinAce', password: 'inf-win-pass-9' });
    check('F6 winner xp/wins unchanged after wait (no double credit)', loginW2.body.career.xp === preW.body.career.xp + 100 && loginW2.body.career.wins === 1, JSON.stringify(loginW2.body.career));
    const loginL = await postJson(srv.base, '/login', { name: 'InfLoseAce', password: 'inf-lose-pass-9' });
    // The converted survivor ENDS the round on the infected (winning) side,
    // so side-at-win crediting credits them too — exactly like Dom/HP credit
    // by team held at the win. A player still on the losing side at the win
    // gets nothing (proved in the survivor-win phase G5/G6).
    check('F7 converted survivor ends on winning side: credited wins=1 xp=+100 (side-at-win, mirrors dom/hp team-at-win)', loginL.body.career.xp === preL.body.career.xp + 100 && loginL.body.career.wins === 1, `pre=${JSON.stringify(preL.body.career)} post=${JSON.stringify(loginL.body.career)}`);
    const dbOk = await waitFor(() => {
      try { const raw = JSON.parse(fs.readFileSync(srv.dbPath, 'utf8')); return !!(raw.careers && raw.careers.infwinace && raw.careers.infwinace.xp === 100 && raw.careers.infwinace.wins === 1); } catch { return false; }
    }, 8000, 'winner career persisted');
    let guestEntry = 'unread';
    try { const raw = JSON.parse(fs.readFileSync(srv.dbPath, 'utf8')); guestEntry = raw.careers ? (raw.careers.infgestwin ?? raw.careers.infguestwin ?? null) : null; } catch { /* keep unread */ }
    check('F8 guest on winning side gets no career entry (welcome career null)', wg.career === null && dbOk && guestEntry === null, `welcomeCareer=${JSON.stringify(wg.career)} dbWinnerPersisted=${dbOk} guestEntry=${JSON.stringify(guestEntry)}`);
    w.plan = null; l.plan = null; g.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseCreditSurvivorWin() {
  console.log('\n[Phase CreditSurvivor] (f) signed-in survivor credited on timer-expiry survivor win; infected guest nothing');
  const srv = await spawnServer(0, { roundSec: 10 });
  check('G0 server up (round=10s)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-600));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const regS = await postJson(srv.base, '/register', { name: 'InfSurvAce', password: 'inf-surv-pass-9' });
    const regL = await postJson(srv.base, '/register', { name: 'InfLoseSrc', password: 'inf-losesrc-9' });
    check('G1 accounts registered', !!(regS.body && regS.body.token && regL.body && regL.body.token), `regS=${regS.status} regL=${regL.status}`);
    const gi = new Client(srv.url, 'InfLoseSrc'); clients.push(gi);
    await gi.join({ name: 'InfLoseSrc', mode: 'infected', token: regL.body.token }); // first human -> infected (signed-in loser-to-be)
    const s = new Client(srv.url, 'InfSurvAce'); clients.push(s);
    await s.join({ name: 'InfSurvAce', mode: 'infected', token: regS.body.token }); // survivor
    check('G2 setup: signed-in tester is infected, signed-in survivor second', (gi.self() || {}).inf === true && (s.self() || {}).inf === false, `giInf=${(gi.self() || {}).inf} sInf=${(s.self() || {}).inf}`);
    const pre = await postJson(srv.base, '/login', { name: 'InfSurvAce', password: 'inf-surv-pass-9' });
    const preL = await postJson(srv.base, '/login', { name: 'InfLoseSrc', password: 'inf-losesrc-9' });
    const won = await waitFor(() => { const p = s.inf(); return p && p.winner === 'survivors'; }, 20000, 'survivor win in credit phase');
    const kills = s.events.filter((e) => e.kind === 'kill');
    check('G3 survivors win at expiry with no firing (no kill events)', won && kills.length === 0, `kills=${kills.length} inf=${JSON.stringify(s.inf())}`);
    const login = await postJson(srv.base, '/login', { name: 'InfSurvAce', password: 'inf-surv-pass-9' });
    check('G4 signed-in survivor wins=1 xp=+100 exactly, level derived', login.body.career.xp === pre.body.career.xp + 100 && login.body.career.wins === 1 && login.body.career.level === 1 + Math.floor(login.body.career.xp / 100),
      `pre=${JSON.stringify(pre.body.career)} post=${JSON.stringify(login.body.career)}`);
    const loginL = await postJson(srv.base, '/login', { name: 'InfLoseSrc', password: 'inf-losesrc-9' });
    check('G5 signed-in infected loser wins=0 xp delta 0', loginL.body.career.xp === preL.body.career.xp && loginL.body.career.wins === 0, `pre=${JSON.stringify(preL.body.career)} post=${JSON.stringify(loginL.body.career)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 720000);
  console.log(`klunker infected test — map=${MAP} (shipped map, waypoint-route driving)`);
  await phaseJoin();
  await phaseBotFill();
  await phaseConvert();
  await phaseFire();
  await phaseInfectedWin();
  await phaseSurvivorWin();
  await phaseCreditInfectedWin();
  await phaseCreditSurvivorWin();
  clearTimeout(watchdog);
  console.log(`\n=== infected test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
