// weapon-test.mjs — Klunker v2 v1.4 slice proof harness (duelist/pistol + career wins).
//   (a) sim-level semi latch: held trigger fires once, still-held rejected,
//       release (via stepPlayer, as the server ticks it) + re-press fires again.
//   (b) join cls 'duelist' and alias 'sidearm' -> welcome weapon 'pistol', hp 95.
//   (c) tester-owned enemy hit with the pistol (shooter-only hit events + victim
//       HP drop, tester alive, LOS/ammo asserted non-vacuous).
//   (d) bots include a pistol carrier after fill (snapshot weapon 'pistol').
//   (e) career wins: two signed-in accounts play domination (KLUNKER_DOM_WIN=5
//       seam); winner -> POST /login career.wins===1 and still 1 after a further
//       wait (no double credit); signed-in loser wins===0.
// Spawns server.mjs locally per phase. Exit 0 = PASS, 1 = FAIL.
// Run: node weapon-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createPlayer, stepPlayer, tryShoot, CLASSES, WEAPONS } from './sim.js';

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
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-weap-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  if (domWin !== undefined) env.KLUNKER_DOM_WIN = String(domWin); else delete env.KLUNKER_DOM_WIN;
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
async function postJson(base, pathname, obj) {
  const res = await fetch(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj), signal: AbortSignal.timeout(8000) });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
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
// Semi-auto fire plan (pistol): drive to stopDist, then short fire windows
// (~120ms held = at least one 20Hz server tick sees the press) separated by
// >=500ms released, so the server's stepPlayer clears the semi latch between
// presses exactly as a human clicking would.
function pistolFirePlan(victimId, stats) {
  const st = { stuckSince: 0, lastDist: Infinity, strafeUntil: 0, strafeDir: 1, pulseAt: 0, fireUntil: 0, pulses: 0, blockedSince: 0, orbitDir: 1 };
  const stopDist = 10;
  return (c) => {
    const me = c.self(); const tgt = c.other(victimId);
    if (!me || !tgt) return { mx: 0, mz: 0, yaw: me ? me.yaw : 0, pitch: 0, fire: false };
    const d = distXZ(me, tgt);
    const aim = aimAt(me, { x: tgt.x, y: tgt.y + 1.0, z: tgt.z });
    const now = Date.now();
    const boxes = (c.welcome && c.welcome.mapDef && c.welcome.mapDef.boxes) || [];
    const eye = { x: me.x, y: me.y + EYE, z: me.z };
    const chest = { x: tgt.x, y: tgt.y + 1.0, z: tgt.z };
    const clear = rayClear(eye, chest, boxes);
    if (clear) stats.clearFrames += 1; else stats.blockedFrames += 1;
    if (d > stopDist) {
      if (d < st.lastDist - 0.3) { st.lastDist = d; st.stuckSince = now; }
      if (st.stuckSince && now - st.stuckSince > 1400) { st.strafeUntil = now + 700; st.strafeDir *= -1; st.stuckSince = now; }
      st.lastDist = Math.min(st.lastDist, d);
      const mx = now < st.strafeUntil ? st.strafeDir * 0.9 : 0;
      return { mx, mz: 1, yaw: aim.yaw, pitch: aim.pitch, fire: false, ads: false, sprint: d > 18 };
    }
    st.lastDist = d;
    let firing = false;
    if (now < st.fireUntil) {
      firing = true;
    } else if (st.pulses < stats.pulsesWanted && now >= st.pulseAt) {
      if (clear) {
        firing = true; st.pulses += 1; st.fireUntil = now + 120; st.pulseAt = now + 650;
        stats.clearShots += 1;
        if (st.pulses === 1 && stats.onFirstPulse) stats.onFirstPulse();
      } else { st.pulseAt = now + 150; stats.blockedHolds += 1; }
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

// ------------------------------------------------------------------ phases --

function phaseSimLatch() {
  console.log('\n[Phase A] sim semi latch (duelist/pistol, direct sim + server-style ticking)');
  const cd = CLASSES.duelist, wp = WEAPONS.pistol;
  check('A0 duelist+pistol tables match spec',
    !!cd && cd.hp === 95 && cd.weapon === 'pistol' && cd.runSpeed === 7.6 && cd.sprintSpeed === 9.0 && cd.crouchSpeed === 3.4 && cd.jumpVel === 8.1 && cd.airCapSpeed === 3.0 && cd.groundAccel === 16 && cd.airAccel === 11 && cd.hardCap === 14.0 && cd.slideBoost === 1.9 && cd.slideFriction === 0.85 && cd.slideMinSpeed === 7.4
    && !!wp && wp.name === 'Sidearm Pistol' && wp.damage === 26 && wp.pellets === 1 && wp.rpm === 420 && wp.mode === 'semi' && wp.magSize === 12 && wp.reserveAmmo === 96 && wp.reloadMs === 1600 && wp.falloffStart === 8 && wp.falloffEnd === 28 && wp.falloffMinMult === 0.55 && wp.maxRange === 110 && wp.spreadBaseDeg === 0.8 && wp.spreadMaxDeg === 2.4 && wp.bloomPerShotDeg === 0.18 && wp.spreadRecoveryDegPerSec === 2.4 && wp.recoilPerShotDeg === 1.1 && wp.recoilCapDeg === 3.3 && wp.recoilTauSec === 0.16 && wp.adsFovDeg === 58 && wp.adsSensFactor === 0.68 && wp.adsSpreadMult === 0.7 && wp.moveSpreadMult === 1.6 && wp.sightTimeMs === 90 && wp.swapMs === 220,
    JSON.stringify({ cd, wp: wp && { name: wp.name, damage: wp.damage, mode: wp.mode, magSize: wp.magSize } }));
  const p = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }, 'duelist', { id: 'semi1', name: 'SemiTester' });
  check('A1 createPlayer duelist: hp95 weapon pistol ammo12', p.hp === 95 && p.maxHp === 95 && p.weaponId === 'pistol' && p.ammoInMag === 12, `hp=${p.hp} weapon=${p.weaponId} ammo=${p.ammoInMag}`);
  // Press: server tick shape = stepPlayer(input.fire=true) then resolveShot tryShoot.
  stepPlayer(p, { mx: 0, mz: 0, fire: true, ads: false, now: 10.0 }, 1 / 60, []);
  const ev1 = tryShoot(p, [], [p], 10.0);
  const shot1 = ev1 && ev1.find((e) => e.type === 'shot');
  check('A2 first press fires once (ammo 12->11)', !!shot1 && p.ammoInMag === 11, `ev=${JSON.stringify(ev1)} ammo=${p.ammoInMag}`);
  // Still held, well past the 420rpm cycle (142ms): must be latch-rejected.
  stepPlayer(p, { mx: 0, mz: 0, fire: true, ads: false, now: 10.3 }, 1 / 60, []);
  const ev2 = tryShoot(p, [], [p], 10.3);
  const rej2 = ev2 && ev2.find((e) => e.type === 'rejected');
  check('A3 still-held second call rejected (trigger-held, ammo unchanged)', !!rej2 && rej2.reason === 'trigger-held' && p.ammoInMag === 11, `ev=${JSON.stringify(ev2)} ammo=${p.ammoInMag}`);
  // Release for a tick (fire=false through stepPlayer clears the latch), re-press, fire.
  stepPlayer(p, { mx: 0, mz: 0, fire: false, ads: false, now: 10.4 }, 1 / 60, []);
  stepPlayer(p, { mx: 0, mz: 0, fire: true, ads: false, now: 10.5 }, 1 / 60, []);
  const ev3 = tryShoot(p, [], [p], 10.5);
  const shot3 = ev3 && ev3.find((e) => e.type === 'shot');
  check('A4 release+re-press fires again (ammo 11->10)', !!shot3 && p.ammoInMag === 10, `ev=${JSON.stringify(ev3)} ammo=${p.ammoInMag}`);
}

async function phaseJoinAndHit() {
  console.log('\n[Phase B+C] join duelist/sidearm (welcome pistol hp95) + tester-owned pistol hit');
  const srv = await spawnServer(0, undefined);
  check('B0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const s = new Client(srv.url, 'PistolS'); clients.push(s);
    const ws0 = await s.join({ name: 'PistolS', cls: 'duelist', mode: 'ffa' });
    check('B1 join cls=duelist -> welcome weapon pistol, hp/maxHp 95', ws0.weapon === 'pistol' && ws0.hp === 95 && ws0.maxHp === 95, `weapon=${ws0.weapon} hp=${ws0.hp} maxHp=${ws0.maxHp} cls=${ws0.cls}`);

    const a = new Client(srv.url, 'AliasA'); clients.push(a);
    const wa = await a.join({ name: 'AliasA', cls: 'sidearm', mode: 'ffa' });
    check('B2 join alias cls=sidearm -> welcome weapon pistol, hp/maxHp 95', wa.weapon === 'pistol' && wa.hp === 95 && wa.maxHp === 95, `weapon=${wa.weapon} hp=${wa.hp} maxHp=${wa.maxHp} cls=${wa.cls}`);
    a.close();

    const v = new Client(srv.url, 'VictimV'); clients.push(v);
    await v.join({ name: 'VictimV', cls: 'assault', mode: 'ffa' });
    v.plan = holdPlan({ x: 6, z: 6 }); // evacuate victim from spawn cover to open ground

    const stats = { pulsesWanted: 3, pulses: 0, clearFrames: 0, blockedFrames: 0, clearShots: 0, blockedHolds: 0, onFirstPulse: null };
    let hpBefore = null;
    const hitsBefore = s.hitEventsTo(v.id).length;
    const ammoBefore = (s.self() || {}).ammo;
    stats.onFirstPulse = () => { const t = s.other(v.id); if (t) hpBefore = t.hp; };
    s.plan = pistolFirePlan(v.id, stats);
    const arrived = await waitFor(() => { const me = s.self(); const t = s.other(v.id); return me && t && distXZ(me, t) <= 11.5; }, 30000, 'C shooter reached victim');
    check('C1 shooter reached victim (<=11.5m)', arrived, `dist=${s.self() && s.other(v.id) ? distXZ(s.self(), s.other(v.id)).toFixed(1) : '?'}`);
    await waitFor(() => stats.clearShots >= stats.pulsesWanted, 25000, 'C clear-LOS pistol pulses');
    await sleep(1200);
    s.plan = null; v.plan = null;
    const vSnap = s.other(v.id); const sSnap = s.self();
    const hits = s.hitEventsTo(v.id).length - hitsBefore;
    check('C2 pistol shots fired on clear LOS (ammo consumed, clearShots>=1)', sSnap && ammoBefore !== undefined && sSnap.ammo < ammoBefore && stats.clearShots >= 1,
      `ammo ${ammoBefore}->${sSnap && sSnap.ammo} clearShots=${stats.clearShots} clearFrames=${stats.clearFrames} blockedFrames=${stats.blockedFrames}`);
    check('C3 tester-owned enemy hit: shooter-only hit event(s) + victim HP drop',
      hits >= 1 && hpBefore !== null && vSnap && vSnap.hp < hpBefore,
      `hits=${hits} hp ${hpBefore}->${vSnap && vSnap.hp}`);
    check('C4 tester alive after the exchange', !!(sSnap && sSnap.alive && sSnap.hp > 0), `shooter=${JSON.stringify(sSnap && { hp: sSnap.hp, alive: sSnap.alive })}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseBotCarrier() {
  console.log('\n[Phase D] bot fill includes a pistol carrier');
  const srv = await spawnServer(8, undefined);
  check('D0 server up (bot fill 8)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const c = new Client(srv.url, 'FillWitness'); clients.push(c);
    await c.join({ name: 'FillWitness', cls: 'assault', mode: 'ffa' });
    const filled = await waitFor(() => {
      const last = c.snaps[c.snaps.length - 1];
      return last && last.players.filter((p) => p.bot).length >= 5;
    }, 10000, 'D bot fill');
    check('D1 bots filled the room', filled, `bots=${(c.snaps[c.snaps.length - 1] || { players: [] }).players.filter((p) => p.bot).length}`);
    const carriers = new Set();
    for (const sn of c.snaps) for (const p of sn.players) if (p.bot && p.weapon === 'pistol') carriers.add(p.id);
    check('D2 snapshot shows a bot pistol carrier', carriers.size >= 1, `pistolBotIds=${[...carriers].join(',')}`);
  } finally {
    clients.forEach((x) => x.close());
    await stopServer(srv);
  }
}

async function phaseCareerWin() {
  console.log('\n[Phase E] career wins credited exactly once (signed-in winner only)');
  const srv = await spawnServer(0, 5);
  check('E0 server up (dom win=5)', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const regW = await postJson(srv.base, '/register', { name: 'WinAce', password: 'win-ace-pass-9' });
    const regL = await postJson(srv.base, '/register', { name: 'LoseAce', password: 'lose-ace-pass-9' });
    check('E1 both accounts registered with tokens', !!(regW.body && regW.body.token && regL.body && regL.body.token), `regW=${regW.status} regL=${regL.status}`);
    const w = new Client(srv.url, 'WinAce'); clients.push(w);
    const ww = await w.join({ name: 'WinAce', cls: 'assault', mode: 'domination', token: regW.body.token });
    const RED = ww.team, BLU = RED === 'red' ? 'blue' : 'red';
    const l = new Client(srv.url, 'LoseAce'); clients.push(l);
    await l.join({ name: 'LoseAce', cls: 'assault', mode: 'domination', token: regL.body.token, team: RED }); // refused -> opposite team
    check('E2 signed-in accounts on opposite teams', (RED === 'red' || RED === 'blue') && l.team === BLU, `winnerTeam=${RED} loserTeam=${l.team}`);
    const preW = await postJson(srv.base, '/login', { name: 'WinAce', password: 'win-ace-pass-9' });
    check('E3 winner career.wins starts at 0', !!(preW.body && preW.body.career && preW.body.career.wins === 0), JSON.stringify(preW.body && preW.body.career));

    const zones = ww.dom.zones;
    const centreA = { x: zones[0].x, z: zones[0].z };
    w.plan = holdPlan(centreA); // loser idle at spawn: winner sole-captures A and scores to 5
    const won = await waitFor(() => { const d = w.dom(); return d && d.winner === RED; }, 40000, 'E domination win');
    check('E4 domination_win reached for winner team', won, JSON.stringify(w.dom() && { scores: w.dom().scores, winner: w.dom().winner }));
    const winEvents = w.events.filter((e) => e.kind === 'domination_win');
    check('E5 domination_win emitted exactly once', winEvents.length === 1 && winEvents[0].winner === RED, `count=${winEvents.length} winner=${winEvents[0] && winEvents[0].winner}`);
    w.plan = null;

    const loginW = await postJson(srv.base, '/login', { name: 'WinAce', password: 'win-ace-pass-9' });
    check('E6 winner career.wins===1 via POST /login', !!(loginW.body && loginW.body.career && loginW.body.career.wins === 1), JSON.stringify(loginW.body && loginW.body.career));
    await sleep(2500); // room stays playable/frozen post-win; no second credit may land
    const loginW2 = await postJson(srv.base, '/login', { name: 'WinAce', password: 'win-ace-pass-9' });
    check('E7 winner career.wins still 1 after further wait (no double credit)', !!(loginW2.body && loginW2.body.career && loginW2.body.career.wins === 1), JSON.stringify(loginW2.body && loginW2.body.career));
    const loginL = await postJson(srv.base, '/login', { name: 'LoseAce', password: 'lose-ace-pass-9' });
    check('E8 signed-in loser career.wins===0', !!(loginL.body && loginL.body.career && loginL.body.career.wins === 0), JSON.stringify(loginL.body && loginL.body.career));
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 300000);
  console.log(`klunker weapon test — map=${MAP} (built-in fallback geometry)`);
  phaseSimLatch();
  await phaseJoinAndHit();
  await phaseBotCarrier();
  await phaseCareerWin();
  clearTimeout(watchdog);
  console.log(`\n=== weapon test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
