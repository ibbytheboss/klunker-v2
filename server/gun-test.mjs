// gun-test.mjs — Klunker v2 GUN GAME proof harness.
// Spawns server.mjs locally (BOT_FILL_TARGET=0 except the bot-fill spot
//check, scripted humans only) and drives real ws clients with input-only
// movement, on the infected-test.mjs patterns (tick=lastSnapTick, grid-A*
// driveToPlan, LOS-gated fireAt):
//   (a) join payload: welcome+snap gun (mode, 7 stages in order, winStage
//       default 6, winner null, ladder has joiners at stage 0), dom/ctf/inf
//       null, snap hp null, welcome hp numeric, self gunStage 0, weapon
//       pistol full mag 12 (+ reserve 96 per sim table, via ammo rows);
//       alias gungame canonicalises to gun; ffa + domination + infected
//       spot-checks gun===null (welcome+snap) and gunStage 0 on rows;
//       bot-fill spot-check: bots join at stage 0 pistol.
//   (b) advance: tester-owned pistol kill -> killer stage 1 burstrifle
//       ammo 24, exactly one gun_advance, ladder reflects it; victim
//       demote floor 0 + respawn pistol full.
//   (c) demote: stage>=1 victim dies -> respawn one stage lower with that
//       stage weapon full; exactly one demote per death.
//   (d) win + freeze via KLUNKER_GUN_WIN_STAGE=1 seam: first advance ->
//       exactly one gun_win (winner=killer), signed-in winner wins+1 and
//       xp +100 (plus the +25 winning-kill xp) exactly once, signed-in
//       loser 0 win credit, guest gets no career entry; post-win kills
//       do not advance/demote (stages frozen), no second gun_win.
//   (e) ladder ordering: stage desc, then kills desc, then id asc.
// Exit 0 = PASS, 1 = FAIL. Run: node gun-test.mjs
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
async function spawnServer(botTarget, { gunWinStage } = {}) {
  const port = await freePort();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-gun-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  if (gunWinStage !== undefined) env.KLUNKER_GUN_WIN_STAGE = String(gunWinStage); else delete env.KLUNKER_GUN_WIN_STAGE;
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
  gun() { const l = this.snaps[this.snaps.length - 1]; return l ? l.gun : null; }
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), ctf: ('ctf' in m ? m.ctf : undefined), inf: ('inf' in m ? m.inf : undefined), gun: ('gun' in m ? m.gun : undefined), fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), ctf: ('ctf' in m ? m.ctf : undefined), inf: ('inf' in m ? m.inf : undefined), gun: ('gun' in m ? m.gun : undefined) });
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


// ------------------------------------------------------------------ phases --
const GUN_STAGES = ['pistol', 'burstrifle', 'rifle', 'smg', 'shotgun', 'lmg', 'sniper'];
const STAGE_MAG = { pistol: 12, burstrifle: 24, rifle: 30, smg: 40, shotgun: 6, lmg: 100, sniper: 5 };
function ladderOf(c) { const g = c && c.gun ? c.gun() : null; return g && Array.isArray(g.ladder) ? g.ladder : []; }
function ladderEntry(c, id) { return ladderOf(c).find((e) => e.id === id) || null; }
function stageOf(c, id) { const e = ladderEntry(c, id); return e ? e.stage : null; }
function killsBetween(events, killerId, victimId) { return events.filter((e) => e.kind === 'kill' && e.killer === killerId && e.victim === victimId).length; }
async function waitAlive(c, label, timeoutMs = 30000) {
  return waitFor(() => { const s = c.self(); return s && s.alive === true && numPos(s.hp) > 0; }, timeoutMs, label);
}
function numPos(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
// Tester-owned kill: drivePlan pulses at the victim until a kill event
// crediting (shooter, victim) lands. Victims idle (no plan) so rays land;
// retries re-drive after respawns. Returns true iff the kill event seen.
async function killByFire(shooter, victim, label, timeoutMs = 150000) {
  const deadline = Date.now() + timeoutMs;
  let seen = killsBetween(shooter.events, shooter.id, victim.id);
  const killed = () => killsBetween(shooter.events, shooter.id, victim.id) > seen;
  while (Date.now() < deadline) {
    if (killed()) return true;
    const vRow0 = shooter.other(victim.id);
    if (!vRow0) { await sleep(300); continue; }
    if (!vRow0.alive) { await sleep(600); continue; }
    // Stage 1: grid-A* drive to the victim's LIVE position (replanned), so
    // cover between spawns cannot strand the shooter (plain drivePlan
    // straight-lines and stalls on Overpass boxes).
    shooter.plan = driveToPlan({ x: vRow0.x, z: vRow0.z }, 0.9);
    const reached = await waitFor(() => {
      if (killed()) return true;
      const me = shooter.self(); const vv = shooter.other(victim.id);
      return me && vv && vv.alive && distXZ(me, vv) <= 13.5;
    }, 45000, `${label} reach victim`);
    shooter.plan = null;
    if (killed()) return true;
    if (!reached) continue;
    // Stage 2: LOS-gated pulses at close range (drivePlan only strafes/orbits
    // within stopDist now, so no long straight-line drive remains).
    const stats = { clearShots: 0, blockedHolds: 0 };
    shooter.plan = drivePlan(victim.id, 12, { pulses: 8, requireLOS: true, stats });
    await waitFor(() => stats.clearShots >= 8 || killed(), 25000, `${label} clear-LOS pulses`);
    const pollT0 = Date.now();
    while (!killed() && Date.now() - pollT0 < 1500) await sleep(60);
    shooter.plan = null;
    if (killed()) return true;
    await sleep(400);
  }
  console.log(`  (timeout waiting for ${label})`);
  shooter.plan = null;
  return killed();
}
function ladderSortedOk(ladder) {
  const sorted = [...ladder].sort((a, b) => (b.stage - a.stage) || (b.kills - a.kills) || (a.id - b.id));
  return JSON.stringify(sorted) === JSON.stringify(ladder);
}

async function phaseJoin() {
  console.log('\n[Phase Join] (a) join payload + alias + null spot-checks + bot fill');
  const srv = await spawnServer(0);
  check('A0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const c1 = new Client(srv.url, 'GunJoinScout'); clients.push(c1);
    const w1 = await c1.join({ name: 'GunJoinScout', mode: 'gun', cls: 'scout' });
    const g1 = w1.gun;
    const selfRow1 = (w1.players || []).find((p) => p.id === c1.id);
    const lad1 = g1 && g1.ladder ? g1.ladder.find((e) => e.id === c1.id) : null;
    check('A1 welcome gun payload: mode gun, 7 stages in ladder order, winStage 6, winner null, self ladder stage0 pistol kills0',
      !!g1 && g1.mode === 'gun' && JSON.stringify(g1.stages) === JSON.stringify(GUN_STAGES) && g1.winStage === 6 && g1.winner === null
        && !!lad1 && lad1.stage === 0 && lad1.weapon === 'pistol' && lad1.kills === 0,
      `gun=${JSON.stringify(g1)}`);
    check('A2 join weapon is stage-0 pistol full mag 12 regardless of cls=scout; hp numeric scout 130; gunStage 0 on self row',
      !!selfRow1 && selfRow1.weapon === 'pistol' && selfRow1.ammo === 12 && selfRow1.gunStage === 0 && typeof w1.hp === 'number' && w1.hp === 130,
      `row=${JSON.stringify(selfRow1)} welcomeWeapon=${w1.weapon} welcomeHp=${w1.hp}`);
    check('A2b welcome dom/ctf/inf null in gun room', w1.dom === null && w1.ctf === null && w1.inf === null,
      `dom=${JSON.stringify(w1.dom)} ctf=${JSON.stringify(w1.ctf)} inf=${JSON.stringify(w1.inf)}`);
    const c2 = new Client(srv.url, 'GunJoinSecond'); clients.push(c2);
    const w2 = await c2.join({ name: 'GunJoinSecond', mode: 'gun' });
    const ids2 = (w2.gun && w2.gun.ladder || []).map((e) => e.id).sort((a, b) => a - b);
    check('A3 second joiner in ladder at stage 0 (ladder has both joiners, all stage0 pistol)',
      !!w2.gun && ids2.length === 2 && ids2[0] === Math.min(c1.id, c2.id) && ids2[1] === Math.max(c1.id, c2.id)
        && (w2.gun.ladder || []).every((e) => e.stage === 0 && e.weapon === 'pistol' && e.kills === 0),
      JSON.stringify(w2.gun && w2.gun.ladder));
    await waitFor(() => c1.snaps.length > 15, 6000, 'gun snaps');
    const badSnaps = c1.snaps.filter((s) => !s.fromWelcome && !(s.gun && s.gun.mode === 'gun' && s.dom === null && s.hp === null && s.ctf === null && s.inf === null)).length;
    check('A4 every snap carries gun + dom:null + hp:null + ctf:null + inf:null', badSnaps === 0, `snaps=${c1.snaps.length} bad=${badSnaps}`);
    const rowBad = c1.snaps.filter((s) => !s.fromWelcome && (s.players || []).some((p) => !(Number.isInteger(p.gunStage) && p.gunStage >= 0 && p.gunStage <= 6))).length;
    const sbBad = c1.snaps.filter((s) => !s.fromWelcome && (s.players || []).some((p) => p.gunStage !== 0)).length;
    check('A5 every snap player row carries integer gunStage 0..6 (all 0 before any kill)', rowBad === 0 && sbBad === 0, `badRowsSnaps=${rowBad} nonzeroSnaps=${sbBad}`);
    const alias = new Client(srv.url, 'GunAlias'); clients.push(alias);
    const wa = await alias.join({ name: 'GunAlias', mode: 'gungame' });
    check('A6 alias gungame canonicalises to gun (mode + gun payload at stage 0)', wa.mode === 'gun' && !!(wa.gun && wa.gun.mode === 'gun' && wa.team === null),
      `mode=${wa.mode} gunMode=${wa.gun && wa.gun.mode} team=${wa.team}`);
    const checkNullMode = async (name, mode, extra) => {
      const c = new Client(srv.url, name); clients.push(c);
      const w = await c.join({ name, mode });
      await waitFor(() => c.snaps.length > 8, 6000, `${mode} snaps`);
      const bad = c.snaps.filter((x) => !x.fromWelcome && x.gun !== null).length;
      const rowsZero = c.snaps.filter((s) => !s.fromWelcome && (s.players || []).some((p) => p.gunStage !== 0)).length;
      return { w, bad, rowsZero };
    };
    const f = await checkNullMode('GunSpotFfa', 'ffa');
    check('A7 ffa regression: gun null on welcome + every snap, gunStage 0 on rows', f.w.gun === null && f.bad === 0 && f.rowsZero === 0,
      `welcomeGun=${JSON.stringify(f.w.gun)} badSnaps=${f.bad} nonzeroSnaps=${f.rowsZero}`);
    const d = await checkNullMode('GunSpotDom', 'domination');
    check('A8 domination regression: gun null, dom present', d.w.gun === null && !!(d.w.dom && d.w.dom.mode === 'domination') && d.bad === 0,
      `domMode=${d.w.dom && d.w.dom.mode} badSnaps=${d.bad}`);
    const ix = await checkNullMode('GunSpotInf', 'infected');
    check('A9 infected regression: gun null, inf present', ix.w.gun === null && !!(ix.w.inf && ix.w.inf.mode === 'infected') && ix.bad === 0,
      `infMode=${ix.w.inf && ix.w.inf.mode} badSnaps=${ix.bad}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseBotFill() {
  console.log('\n[Phase BotFill] (a) BOT_FILL_TARGET=8: bots join at stage 0 pistol in gun room');
  const srv = await spawnServer(8);
  check('A10 server up (bot fill on)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const h = new Client(srv.url, 'GunBotHuman'); clients.push(h);
    const w = await h.join({ name: 'GunBotHuman', mode: 'gun' });
    await waitFor(() => h.snaps.length > 10, 6000, 'bot room snaps');
    const joinPlayers = w.players || [];
    const joinBots = joinPlayers.filter((p) => p.bot);
    const g = w.gun;
    check('A11 bot-filled gun room: >=7 bots join at stage 0, every join row stage0 pistol ammo12 (bots included), welcome ladder covers every joiner at stage 0',
      joinBots.length >= 7 && joinPlayers.every((p) => p.gunStage === 0 && p.weapon === 'pistol' && p.ammo === 12)
        && !!(g && g.ladder && g.ladder.length === joinPlayers.length && g.ladder.every((e) => e.stage === 0 && e.weapon === 'pistol')),
      `players=${joinPlayers.length} bots=${joinBots.length} ladder=${JSON.stringify(g && g.ladder)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseAdvanceDemoteLadder() {
  console.log('\n[Phase Advance/Demote/Ladder] (b) advance + (c) demote + (e) ladder ordering');
  const srv = await spawnServer(0);
  check('B0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const K = new Client(srv.url, 'GunKiller'); clients.push(K);
    await K.join({ name: 'GunKiller', mode: 'gun' });
    const V = new Client(srv.url, 'GunVictim'); clients.push(V);
    await V.join({ name: 'GunVictim', mode: 'gun' });
    const T = new Client(srv.url, 'GunThird'); clients.push(T);
    await T.join({ name: 'GunThird', mode: 'gun' });
    const kStart = K.self();
    check('B1 setup: killer at stage0 pistol ammo12 alive', !!kStart && kStart.weapon === 'pistol' && kStart.ammo === 12 && kStart.gunStage === 0 && kStart.alive === true,
      `row=${JSON.stringify(kStart)}`);
    // (b) advance: K kills V with the pistol.
    const killed1 = await killByFire(K, V, 'K kills V (advance)');
    const advK1 = K.events.filter((e) => e.kind === 'gun_advance');
    const kAfter1 = K.self();
    check('B2 advance on pistol kill: killer stage1 burstrifle ammo24 (full mag), exactly one gun_advance to killer {stage1,burstrifle}',
      killed1 && !!kAfter1 && kAfter1.gunStage === 1 && kAfter1.weapon === 'burstrifle' && kAfter1.ammo === 24 && kAfter1.alive === true
        && advK1.length === 1 && advK1[0].id === K.id && advK1[0].stage === 1 && advK1[0].weapon === 'burstrifle',
      `killed=${killed1} adv=${JSON.stringify(advK1)} row=${JSON.stringify(kAfter1)}`);
    const vAlive = await waitAlive(V, 'victim respawn after first death');
    const vRow1 = V.self();
    check('B3 victim demote floor: stage-0 death stays stage 0, respawns pistol full mag 12',
      vAlive && !!vRow1 && vRow1.gunStage === 0 && vRow1.weapon === 'pistol' && vRow1.ammo === 12,
      `alive=${vAlive} row=${JSON.stringify(vRow1)}`);
    check('B4 ladder reflects advance: killer stage1 burstrifle kills1',
      (() => { const e = ladderEntry(K, K.id); return !!e && e.stage === 1 && e.weapon === 'burstrifle' && e.kills === 1; })(),
      JSON.stringify(ladderOf(K)));
    // K kills T -> stage2 rifle.
    const killed2 = await killByFire(K, T, 'K kills T (advance 2)');
    const kAfter2 = K.self();
    const advK2 = K.events.filter((e) => e.kind === 'gun_advance');
    check('B5 second advance: killer stage2 rifle ammo30, exactly two gun_advance total',
      killed2 && !!kAfter2 && kAfter2.gunStage === 2 && kAfter2.weapon === 'rifle' && kAfter2.ammo === 30
        && advK2.length === 2 && advK2[1].stage === 2 && advK2[1].weapon === 'rifle',
      `killed=${killed2} adv=${JSON.stringify(advK2)} row=${JSON.stringify(kAfter2)}`);
    // (c) demote: V kills K (stage2 -> stage1 respawn burstrifle full).
    const killed3 = await killByFire(V, K, 'V kills K (demote)');
    const kAlive = await waitAlive(K, 'killer respawn after demote death');
    const kRow3 = K.self();
    const advV = V.events.filter((e) => e.kind === 'gun_advance');
    check('B6 demote once: stage2 victim respawns stage1 burstrifle ammo24 full (no double demote, respawn does not advance)',
      killed3 && kAlive && !!kRow3 && kRow3.gunStage === 1 && kRow3.weapon === 'burstrifle' && kRow3.ammo === 24
        && advV.length === 1 && advV[0].stage === 1,
      `killed=${killed3} alive=${kAlive} row=${JSON.stringify(kRow3)} advV=${JSON.stringify(advV)}`);
    // T kills K again (stage1 -> stage0 respawn pistol full): exact-once floor path from stage1.
    const killed4 = await killByFire(T, K, 'T kills K (demote to floor)');
    const kAlive2 = await waitAlive(K, 'killer second respawn');
    const kRow4 = K.self();
    check('B7 demote from stage1: respawns stage0 pistol ammo12 full',
      killed4 && kAlive2 && !!kRow4 && kRow4.gunStage === 0 && kRow4.weapon === 'pistol' && kRow4.ammo === 12,
      `killed=${killed4} row=${JSON.stringify(kRow4)}`);
    // (e) ladder ordering with the honest final state:
    // V{1,1} T{1,1} K{0,2} -> stage desc, kills desc, id asc => [V,T,K] (V joined before T).
    await waitFor(() => ladderOf(K).length === 3, 6000, 'final ladder');
    const lad = ladderOf(K);
    const byId = Object.fromEntries(lad.map((e) => [e.id, e]));
    const expectOrder = [V.id, T.id, K.id];
    check('B8 ladder ordering (e): exactly [V(1,1), T(1,1), K(0,2)] stage desc / kills desc / id asc, sorted copy deep-equal',
      JSON.stringify(lad.map((e) => e.id)) === JSON.stringify(expectOrder)
        && !!byId[V.id] && byId[V.id].stage === 1 && byId[V.id].kills === 1 && byId[V.id].weapon === 'burstrifle'
        && !!byId[T.id] && byId[T.id].stage === 1 && byId[T.id].kills === 1 && byId[T.id].weapon === 'burstrifle'
        && !!byId[K.id] && byId[K.id].stage === 0 && byId[K.id].kills === 2 && byId[K.id].weapon === 'pistol'
        && ladderSortedOk(lad),
      `ladder=${JSON.stringify(lad)} expectOrder=${JSON.stringify(expectOrder)}`);
    K.plan = null; V.plan = null; T.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseWinFreezeCredit() {
  console.log('\n[Phase WinFreezeCredit] (d) KLUNKER_GUN_WIN_STAGE=1: win on advance, credit once, freeze after');
  const srv = await spawnServer(0, { gunWinStage: 1 });
  check('D0 server up (winStage=1)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-600));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const regW = await postJson(srv.base, '/register', { name: 'GunWinAce', password: 'gun-win-pass-9' });
    const regL = await postJson(srv.base, '/register', { name: 'GunLoseAce', password: 'gun-lose-pass-9' });
    check('D1 accounts registered', !!(regW.body && regW.body.token && regL.body && regL.body.token), `regW=${regW.status} regL=${regL.status}`);
    const W = new Client(srv.url, 'GunWinAce'); clients.push(W);
    const ww = await W.join({ name: 'GunWinAce', mode: 'gun', token: regW.body.token });
    const L = new Client(srv.url, 'GunLoseAce'); clients.push(L);
    await L.join({ name: 'GunLoseAce', mode: 'gun', token: regL.body.token });
    const G = new Client(srv.url, 'GunGuest'); clients.push(G);
    const wg = await G.join({ name: 'GunGuest', mode: 'gun' });
    check('D2 setup: winStage seam 1 in payload, all stage0 pistol, guest career null',
      !!(ww.gun && ww.gun.winStage === 1 && ww.gun.winner === null) && (W.self() || {}).gunStage === 0 && (G.self() || {}).weapon === 'pistol' && wg.career === null,
      `gun=${JSON.stringify(ww.gun)} guestCareer=${JSON.stringify(wg.career)}`);
    const preW = await postJson(srv.base, '/login', { name: 'GunWinAce', password: 'gun-win-pass-9' });
    const preL = await postJson(srv.base, '/login', { name: 'GunLoseAce', password: 'gun-lose-pass-9' });
    check('D3 pre-match xp/wins 0 for both signed-in testers', preW.body.career.xp === 0 && preW.body.career.wins === 0 && preL.body.career.xp === 0 && preL.body.career.wins === 0,
      `W=${JSON.stringify(preW.body.career)} L=${JSON.stringify(preL.body.career)}`);
    const killed = await killByFire(W, L, 'W kills L (winning advance)');
    const won = await waitFor(() => { const g = W.gun(); return g && g.winner === W.id; }, 15000, 'gun win payload');
    const wins = W.events.filter((e) => e.kind === 'gun_win');
    const advs = W.events.filter((e) => e.kind === 'gun_advance');
    const wRow = W.self();
    check('D4 win on advance: exactly one gun_win {winner=W.id}, payload winner W.id, killer stage1 burstrifle, one gun_advance',
      killed && won && wins.length === 1 && wins[0].winner === W.id && !!wRow && wRow.gunStage === 1 && wRow.weapon === 'burstrifle'
        && advs.length === 1 && advs[0].stage === 1 && advs[0].weapon === 'burstrifle',
      `killed=${killed} won=${won} wins=${JSON.stringify(wins)} advs=${JSON.stringify(advs)} row=${JSON.stringify(wRow)}`);
    const loginW1 = await postJson(srv.base, '/login', { name: 'GunWinAce', password: 'gun-win-pass-9' });
    const loginL1 = await postJson(srv.base, '/login', { name: 'GunLoseAce', password: 'gun-lose-pass-9' });
    check('D5 credit at win: winner wins=1 xp=+25 kill +100 win =125 exactly; loser wins=0 xp=0',
      loginW1.body.career.wins === 1 && loginW1.body.career.xp === preW.body.career.xp + 125 && loginW1.body.career.level === 1 + Math.floor(loginW1.body.career.xp / 100)
        && loginL1.body.career.wins === 0 && loginL1.body.career.xp === preL.body.career.xp,
      `W=${JSON.stringify(loginW1.body.career)} L=${JSON.stringify(loginL1.body.career)}`);
    await sleep(1500);
    const loginW2 = await postJson(srv.base, '/login', { name: 'GunWinAce', password: 'gun-win-pass-9' });
    check('D6 winner credit unchanged after wait (no double win credit)', loginW2.body.career.wins === 1 && loginW2.body.career.xp === preW.body.career.xp + 125,
      JSON.stringify(loginW2.body.career));
    const dbOk = await waitFor(() => {
      try { const raw = JSON.parse(fs.readFileSync(srv.dbPath, 'utf8')); return !!(raw.careers && raw.careers.gunwinace && raw.careers.gunwinace.xp === 125 && raw.careers.gunwinace.wins === 1); } catch { return false; }
    }, 8000, 'winner career persisted');
    let guestEntry = 'unread';
    try { const raw = JSON.parse(fs.readFileSync(srv.dbPath, 'utf8')); guestEntry = raw.careers ? (raw.careers.gunguest ?? null) : null; } catch { /* keep unread */ }
    check('D7 guest gets no career entry (DB null) while winner credit persisted', dbOk && guestEntry === null, `dbWinnerPersisted=${dbOk} guestEntry=${JSON.stringify(guestEntry)}`);
    // Freeze: post-win W kills G (must NOT advance), then G kills W (must NOT demote/advance;
    // W respawns at frozen stage1). Room stays playable (both kills land).
    const postKill1 = await killByFire(W, G, 'post-win W kills G');
    const wAfterFreeze1 = W.self();
    const postKill2 = await killByFire(G, W, 'post-win G kills W');
    const wAlive = await waitAlive(W, 'winner respawn after post-win death');
    const wRowF = W.self(); const gRowF = G.self();
    const wins2 = W.events.filter((e) => e.kind === 'gun_win');
    const advs2 = W.events.filter((e) => e.kind === 'gun_advance');
    const advsG = G.events.filter((e) => e.kind === 'gun_advance');
    check('D8 freeze: post-win kills happen but no advance/demote/second win (W stays stage1 burstrifle full on respawn, G stays stage0)',
      postKill1 && postKill2 && wAlive && !!wRowF && wRowF.gunStage === 1 && wRowF.weapon === 'burstrifle' && wRowF.ammo === 24
        && !!gRowF && gRowF.gunStage === 0 && wins2.length === 1 && advs2.length === 1 && advsG.length === 0
        && !!(wAfterFreeze1 && wAfterFreeze1.gunStage === 1),
      `postKills=${postKill1}/${postKill2} wRow=${JSON.stringify(wRowF)} gRow=${JSON.stringify(gRowF)} wins=${wins2.length} advW=${advs2.length} advG=${advsG.length}`);
    const loginW3 = await postJson(srv.base, '/login', { name: 'GunWinAce', password: 'gun-win-pass-9' });
    const loginL2 = await postJson(srv.base, '/login', { name: 'GunLoseAce', password: 'gun-lose-pass-9' });
    check('D9 final credit: winner wins still 1 (post-win kill adds only +25 kill xp => 150); loser wins=0 xp=0',
      loginW3.body.career.wins === 1 && loginW3.body.career.xp === preW.body.career.xp + 150
        && loginL2.body.career.wins === 0 && loginL2.body.career.xp === preL.body.career.xp,
      `W=${JSON.stringify(loginW3.body.career)} L=${JSON.stringify(loginL2.body.career)}`);
    W.plan = null; L.plan = null; G.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.error('gun-test watchdog timeout'); process.exit(1); }, 1200000);
  try {
    await phaseJoin();
    await phaseBotFill();
    await phaseAdvanceDemoteLadder();
    await phaseWinFreezeCredit();
  } finally {
    clearTimeout(watchdog);
  }
  console.log(`\n=== gun test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures:', failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('gun-test harness error:', e && e.stack || e); process.exit(1); });
