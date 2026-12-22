// domination-test.mjs — Klunker v2 DOMINATION MODE proof harness.
// Spawns server.mjs locally (BOT_FILL_TARGET=0, scripted humans only) and
// drives real ws clients with input-only movement:
//   Phase Dom (default KLUNKER_DOM_WIN=100): zones present + snapped to
//     waypoints on welcome/snap, sole capture flips owner after ~1.5s,
//     contested (opponent within 2m of centre) does not flip owner,
//     recapture by the other team, scoring ~1 pt/sec/zone, enemy damage
//     lands and friendly fire is OFF inside domination, ffa + teams
//     regression (dom:null, teams agg, damage works).
//   Phase Win (KLUNKER_DOM_WIN=5 env seam): first to threshold emits
//     exactly one domination_win event, then scores/zones freeze while
//     the room stays playable.
// Exit 0 = PASS, 1 = FAIL. Run: node domination-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const MAP = 'depot'; // built-in fallback map: open, sparse cover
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
async function spawnServer(botTarget, domWin) {
  const port = await freePort();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-dom-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  if (domWin !== undefined) env.KLUNKER_DOM_WIN = String(domWin); else delete env.KLUNKER_DOM_WIN;
  const child = spawn(process.execPath, ['server.mjs'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const up = await waitHealth(port);
  return { child, port, url: `ws://127.0.0.1:${port}/`, up, log: () => log };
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
  dom() { const l = this.snaps[this.snaps.length - 1]; return l ? l.dom : null; }
  zone(id) { const d = this.dom(); return d ? (d.zones.find((z) => z.id === id) || null) : null; }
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined), fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, dom: ('dom' in m ? m.dom : undefined) });
        if (this.snaps.length > 1200) this.snaps.splice(0, this.snaps.length - 1200);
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
        let t1 = (lo[ax] - from[ax]) / d[ax];
        let t2 = (hi[ax] - from[ax]) / d[ax];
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

// ------------------------------------------------------------------ phases --

async function pairOnFreshDomServer(tagR, tagB) {
  const srv = await spawnServer(0, undefined);
  const clients = [];
  const c1 = new Client(srv.url, tagR); clients.push(c1);
  const w1 = await c1.join({ name: tagR, mode: 'domination' });
  const T1 = w1.team;
  const c2 = new Client(srv.url, tagB); clients.push(c2);
  await c2.join({ name: tagB, mode: 'domination', team: T1 }); // refused -> opposite team
  return { srv, clients, c1, c2, w1, T1, T2: T1 === 'red' ? 'blue' : 'red' };
}

async function phaseCapture() {
  console.log('\n[Phase Capture] zones/snapping/sole capture/scoring (fresh room, opponent idle at spawn)');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshDomServer('CapR', 'CapB');
  check('C0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  try {
    if (!srv.up) return;
    check('C1 teams opposite red/blue', (T1 === 'red' || T1 === 'blue') && c2.team === T2, `C1=${T1} C2=${c2.team}`);
    const dom0 = w1.dom;
    const wps = (w1.mapDef && w1.mapDef.waypoints) || [];
    check('C2 welcome.dom present, mode=domination', !!(dom0 && dom0.mode === 'domination'), JSON.stringify(dom0 && { mode: dom0.mode, scores: dom0.scores, winner: dom0.winner }));
    check('C3 welcome zones A/B/C r=6 owner=null scores 0 winner null', !!(dom0 && Array.isArray(dom0.zones) && dom0.zones.length === 3 && dom0.zones.map((z) => z.id).join(',') === 'A,B,C' && dom0.zones.every((z) => z.r === 6 && z.owner === null && z.progress === 0 && z.captureTeam === null) && dom0.scores.red === 0 && dom0.scores.blue === 0 && dom0.winner === null), JSON.stringify(dom0 && dom0.zones));
    check('C4 zones snapped exactly onto waypoints', !!(dom0 && dom0.zones.every((z) => wps.some((w) => w.x === z.x && w.z === z.z))), dom0 ? dom0.zones.map((z) => `${z.id}(${z.x},${z.z})`).join(' ') : '?');
    check('C5 zones ordered west<centre<east (A.x<B.x<C.x)', !!(dom0 && dom0.zones[0].x < dom0.zones[1].x && dom0.zones[1].x < dom0.zones[2].x), dom0 ? dom0.zones.map((z) => z.x).join(',') : '?');
    await waitFor(() => c1.snaps.length > 15, 6000, 'Cap snaps');
    const badDomSnaps = c1.snaps.filter((s) => !s.fromWelcome && !(s.dom && s.dom.mode === 'domination' && Array.isArray(s.dom.zones) && s.dom.zones.length === 3)).length;
    check('C6 every snap carries dom payload (3 zones)', badDomSnaps === 0, `snaps=${c1.snaps.length} bad=${badDomSnaps}`);

    const zoneB = dom0.zones[1];
    const centreB = { x: zoneB.x, z: zoneB.z };
    c1.plan = holdPlan(centreB); // c2 stays idle at spawn (all spawns >6m from every zone)
    const seenProgress = await waitFor(() => { const z = c1.zone('B'); return z && z.captureTeam === T1 && z.progress > 0 && z.progress < 1 && z.owner === null; }, 30000, 'B capture progress');
    check('C7 sole presence progresses capture (captureTeam+progress in 0..1)', seenProgress, JSON.stringify(c1.zone('B')));
    const flipped = await waitFor(() => { const z = c1.zone('B'); return z && z.owner === T1; }, 15000, 'B flips to holder team');
    check('C8 sole capture flips owner to holder team', flipped, JSON.stringify(c1.zone('B')));
    const d0 = c1.dom();
    await sleep(3000);
    const d1 = c1.dom();
    const dOwn = d1.scores[T1] - d0.scores[T1];
    const dOpp = d1.scores[T2] - d0.scores[T2];
    check('C9 scoring ~1 pt/sec for 1 owned zone', dOwn >= 2.2 && dOwn <= 3.8, `owner score delta ${dOwn.toFixed(2)} in 3.0s (${JSON.stringify(d0.scores)} -> ${JSON.stringify(d1.scores)})`);
    check('C10 opponent score delta 0 in same window (no zones)', Math.abs(dOpp) < 0.01, `opp delta ${dOpp.toFixed(2)} scores=${JSON.stringify(d1.scores)}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseContested() {
  console.log('\n[Phase Contested] opponent within 2m of centre blocks flip; sole recapture after holder leaves (zone A)');
  const { srv, clients, c1, c2, w1, T1, T2 } = await pairOnFreshDomServer('ConR', 'ConB');
  check('K0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  try {
    if (!srv.up) return;
    const zoneA = w1.dom.zones[0];
    const centreA = { x: zoneA.x, z: zoneA.z };
    const edgePt = { x: centreA.x + 5, z: centreA.z }; // inside r=6, 5m from centre
    const wps = w1.mapDef.waypoints || [];
    const farPt = wps.slice().sort((a, b) => distXZ(b, centreA) - distXZ(a, centreA))[0];
    console.log(`  info zoneA=(${centreA.x},${centreA.z}) edge=(${edgePt.x},${edgePt.z}) far=(${farPt.x},${farPt.z}) T1=${T1} T2=${T2}`);
    c1.plan = holdPlan(centreA); // holder starts capturing A alone (c2 idle at spawn)
    const progressing = await waitFor(() => { const z = c1.zone('A'); return z && z.captureTeam === T1 && z.progress >= 0.3 && z.owner === null; }, 30000, 'A capture progressing for holder');
    check('K1 sole holder progresses A toward capture (progress>=0.3, owner null)', progressing, JSON.stringify(c1.zone('A')));
    c2.plan = holdPlan(centreA); // opponent walks to the exact centre, inside 2m
    const bothAtCentre = await waitFor(() => {
      const h = c1.self(), o = c1.other(c2.id);
      return h && o && distXZ(h, centreA) <= 2 && distXZ(o, centreA) <= 2;
    }, 30000, 'both teams within 2m of A centre');
    check('K2 contested setup: both alive within 2m of centre', bothAtCentre, `holderDist=${c1.self() ? distXZ(c1.self(), centreA).toFixed(2) : '?'} oppDist=${c1.other(c2.id) ? distXZ(c1.other(c2.id), centreA).toFixed(2) : '?'}`);
    // While both stay at the centre: progress must REGRESS to 0, captureTeam
    // clears, and the zone must never flip to the opponent. Sample only
    // frames where the contested geometry genuinely holds (non-vacuous).
    let flippedToOpp = false, maxOppProgress = 0, contestedFrames = 0, sawZeroAfterProgress = false;
    const cStart = Date.now();
    while (Date.now() - cStart < 3000) {
      const h = c1.self(), o = c1.other(c2.id);
      const locked = h && o && distXZ(h, centreA) <= 2 && distXZ(o, centreA) <= 2;
      const z = c1.zone('A');
      if (locked && z) {
        contestedFrames += 1;
        if (z.owner === T2) flippedToOpp = true;
        if (z.captureTeam === T2) maxOppProgress = Math.max(maxOppProgress, z.progress);
        if (z.progress === 0 && z.captureTeam === null) sawZeroAfterProgress = true;
      }
      await sleep(100);
    }
    check('K3 contested frames sampled (geometry held)', contestedFrames >= 15, `contestedFrames=${contestedFrames}`);
    check('K4 contested: opponent never flips/progresses, capture regresses to 0', !flippedToOpp && maxOppProgress === 0 && sawZeroAfterProgress && c1.zone('A') && c1.zone('A').owner !== T2 && c1.zone('A').progress === 0, `zoneA=${JSON.stringify(c1.zone('A'))} maxOppProgress=${maxOppProgress} sawZero=${sawZeroAfterProgress}`);
    c2.plan = holdPlan(farPt); // opponent leaves; holder sole again -> flips to holder
    const soleFlip = await waitFor(() => { const z = c1.zone('A'); return z && z.owner === T1; }, 30000, 'A flips to holder once opponent leaves');
    check('K5 sole capture flips A to holder team after opponent leaves', soleFlip, JSON.stringify(c1.zone('A')));
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseFireReg() {
  console.log('\n[Phase Fire] domination friendly-fire OFF + enemy damage; ffa/teams regression');
  const srv = await spawnServer(0, undefined);
  check('F0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const s = new Client(srv.url, 'FireS'); clients.push(s);
    const ws0 = await s.join({ name: 'FireS', mode: 'domination' });
    const TS = ws0.team;
    const e = new Client(srv.url, 'FireE'); clients.push(e);
    await e.join({ name: 'FireE', mode: 'domination', team: TS }); // refused -> enemy
    const f = new Client(srv.url, 'FireF'); clients.push(f);
    await f.join({ name: 'FireF', mode: 'domination', team: TS }); // honoured -> friendly
    console.log(`  info teams: S=${s.team} F=${f.team} E=${e.team}`);
    check('F1 domination teams assigned (S==F != E)', s.team === TS && f.team === TS && e.team !== TS && (e.team === 'red' || e.team === 'blue'), `S=${s.team} F=${f.team} E=${e.team}`);
    e.plan = holdPlan({ x: 6, z: 6 }); // evacuate enemy from spawn cover box to open ground (team-test pattern)

    const fr = await fireAt(s, f, 2, 'F2 friendly');
    check('F2 friendly shots fired (ammo consumed, LOS clear)', fr.ammoAfter !== null && fr.ammoBefore !== undefined && fr.ammoAfter < fr.ammoBefore && fr.stats.clearShots >= 1, `ammo ${fr.ammoBefore}->${fr.ammoAfter} stats=${JSON.stringify(fr.stats)}`);
    check('F2b friendly fire OFF in domination: no hit event, HP unchanged', fr.hits === 0 && fr.hpBefore !== null && fr.hpAfter === fr.hpBefore, `hits=${fr.hits} hp ${fr.hpBefore}->${fr.hpAfter}`);

    const en = await fireAt(s, e, 2, 'F3 enemy');
    check('F3 enemy shots fired (ammo consumed, LOS clear)', en.ammoAfter !== null && en.ammoBefore !== undefined && en.ammoAfter < en.ammoBefore && en.stats.clearShots >= 1, `ammo ${en.ammoBefore}->${en.ammoAfter} stats=${JSON.stringify(en.stats)}`);
    check('F3b enemy fire lands in domination: hit event + HP drop', en.hits >= 1 && en.hpBefore !== null && en.hpAfter !== null && en.hpAfter < en.hpBefore, `hits=${en.hits} hp ${en.hpBefore}->${en.hpAfter}`);
    [s, e, f].forEach((c) => { c.plan = null; });

    console.log('\n[Reg] ffa + teams on same instance');
    const f1 = new Client(srv.url, 'RegF1'); clients.push(f1);
    const wf1 = await f1.join({ name: 'RegF1', mode: 'ffa' });
    const f2 = new Client(srv.url, 'RegF2'); clients.push(f2);
    await f2.join({ name: 'RegF2', mode: 'ffa' });
    await waitFor(() => f1.snaps.length > 12, 6000, 'ffa snaps');
    const fSnapBad = f1.snaps.filter((s2) => !s2.fromWelcome && s2.dom !== null).length;
    check('R1 ffa regression: welcome/snaps dom=null, team=null everywhere', wf1.dom === null && fSnapBad === 0 && wf1.team === null && f1.snaps[f1.snaps.length - 1].players.every((p) => p.team === null), `welcomeDom=${JSON.stringify(wf1.dom)} badSnaps=${fSnapBad}`);
    const fr2 = await fireAt(f1, f2, 2, 'R2 ffa');
    check('R2 ffa damage works (hit + HP drop, LOS clear)', fr2.hits >= 1 && fr2.hpBefore !== null && fr2.hpAfter !== null && fr2.hpAfter < fr2.hpBefore && fr2.stats.clearShots >= 1, `hits=${fr2.hits} hp ${fr2.hpBefore}->${fr2.hpAfter}`);
    f1.plan = null;

    const g1 = new Client(srv.url, 'RegT1'); clients.push(g1);
    const wg1 = await g1.join({ name: 'RegT1', mode: 'teams' });
    const g2 = new Client(srv.url, 'RegT2'); clients.push(g2);
    const wg2 = await g2.join({ name: 'RegT2', mode: 'teams', team: wg1.team });
    await waitFor(() => g1.snaps.length > 12, 6000, 'teams snaps');
    const tSnapBad = g1.snaps.filter((s2) => !s2.fromWelcome && s2.dom !== null).length;
    const tLast = g1.snaps[g1.snaps.length - 1];
    check('R3 teams regression: dom=null, mode=teams, teams agg present, opposite teams', wg1.dom === null && wg2.dom === null && tSnapBad === 0 && g2.team !== g1.team && !!(tLast.teams && tLast.teams.mode === 'teams'), `badSnaps=${tSnapBad} teams=${JSON.stringify(tLast.teams)} T1=${g1.team} T2=${g2.team}`);
    g2.plan = holdPlan({ x: 6, z: 6 }); // evacuate enemy target from spawn cover
    const tr = await fireAt(g1, g2, 2, 'R4 teams enemy');
    check('R4 teams enemy damage works (hit + HP drop, LOS clear)', tr.hits >= 1 && tr.hpBefore !== null && tr.hpAfter !== null && tr.hpAfter < tr.hpBefore && tr.stats.clearShots >= 1, `hits=${tr.hits} hp ${tr.hpBefore}->${tr.hpAfter}`);
    g1.plan = null; g2.plan = null;
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseWin() {
  console.log('\n[Phase Win] KLUNKER_DOM_WIN=5 seam: win event once + freeze (default remains 100, see D-phase)');
  const srv = await spawnServer(0, 5);
  check('W0 server up (win=5)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const r1 = new Client(srv.url, 'WinR1'); clients.push(r1);
    const w1 = await r1.join({ name: 'WinR1', mode: 'domination' });
    const RED = w1.team, BLU = RED === 'red' ? 'blue' : 'red';
    const b1 = new Client(srv.url, 'WinB1'); clients.push(b1);
    await b1.join({ name: 'WinB1', mode: 'domination', team: RED });
    const zones = w1.dom.zones;
    const centreA = { x: zones[0].x, z: zones[0].z };
    const wps = w1.mapDef.waypoints || [];
    const farPt = wps.slice().sort((a, b) => distXZ(b, centreA) - distXZ(a, centreA))[0] || { x: 14, z: 14 };
    r1.plan = holdPlan(centreA); // b1 idle at spawn
    const won = await waitFor(() => { const d = r1.dom(); return d && d.winner === RED; }, 40000, 'domination reaches win threshold');
    check('W1 winner set when score reaches threshold', won, JSON.stringify(r1.dom() && { scores: r1.dom().scores, winner: r1.dom().winner }));
    const winEvents = r1.events.filter((e) => e.kind === 'domination_win');
    check('W2 domination_win emitted once with winner+scores', winEvents.length === 1 && winEvents[0].winner === RED && winEvents[0].scores && winEvents[0].scores[RED] >= 5, JSON.stringify(winEvents));
    check('W3 winner score >= threshold (5) in dom payload', !!(r1.dom() && r1.dom().scores[RED] >= 5), JSON.stringify(r1.dom() && r1.dom().scores));

    // freeze: scores + zones stop even if the other team stands on the zone
    const frozenScore = r1.dom().scores[RED];
    const frozenOwner = r1.zone('A').owner;
    r1.plan = holdPlan(farPt);
    b1.plan = holdPlan(centreA);
    const oppReached = await waitFor(() => { const o = r1.other(b1.id); return o && distXZ(o, centreA) <= 1.5; }, 20000, 'opponent reaches A centre post-win');
    check('W5a opponent reached zone centre post-win (freeze test non-vacuous)', oppReached, `oppDist=${r1.other(b1.id) ? distXZ(r1.other(b1.id), centreA).toFixed(1) : '?'}`);
    await sleep(2600);
    const dAfter = r1.dom();
    check('W4 scores frozen after win (room still snaps)', !!dAfter && dAfter.scores[RED] === frozenScore, `score ${frozenScore} -> ${dAfter && dAfter.scores[RED]} winner=${dAfter && dAfter.winner}`);
    check('W5 zones frozen after win (no recapture post-win)', !!r1.zone('A') && r1.zone('A').owner === frozenOwner && frozenOwner === RED, `ownerA=${JSON.stringify(r1.zone('A'))}`);
    const winEvents2 = r1.events.filter((e) => e.kind === 'domination_win').length;
    check('W6 domination_win still exactly once after freeze window', winEvents2 === 1, `count=${winEvents2}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 300000);
  console.log(`klunker domination test — map=${MAP} (built-in fallback geometry)`);
  await phaseCapture();
  await phaseContested();
  await phaseFireReg();
  await phaseWin();
  clearTimeout(watchdog);
  console.log(`\n=== domination test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
