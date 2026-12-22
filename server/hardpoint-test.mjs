// hardpoint-test.mjs — Klunker v2 HARDPOINT MODE proof harness.
// Spawns server.mjs locally (BOT_FILL_TARGET=0, scripted humans only) and
// drives real ws clients with input-only movement, on the domination /
// progression harness patterns:
//   (a) join hardpoint: welcome.mode hardpoint, team assigned, hp payload
//       (3 zones, exactly one active, scores 0), dom null; FFA join hp null
//       and domination join hp null spot-checks.
//   (b) rotation (KLUNKER_HP_ROTATE_SEC=8): activeId advances A->B, the new
//       active zone starts fresh, the inactive zone keeps its recorded
//       owner but does not score while inactive.
//   (c) capture+scoring (long rotation): sole capture progresses/flips the
//       ACTIVE zone, score rises ~1/sec while active+owned; contested
//       (enemy also inside near centre) regresses capture.
//   (d) win exactly once + freeze (KLUNKER_HP_WIN=5 seam, signed-in pair,
//       no firing -> no kill xp): one hardpoint_win, then scores/zones/
//       activeId/rotation frozen; winner wins=1 xp=+100 still single after
//       a wait, loser wins=0 xp delta 0 (isolated as in progression-test C).
//   (e) FF-off spot check in hardpoint: friendly shots consume ammo with
//       clear LOS, 0 hit events, HP unchanged (team-test method).
//   (f) alias: join mode 'hp' normalises to hardpoint welcome.
// Exit 0 = PASS, 1 = FAIL. Run: node hardpoint-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const MAP = 'depot'; // built-in fallback map: open, sparse cover (domination-test pattern)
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
async function spawnServer(botTarget, { hpWin, hpRotate } = {}) {
  const port = await freePort();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-hp-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  if (hpWin !== undefined) env.KLUNKER_HP_WIN = String(hpWin); else delete env.KLUNKER_HP_WIN;
  if (hpRotate !== undefined) env.KLUNKER_HP_ROTATE_SEC = String(hpRotate); else delete env.KLUNKER_HP_ROTATE_SEC;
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
  hp() { const l = this.snaps[this.snaps.length - 1]; return l ? l.hp : null; }
  zone(id) { const d = this.hp(); return d ? (d.zones.find((z) => z.id === id) || null) : null; }
  activeZone() { const d = this.hp(); return d ? (d.zones.find((z) => z.id === d.activeId) || null) : null; }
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined), fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), hp: ('hp' in m ? m.hp : undefined) });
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
      jump: false, crouch: false, sprint: !!inp.sprint, yaw: inp.yaw || 0, pitch: inp.pitch || 0,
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
async function pairOnFreshHpServer(tag1, tag2, opts) {
  const srv = await spawnServer(0, opts);
  const clients = [];
  const c1 = new Client(srv.url, tag1); clients.push(c1);
  const w1 = await c1.join({ name: tag1, mode: 'hardpoint' });
  const T1 = w1.team;
  const c2 = new Client(srv.url, tag2); clients.push(c2);
  await c2.join({ name: tag2, mode: 'hardpoint', team: T1 }); // refused -> opposite team
  return { srv, clients, c1, c2, w1, T1, T2: T1 === 'red' ? 'blue' : 'red' };
}

// ------------------------------------------------------------------ phases --
async function phaseJoinCapture() {
  console.log('\n[Phase Join/Capture] (a) join payloads + (c) sole/contested capture + scoring (long rotation, opponent idle at spawn)');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshHpServer('HpCapR', 'HpCapB', { hpRotate: 60 });
  check('A0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  try {
    if (!srv.up) return;
    check('A1 teams opposite red/blue', (T1 === 'red' || T1 === 'blue') && c2.team === T2, `C1=${T1} C2=${c2.team}`);
    const hp0 = w1.hp;
    check('A2 welcome.mode=hardpoint + team assigned', w1.mode === 'hardpoint' && (T1 === 'red' || T1 === 'blue'), `mode=${w1.mode} team=${T1}`);
    const actives = hp0 && Array.isArray(hp0.zones) ? hp0.zones.filter((z) => z.active) : [];
    check('A3 hp payload: 3 zones A/B/C, exactly one active, r=6, owner null, scores 0, winner null',
      !!(hp0 && hp0.mode === 'hardpoint' && Array.isArray(hp0.zones) && hp0.zones.length === 3 && hp0.zones.map((z) => z.id).join(',') === 'A,B,C' && actives.length === 1 && actives[0].id === hp0.activeId && hp0.zones.every((z) => z.r === 6 && z.owner === null && z.progress === 0 && z.captureTeam === null) && hp0.scores.red === 0 && hp0.scores.blue === 0 && hp0.winner === null && typeof hp0.rotateInSec === 'number' && hp0.rotateInSec > 0),
      JSON.stringify(hp0));
    check('A4 dom pure null on hardpoint welcome', w1.dom === null, `dom=${JSON.stringify(w1.dom)}`);
    const wps = (w1.mapDef && w1.mapDef.waypoints) || [];
    check('A5 zones snapped exactly onto waypoints', !!(hp0 && hp0.zones.every((z) => wps.some((w) => w.x === z.x && w.z === z.z))), hp0 ? hp0.zones.map((z) => `${z.id}(${z.x},${z.z})`).join(' ') : '?');
    await waitFor(() => c1.snaps.length > 15, 6000, 'Hp snaps');
    const badSnaps = c1.snaps.filter((s) => !s.fromWelcome && !(s.hp && s.hp.mode === 'hardpoint' && Array.isArray(s.hp.zones) && s.hp.zones.length === 3 && s.hp.zones.filter((z) => z.active).length === 1 && s.dom === null)).length;
    check('A6 every snap carries hp (3 zones, 1 active) and dom:null', badSnaps === 0, `snaps=${c1.snaps.length} bad=${badSnaps}`);

    const active0 = hp0.zones.find((z) => z.id === hp0.activeId);
    const centre = { x: active0.x, z: active0.z };
    const AID = active0.id;
    // Stage c2 just OUTSIDE the zone (7.5m from centre, not inside a cover
    // box) before c1 starts capturing, so the contested arrival lands
    // mid-capture instead of after a long walk from spawn flips the zone.
    const boxes0 = (w1.mapDef && w1.mapDef.boxes) || [];
    const inBox = (pt) => boxes0.some((b) => pt.x > b.x - 0.5 && pt.x < b.x + (b.w || 1) + 0.5 && pt.z > b.z - 0.5 && pt.z < b.z + (b.d || 1) + 0.5);
    const stageCands = [{ x: centre.x, z: centre.z + 7.5 }, { x: centre.x, z: centre.z - 7.5 }, { x: centre.x + 7.5, z: centre.z }, { x: centre.x - 7.5, z: centre.z }].filter((pt) => !inBox(pt));
    const c2spawn = c1.other(c2.id) || { x: 0, z: 0 };
    stageCands.sort((a, b) => distXZ(a, c2spawn) - distXZ(b, c2spawn));
    const staging = stageCands[0] || { x: centre.x, z: centre.z + 7.5 };
    c2.plan = holdPlan(staging);
    const staged = await waitFor(() => { const o = c1.other(c2.id); return o && distXZ(o, staging) < 1.2 && distXZ(o, centre) > 6.2; }, 25000, 'c2 staged outside zone');
    check('C1b opponent staged just outside ACTIVE zone (reachable contest)', staged, `staging=(${staging.x},${staging.z}) dist=${c1.other(c2.id) ? distXZ(c1.other(c2.id), centre).toFixed(1) : '?'}`);
    c1.plan = holdPlan(centre); // c2 staged outside r=6: holder captures sole
    const seenProgress = await waitFor(() => { const z = c1.zone(AID); return z && z.active && z.captureTeam === T1 && z.progress >= 0.3 && z.progress < 1 && z.owner === null; }, 30000, 'active capture progress');
    check('C1 sole presence progresses ACTIVE capture (captureTeam+progress in 0..1)', seenProgress, JSON.stringify(c1.zone(AID)));

    // Contested: enemy also walks to the exact centre (within 2m) while c1
    // still holds it. Progress must regress and never flip to the enemy.
    c2.plan = drivePlan(c1.id, 1.0); // anti-stuck drive onto the holder at the centre
    const bothAtCentre = await waitFor(() => {
      const h = c1.self(), o = c1.other(c2.id);
      return h && o && distXZ(h, centre) <= 2 && distXZ(o, centre) <= 2;
    }, 30000, 'both teams within 2m of active centre');
    check('C2 contested setup: both alive within 2m of ACTIVE centre', bothAtCentre, `hDist=${c1.self() ? distXZ(c1.self(), centre).toFixed(2) : '?'} oDist=${c1.other(c2.id) ? distXZ(c1.other(c2.id), centre).toFixed(2) : '?'}`);
    let flippedToOpp = false, maxOppProgress = 0, contestedFrames = 0, sawZeroAfterProgress = false;
    const cStart = Date.now();
    while (Date.now() - cStart < 3500) {
      const h = c1.self(), o = c1.other(c2.id);
      // Genuinely contested per the server rule: both teams inside r=6 AND
      // either team's nearest player within 2m of the centre.
      const locked = h && o && distXZ(h, centre) <= 6 && distXZ(o, centre) <= 6 && Math.min(distXZ(h, centre), distXZ(o, centre)) <= 2;
      const z = c1.zone(AID);
      if (locked && z && z.active) {
        contestedFrames += 1;
        if (z.owner === T2) flippedToOpp = true;
        if (z.captureTeam === T2) maxOppProgress = Math.max(maxOppProgress, z.progress);
        if (z.progress === 0 && z.captureTeam === null && z.owner === null) sawZeroAfterProgress = true;
      }
      await sleep(100);
    }
    check('C3 contested frames sampled (geometry held)', contestedFrames >= 15, `contestedFrames=${contestedFrames}`);
    check('C4 contested: opponent never flips/progresses, capture regresses to 0', !flippedToOpp && maxOppProgress === 0 && sawZeroAfterProgress && c1.zone(AID).owner !== T2, `zone=${JSON.stringify(c1.zone(AID))} maxOppProgress=${maxOppProgress} sawZero=${sawZeroAfterProgress}`);

    const farPt = wps.slice().sort((a, b) => distXZ(b, centre) - distXZ(a, centre))[0];
    c2.plan = holdPlan(farPt); // opponent leaves; holder sole again -> flips
    const flipped = await waitFor(() => { const z = c1.zone(AID); return z && z.active && z.owner === T1; }, 30000, 'active flips to holder once opponent leaves');
    check('C5 sole capture flips ACTIVE owner to holder team', flipped, JSON.stringify(c1.zone(AID)));
    const d0 = c1.hp();
    await sleep(3000);
    const d1 = c1.hp();
    const dOwn = d1.scores[T1] - d0.scores[T1];
    const dOpp = d1.scores[T2] - d0.scores[T2];
    check('C6 scoring ~1 pt/sec for ACTIVE owned zone', dOwn >= 2.2 && dOwn <= 3.8 && d1.activeId === AID, `owner delta ${dOwn.toFixed(2)} in 3.0s (${JSON.stringify(d0.scores)} -> ${JSON.stringify(d1.scores)}) active=${d1.activeId}`);
    check('C7 opponent score delta 0 in same window', Math.abs(dOpp) < 0.01, `opp delta ${dOpp.toFixed(2)} scores=${JSON.stringify(d1.scores)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseRotation() {
  console.log('\n[Phase Rotation] (b) KLUNKER_HP_ROTATE_SEC=8: A->B advance, fresh new active, inactive keeps owner but does not score');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshHpServer('HpRotR', 'HpRotB', { hpRotate: 8 });
  check('R0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  try {
    if (!srv.up) return;
    const hp0 = w1.hp;
    const first = hp0.zones.find((z) => z.id === hp0.activeId);
    const firstId = first.id;
    const centre = { x: first.x, z: first.z };
    c1.plan = holdPlan(centre); // c2 idle at spawn
    const captured = await waitFor(() => { const z = c1.zone(firstId); return z && z.active && z.owner === T1; }, 20000, 'first active captured before rotation');
    check(`R1 first ACTIVE zone ${firstId} captured by holder team before rotation`, captured, JSON.stringify(c1.zone(firstId)));
    const rotated = await waitFor(() => { const h = c1.hp(); return h && h.activeId !== firstId; }, 20000, 'activeId advances');
    const hRot = c1.hp();
    const newActive = hRot ? hRot.zones.find((z) => z.id === hRot.activeId) : null;
    const oldZone = hRot ? hRot.zones.find((z) => z.id === firstId) : null;
    const expectNext = firstId === 'A' ? 'B' : (firstId === 'B' ? 'C' : 'A');
    check('R2 activeId advanced A->B (next in rotation)', rotated && hRot.activeId === expectNext, `was=${firstId} now=${hRot && hRot.activeId}`);
    check('R3 new ACTIVE zone starts fresh (owner null, progress 0, captureTeam null, active)', !!(newActive && newActive.active && newActive.owner === null && newActive.progress === 0 && newActive.captureTeam === null), JSON.stringify(newActive));
    check('R4 previous zone inactive but keeps recorded owner/progress in payload', !!(oldZone && !oldZone.active && oldZone.owner === T1), JSON.stringify(oldZone));
    // c1 still stands on the now-inactive zone; it must NOT score while inactive.
    const s0 = c1.hp().scores[T1];
    const s0opp = c1.hp().scores[T2];
    await sleep(3000);
    const s1hp = c1.hp();
    check('R5 inactive zone does not score (holder delta 0 while it is inactive + new active unowned)', rotated && s1hp.activeId === expectNext && Math.abs((s1hp.scores[T1] - s0)) < 0.01 && Math.abs((s1hp.scores[T2] - s0opp)) < 0.01, `scores ${s0}->${s1hp.scores[T1]} opp ${s0opp}->${s1hp.scores[T2]} active=${s1hp.activeId}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseWin() {
  console.log('\n[Phase Win] (d) KLUNKER_HP_WIN=5 seam (long rotation): exactly one hardpoint_win + freeze + career credit exactly once');
  const srv = await spawnServer(0, { hpWin: 5, hpRotate: 60 });
  check('W0 server up (hp win=5, no bots)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-600));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const regW = await postJson(srv.base, '/register', { name: 'HpWinAce', password: 'hp-win-pass-9' });
    const regL = await postJson(srv.base, '/register', { name: 'HpLoseAce', password: 'hp-lose-pass-9' });
    check('W1 both accounts registered', !!(regW.body && regW.body.token && regL.body && regL.body.token), `regW=${regW.status} regL=${regL.status}`);
    const w = new Client(srv.url, 'HpWinAce'); clients.push(w);
    const ww = await w.join({ name: 'HpWinAce', mode: 'hardpoint', token: regW.body.token });
    const RED = ww.team, BLU = RED === 'red' ? 'blue' : 'red';
    const l = new Client(srv.url, 'HpLoseAce'); clients.push(l);
    await l.join({ name: 'HpLoseAce', mode: 'hardpoint', token: regL.body.token, team: RED }); // refused -> loser team
    check('W2 accounts on opposite teams', (RED === 'red' || RED === 'blue') && l.team === BLU, `winnerTeam=${RED} loserTeam=${l.team}`);
    const preW = await postJson(srv.base, '/login', { name: 'HpWinAce', password: 'hp-win-pass-9' });
    const preL = await postJson(srv.base, '/login', { name: 'HpLoseAce', password: 'hp-lose-pass-9' });
    check('W3 pre-match xp/wins are 0 for both', preW.body.career.xp === 0 && preW.body.career.wins === 0 && preL.body.career.xp === 0 && preL.body.career.wins === 0,
      `W=${JSON.stringify(preW.body.career)} L=${JSON.stringify(preL.body.career)}`);
    const active0 = ww.hp.zones.find((z) => z.id === ww.hp.activeId);
    const centre = { x: active0.x, z: active0.z };
    w.plan = holdPlan(centre); // loser idle; winner sole-captures the active zone, nobody fires -> no kill xp
    const won = await waitFor(() => { const h = w.hp(); return h && h.winner === RED; }, 40000, 'hardpoint reaches win threshold');
    check('W4 winner set when ACTIVE score reaches threshold', won, JSON.stringify(w.hp() && { scores: w.hp().scores, winner: w.hp().winner, activeId: w.hp().activeId }));
    const winEvents = w.events.filter((e) => e.kind === 'hardpoint_win');
    check('W5 hardpoint_win emitted once with winner+scores', winEvents.length === 1 && winEvents[0].winner === RED && winEvents[0].scores && winEvents[0].scores[RED] >= 5, JSON.stringify(winEvents));
    const hWin = w.hp();
    check('W6 payload frozen-shape at win: winner set, rotateInSec 0', !!(hWin && hWin.winner === RED && hWin.rotateInSec === 0), JSON.stringify(hWin && { winner: hWin.winner, rotateInSec: hWin.rotateInSec, scores: hWin.scores }));
    const frozenScores = { ...hWin.scores };
    const frozenActive = hWin.activeId;
    const frozenOwner = w.zone(active0.id) && w.zone(active0.id).owner;
    l.plan = holdPlan(centre); // loser stands on the zone post-win: capture must stay frozen
    const oppReached = await waitFor(() => { const o = w.other(l.id); return o && distXZ(o, centre) <= 1.5; }, 20000, 'loser reaches active centre post-win');
    check('W7 loser reached active centre post-win (freeze test non-vacuous)', oppReached, `oppDist=${w.other(l.id) ? distXZ(w.other(l.id), centre).toFixed(1) : '?'}`);
    await sleep(2600);
    const hAfter = w.hp();
    check('W8 scores frozen after win', !!(hAfter && hAfter.scores.red === frozenScores.red && hAfter.scores.blue === frozenScores.blue), `scores ${JSON.stringify(frozenScores)} -> ${JSON.stringify(hAfter && hAfter.scores)}`);
    const zAfter = w.zone(active0.id);
    check('W9 zones + activeId frozen after win (no recapture, no rotation)', !!(hAfter && hAfter.activeId === frozenActive && zAfter && zAfter.owner === frozenOwner && frozenOwner === RED && hAfter.rotateInSec === 0), `active=${hAfter && hAfter.activeId} zone=${JSON.stringify(zAfter)}`);
    const winCount2 = w.events.filter((e) => e.kind === 'hardpoint_win').length;
    check('W10 hardpoint_win still exactly once after freeze window', winCount2 === 1, `count=${winCount2}`);
    w.plan = null; l.plan = null;
    const loginW = await postJson(srv.base, '/login', { name: 'HpWinAce', password: 'hp-win-pass-9' });
    check('W11 winner wins=1 xp=+100 (isolated from kill xp)', loginW.body.career.xp === preW.body.career.xp + 100 && loginW.body.career.wins === 1 && loginW.body.career.level === 1 + Math.floor(loginW.body.career.xp / 100),
      `pre=${JSON.stringify(preW.body.career)} post=${JSON.stringify(loginW.body.career)}`);
    await sleep(2500);
    const loginW2 = await postJson(srv.base, '/login', { name: 'HpWinAce', password: 'hp-win-pass-9' });
    check('W12 winner xp/wins unchanged after further wait (no double credit)', loginW2.body.career.xp === preW.body.career.xp + 100 && loginW2.body.career.wins === 1, JSON.stringify(loginW2.body.career));
    const loginL = await postJson(srv.base, '/login', { name: 'HpLoseAce', password: 'hp-lose-pass-9' });
    check('W13 loser wins=0 xp delta 0', loginL.body.career.xp === preL.body.career.xp && loginL.body.career.wins === 0, `pre=${JSON.stringify(preL.body.career)} post=${JSON.stringify(loginL.body.career)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseFireSpots() {
  console.log('\n[Phase Fire/Spots] (e) friendly-fire OFF in hardpoint; (a) ffa/domination hp-null spot-checks; (f) hp alias');
  const srv = await spawnServer(0, { hpRotate: 60 });
  check('F0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const s = new Client(srv.url, 'HpFireS'); clients.push(s);
    const ws0 = await s.join({ name: 'HpFireS', mode: 'hardpoint' });
    const TS = ws0.team;
    const e = new Client(srv.url, 'HpFireE'); clients.push(e);
    await e.join({ name: 'HpFireE', mode: 'hardpoint', team: TS }); // refused -> enemy
    const f = new Client(srv.url, 'HpFireF'); clients.push(f);
    await f.join({ name: 'HpFireF', mode: 'hardpoint', team: TS }); // honoured -> friendly
    console.log(`  info teams: S=${s.team} F=${f.team} E=${e.team}`);
    check('F1 hardpoint teams assigned (S==F != E)', s.team === TS && f.team === TS && e.team !== TS && (e.team === 'red' || e.team === 'blue'), `S=${s.team} F=${f.team} E=${e.team}`);
    e.plan = holdPlan({ x: 6, z: 6 }); // evacuate enemy from spawn cover (team-test pattern)
    const fr = await fireAt(s, f, 2, 'F2 friendly');
    check('F2 friendly shots fired (ammo consumed, LOS clear)', fr.ammoAfter !== null && fr.ammoBefore !== undefined && fr.ammoAfter < fr.ammoBefore && fr.stats.clearShots >= 1, `ammo ${fr.ammoBefore}->${fr.ammoAfter} stats=${JSON.stringify(fr.stats)}`);
    check('F3 friendly fire OFF in hardpoint: no hit event, HP unchanged', fr.hits === 0 && fr.hpBefore !== null && fr.hpAfter === fr.hpBefore, `hits=${fr.hits} hp ${fr.hpBefore}->${fr.hpAfter}`);
    s.plan = null; e.plan = null; f.plan = null;

    const alias = new Client(srv.url, 'HpAlias'); clients.push(alias);
    const wa = await alias.join({ name: 'HpAlias', mode: 'hp' });
    check('T1 alias hp normalises to hardpoint (welcome.mode + hp present, dom null)', wa.mode === 'hardpoint' && !!(wa.hp && wa.hp.mode === 'hardpoint' && Array.isArray(wa.hp.zones) && wa.hp.zones.length === 3) && wa.dom === null && (wa.team === 'red' || wa.team === 'blue'), `mode=${wa.mode} team=${wa.team} hpMode=${wa.hp && wa.hp.mode}`);

    const f1 = new Client(srv.url, 'HpSpotFfa'); clients.push(f1);
    const wf1 = await f1.join({ name: 'HpSpotFfa', mode: 'ffa' });
    await waitFor(() => f1.snaps.length > 8, 6000, 'ffa snaps');
    const fBad = f1.snaps.filter((x) => !x.fromWelcome && x.hp !== null).length;
    check('T2 ffa regression: snap hp=null + dom=null (welcome hp stays the historical numeric health field)', typeof wf1.hp === 'number' && wf1.dom === null && fBad === 0, `welcomeHp=${JSON.stringify(wf1.hp)} badSnaps=${fBad}`);

    const d1 = new Client(srv.url, 'HpSpotDom'); clients.push(d1);
    const wd1 = await d1.join({ name: 'HpSpotDom', mode: 'domination' });
    await waitFor(() => d1.snaps.length > 8, 6000, 'domination snaps');
    const dBad = d1.snaps.filter((x) => !x.fromWelcome && x.hp !== null).length;
    check('T3 domination regression: snap hp=null, dom present (welcome hp stays numeric health)', typeof wd1.hp === 'number' && !!(wd1.dom && wd1.dom.mode === 'domination') && dBad === 0, `welcomeHp=${JSON.stringify(wd1.hp)} domMode=${wd1.dom && wd1.dom.mode} badSnaps=${dBad}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 300000);
  console.log(`klunker hardpoint test — map=${MAP} (built-in fallback geometry)`);
  await phaseJoinCapture();
  await phaseRotation();
  await phaseWin();
  await phaseFireSpots();
  clearTimeout(watchdog);
  console.log(`\n=== hardpoint test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
