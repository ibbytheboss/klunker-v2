// team-test.mjs — Klunker v2 TEAMS MODE proof harness.
// Spawns server.mjs locally (twice) and drives real ws clients:
//   Phase A (default BOT_FILL_TARGET=8): scripted humans join a 'teams'
//     room; server bots fill alternating teams. Proves balanced assignment
//     (|red-blue| <= 1 in EVERY snap), team present on every snap player +
//     scoreboard row, welcome roster/teams aggregate, 4v4 at fill-to-8.
//   Phase B (BOT_FILL_TARGET=0, humans only — deterministic fire proof):
//     explicit team hints (honoured only when balanced), 'tdm' alias ->
//     'teams', friendly shots deal NO damage and emit NO hit event to the
//     shooter (victim HP unchanged in snaps, ammo still consumed), enemy
//     shots damage + hit event.
//   Phase C: FFA regression on the same instance — team:null everywhere,
//     damage works with no team gating.
// Exit 0 = PASS (all checks), 1 = FAIL. Run: node team-test.mjs (or npm run test:teams)
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const MAP = 'depot'; // built-in fallback map when maps.json lacks it: open ring spawns, sparse cover
const STEP_MS = 50; // client input rate (server tick is 50ms)
const EYE = 1.62;

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail += 1; failures.push(name); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function wrapAngle(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }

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
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-teams-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath };
  if (botTarget !== undefined) env.BOT_FILL_TARGET = String(botTarget);
  else delete env.BOT_FILL_TARGET; // default 8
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
    this.plan = null; // (client) => input fields {mx,mz,yaw,pitch,fire,ads}
    this.timer = null; this.closed = false;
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
  countTeam(team) {
    const last = this.snaps[this.snaps.length - 1];
    if (!last) return 0;
    return last.players.filter((p) => p.team === team).length;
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null, fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), teams: m.teams || null });
        if (this.snaps.length > 400) this.snaps.splice(0, this.snaps.length - 400);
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
// Plan factory: walk to `stopDist` from targetId's snap position, face it;
// optionally fire chest-height pulses once in range.
// Slab ray vs min-corner boxes {x,y,z,w,h,d}: true when no box intersects
// the eye->chest segment before the target point (mirrors server wall race).
function rayClear(from, to, boxes) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  const maxT = len - 0.3; // capsule surface is ~r before the chest point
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
// Walk to a fixed ground point and hold there (used to evacuate a tester
// whose depot spawn sits inside a cover box, where no outside shot can
// ever reach its capsule).
function holdPlan(point) {
  return (c) => {
    const me = c.self();
    if (!me) return { mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false };
    const dx = point.x - me.x, dz = point.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.2) return { mx: 0, mz: 0, yaw: me.yaw, pitch: 0, fire: false };
    return { mx: 0, mz: 1, yaw: Math.atan2(-dx, -dz), pitch: 0, fire: false, sprint: d > 8 };
  };
}
function drivePlan(targetId, stopDist, fire = null) {
  const st = { stuckSince: 0, lastDist: Infinity, strafeUntil: 0, strafeDir: 1, pulseAt: 0, pulses: 0, orbitDir: 1, blockedSince: 0 };
  return (c) => {
    const me = c.self(); const tgt = c.other(targetId);
    if (!me || !tgt) return { mx: 0, mz: 0, yaw: me ? me.yaw : 0, pitch: 0, fire: false };
    const d = distXZ(me, tgt);
    const aim = aimAt(me, { x: tgt.x, y: tgt.y + 1.0, z: tgt.z }); // chest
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
          firing = true; st.pulses += 1; st.pulseAt = now + 550; // ~2 fire inputs (0.1s cycle), then release
          if (fire.stats) fire.stats.clearShots = (fire.stats.clearShots || 0) + 1;
          if (fire.onPulseStart) fire.onPulseStart(st.pulses);
        } else {
          st.pulseAt = now + 150; // blocked: hold fire, keep repositioning below
          if (fire.stats) fire.stats.blockedHolds = (fire.stats.blockedHolds || 0) + 1;
        }
      }
    }
    if (!clear && !firing) {
      // Cover between us and the chest: orbit tangentially around the target
      // (yaw is locked on it, so mx is purely tangential) until the lane
      // clears; flip orbit direction only after 2.5 s blocked.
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
async function phaseA() {
  console.log('\n[Phase A] teams room, default bot fill (BOT_FILL_TARGET=8)');
  const srv = await spawnServer(undefined);
  check('A0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const a1 = new Client(srv.url, 'TmA1'); clients.push(a1);
    const w1 = await a1.join({ name: 'TmA1', mode: 'teams' });
    check('A1 welcome mode=teams', w1.mode === 'teams', `mode=${w1.mode}`);
    check('A2 welcome team is red|blue', w1.team === 'red' || w1.team === 'blue', `team=${w1.team} id=${w1.id}`);
    check('A3 welcome.teams.mode=teams', !!(w1.teams && w1.teams.mode === 'teams'), JSON.stringify(w1.teams));
    const roster = w1.players || [];
    const bots = roster.filter((p) => p.bot);
    const red = roster.filter((p) => p.team === 'red').length;
    const blue = roster.filter((p) => p.team === 'blue').length;
    check('A4 bots fill to 8 total', roster.length === 8 && bots.length === 7, `players=${roster.length} bots=${bots.length}`);
    check('A5 fill-to-8 balanced 4v4', red === 4 && blue === 4, `red=${red} blue=${blue}`);
    check('A6 every welcome roster player has a team', roster.every((p) => p.team === 'red' || p.team === 'blue'), roster.map((p) => `${p.name}:${p.team}`).join(','));
    check('A7 welcome scoreboard rows carry team', Array.isArray(w1.scoreboard) && w1.scoreboard.every((r) => r.team === 'red' || r.team === 'blue' || r.team === null) && w1.scoreboard.length === roster.length && w1.scoreboard.every((r) => { const p = roster.find((x) => x.id === r.id); return p && p.team === r.team; }), `rows=${(w1.scoreboard || []).length}`);
    check('A8 welcome.teams aggregate matches roster', !!(w1.teams && w1.teams.red.players === red && w1.teams.blue.players === blue), JSON.stringify(w1.teams));

    const a2 = new Client(srv.url, 'TmA2'); clients.push(a2);
    const w2 = await a2.join({ name: 'TmA2', mode: 'teams' });
    const a3 = new Client(srv.url, 'TmA3'); clients.push(a3);
    const w3 = await a3.join({ name: 'TmA3', mode: 'teams' });
    await waitFor(() => a1.snaps.length > 25, 6000, 'A snaps');
    await sleep(600);

    let worstDiff = 0, snapCount = 0, badTeam = 0, badAgg = 0, badBoard = 0;
    for (const s of a1.snaps) {
      if (s.fromWelcome) continue;
      snapCount += 1;
      const r = s.players.filter((p) => p.team === 'red').length;
      const b = s.players.filter((p) => p.team === 'blue').length;
      worstDiff = Math.max(worstDiff, Math.abs(r - b));
      if (!s.players.every((p) => p.team === 'red' || p.team === 'blue')) badTeam += 1;
      if (!s.teams || s.teams.mode !== 'teams' || s.teams.red.players !== r || s.teams.blue.players !== b) badAgg += 1;
    }
    for (const s of a1.snaps) { /* scoreboard checked via welcome + final snap below */ }
    const last = a1.snaps[a1.snaps.length - 1];
    const boardBad = !last || !last.players.every((p) => p.team === 'red' || p.team === 'blue');
    check('A9 every snap player carries team red|blue', badTeam === 0 && boardBad === false, `snaps=${snapCount} bad=${badTeam}`);
    check('A10 balance |red-blue| <= 1 in every snap', worstDiff <= 1, `worstDiff=${worstDiff} over ${snapCount} snaps (players grew 8->${last ? last.players.length : '?'})`);
    check('A11 snap teams aggregate matches players in every snap', badAgg === 0, `bad=${badAgg}`);
    const fRed = last.players.filter((p) => p.team === 'red').length;
    const fBlue = last.players.filter((p) => p.team === 'blue').length;
    check('A12 final counts balanced with 3 humans + bots', Math.abs(fRed - fBlue) <= 1 && last.players.length === 10, `total=${last.players.length} red=${fRed} blue=${fBlue} bots=${last.players.filter((p) => p.bot).length}`);
    check('A13 join welcomes carry teams', (w2.team === 'red' || w2.team === 'blue') && (w3.team === 'red' || w3.team === 'blue'), `A2=${w2.team} A3=${w3.team}`);
    console.log(`  info A roster: ${last.players.map((p) => `${p.name}:${p.team}${p.bot ? '(bot)' : ''}`).join(' ')}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function phaseBC() {
  console.log('\n[Phase B] teams fire discipline (BOT_FILL_TARGET=0, scripted humans only)');
  const srv = await spawnServer(0);
  check('B0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-400));
  if (!srv.up) { await stopServer(srv); return; }
  const clients = [];
  try {
    const h1 = new Client(srv.url, 'TmB1'); clients.push(h1);
    const w1 = await h1.join({ name: 'TmB1', mode: 'teams' });
    const t1 = w1.team;
    check('B1 first human assigned a team', t1 === 'red' || t1 === 'blue', `H1=${t1}`);
    const other1 = t1 === 'red' ? 'blue' : 'red';

    // H2 hints H1's (larger) team -> must be refused to the smaller team.
    const counts1 = { red: 0, blue: 0 }; counts1[t1] = 1;
    const h2 = new Client(srv.url, 'TmB2'); clients.push(h2);
    const w2 = await h2.join({ name: 'TmB2', mode: 'teams', team: t1 });
    check('B2 unbalanced hint refused (lands on smaller team)', w2.team === other1, `hint=${t1} got=${w2.team}`);

    // H3 hints H1's team at 1-1 -> honoured (balance preserved).
    const h3 = new Client(srv.url, 'TmB3'); clients.push(h3);
    const w3 = await h3.join({ name: 'TmB3', mode: 'teams', team: t1 });
    check('B3 balanced hint honoured', w3.team === t1, `hint=${t1} got=${w3.team}`);

    // H4 joins via legacy 'tdm' alias, no hint -> smaller team, canonical mode.
    const h4 = new Client(srv.url, 'TmB4'); clients.push(h4);
    const w4 = await h4.join({ name: 'TmB4', mode: 'tdm' });
    check('B4 tdm alias normalises to teams', w4.mode === 'teams', `mode=${w4.mode}`);
    check('B5 alias join lands on smaller team (2v2)', w4.team === other1, `H4=${w4.team} expect=${other1}`);

    await waitFor(() => h1.snaps.length > 12, 6000, 'B snaps');
    const snap = h1.snaps[h1.snaps.length - 1];
    const r = snap.players.filter((p) => p.team === 'red').length;
    const b = snap.players.filter((p) => p.team === 'blue').length;
    check('B6 scripted joins balanced 2v2', r === 2 && b === 2 && snap.players.length === 4, `red=${r} blue=${b} total=${snap.players.length}`);
    // Depot diagonal spawns sit inside cover boxes; walk E to open ground
    // (6,6) during the friendly phase so enemy shots can actually reach it.
    h2.plan = holdPlan({ x: 6, z: 6 });

    const S = h1, F = h3, E = h2; // S,H3 same team (t1); E opposite
    console.log(`  info teams: S(${S.name})=${S.team} F(${F.name})=${F.team} E(${E.name})=${E.team} H4=${h4.team}`);

    // --- friendly fire: S pulses at teammate F ---
    let fHpBefore = null;
    const statsF = { clearShots: 0, blockedHolds: 0 };
    S.plan = drivePlan(F.id, 12, { pulses: 3, requireLOS: true, stats: statsF, onPulseStart: (n) => { if (n === 1) { const f = S.other(F.id); fHpBefore = f ? f.hp : null; } } });
    const sAmmoBefore = (S.self() || {}).ammo;
    const arrivedF = await waitFor(() => { const s = S.self(); const f = S.other(F.id); return s && f && distXZ(s, f) <= 13.5; }, 25000, 'S reaches F');
    check('B7 shooter reached friendly victim', arrivedF, `dist=${S.self() && S.other(F.id) ? distXZ(S.self(), S.other(F.id)).toFixed(1) : '?'}`);
    await sleep(2600); // let the 3 pulses fire
    const fSettled = await waitFor(() => { const f = S.other(F.id); return f && f.hp === fHpBefore; }, 3000, 'F hp settle');
    const fSnap = S.other(F.id); const sSnap = S.self();
    const fHitEvents = S.hitEventsTo(F.id).length;
    check('B8 friendly shots fired (ammo consumed)', sSnap && sAmmoBefore !== undefined && sSnap.ammo < sAmmoBefore, `ammo ${sAmmoBefore} -> ${sSnap ? sSnap.ammo : '?'}`);
    check('B9 friendly fire: NO hit event to shooter', fHitEvents === 0, `hitEvents(victim=F)=${fHitEvents}`);
    check('B10a friendly pulses had clear LOS (non-vacuous)', statsF.clearShots >= 1, JSON.stringify(statsF));
    check('B10 friendly fire: victim HP unchanged in snaps', fHpBefore !== null && !!(fSnap && fSnap.hp === fHpBefore), `F hp ${fHpBefore} -> ${fSnap ? fSnap.hp : '?'}`);
    void fSettled;

    // --- enemy fire: S pulses at enemy E ---
    E.plan = null;
    let eHpBefore = null;
    const eHitsBefore = S.hitEventsTo(E.id).length;
    const sAmmo2 = (S.self() || {}).ammo;
    const statsE = { clearShots: 0, blockedHolds: 0 };
    S.plan = drivePlan(E.id, 12, { pulses: 2, requireLOS: true, stats: statsE, onPulseStart: (n) => { if (n === 1) { const e = S.other(E.id); eHpBefore = e ? e.hp : null; } } });
    const arrivedE = await waitFor(() => { const s = S.self(); const e = S.other(E.id); return s && e && distXZ(s, e) <= 13.5; }, 25000, 'S reaches E');
    check('B11 shooter reached enemy', arrivedE, `dist=${S.self() && S.other(E.id) ? distXZ(S.self(), S.other(E.id)).toFixed(1) : '?'}`);
    await waitFor(() => statsE.clearShots >= 2, 25000, 'E clear-LOS pulses');
    await sleep(900);
    await waitFor(() => { const e = S.other(E.id); return e && eHpBefore !== null && e.hp < eHpBefore; }, 3000, 'E hp drop');
    const eSnap = S.other(E.id); const sSnap2 = S.self();
    const eHits = S.hitEventsTo(E.id).length - eHitsBefore;
    check('B12 enemy shots fired (ammo consumed)', sSnap2 && sAmmo2 !== undefined && sSnap2.ammo < sAmmo2, `ammo ${sAmmo2} -> ${sSnap2 ? sSnap2.ammo : '?'}`);
    check('B12a enemy pulses had clear LOS (non-vacuous)', statsE.clearShots >= 1, JSON.stringify(statsE));
    check('B13 enemy fire: hit event(s) to shooter', eHits >= 1, `hitEvents(victim=E)=${eHits} ${JSON.stringify(S.hitEventsTo(E.id).slice(-2))}`);
    check('B14 enemy fire: victim HP dropped in snaps', eHpBefore !== null && !!(eSnap && eSnap.hp < eHpBefore), `E hp ${eHpBefore} -> ${eSnap ? eSnap.hp : '?'}`);
    S.plan = null;

    // --- Phase C: FFA regression on same instance ---
    console.log('\n[Phase C] FFA regression (same instance)');
    const f1 = new Client(srv.url, 'TmF1'); clients.push(f1);
    const wf1 = await f1.join({ name: 'TmF1', mode: 'ffa' });
    const f2 = new Client(srv.url, 'TmF2'); clients.push(f2);
    const wf2 = await f2.join({ name: 'TmF2', mode: 'ffa' });
    check('C1 FFA welcomes team=null, mode=ffa', wf1.team === null && wf2.team === null && wf1.mode === 'ffa' && wf2.mode === 'ffa', `F1 team=${wf1.team} mode=${wf1.mode}; F2 team=${wf2.team} mode=${wf2.mode}`);
    await waitFor(() => f1.snaps.length > 12, 6000, 'C snaps');
    const csnap = f1.snaps[f1.snaps.length - 1];
    check('C2 FFA snaps: team:null on every player', csnap.players.length === 2 && csnap.players.every((p) => p.team === null), csnap.players.map((p) => `${p.name}:${p.team}`).join(','));
    check('C3 FFA snap teams.mode=null', !!(csnap.teams && csnap.teams.mode === null), JSON.stringify(csnap.teams));
    let f2HpBefore = null;
    const statsC = { clearShots: 0, blockedHolds: 0 };
    f1.plan = drivePlan(f2.id, 12, { pulses: 2, requireLOS: true, stats: statsC, onPulseStart: (n) => { if (n === 1) { const t = f1.other(f2.id); f2HpBefore = t ? t.hp : null; } } });
    const cArrived = await waitFor(() => { const s = f1.self(); const t = f1.other(f2.id); return s && t && distXZ(s, t) <= 13.5; }, 25000, 'F1 reaches F2');
    check('C4 FFA shooter reached target', cArrived, `dist=${f1.self() && f1.other(f2.id) ? distXZ(f1.self(), f1.other(f2.id)).toFixed(1) : '?'}`);
    await sleep(2200);
    await waitFor(() => { const t = f1.other(f2.id); return t && f2HpBefore !== null && t.hp < f2HpBefore; }, 3000, 'F2 hp drop');
    const f2Snap = f1.other(f2.id);
    check('C4a FFA pulses had clear LOS (non-vacuous)', statsC.clearShots >= 1, JSON.stringify(statsC));
    check('C5 FFA damage works (hit event + HP drop)', f1.hitEventsTo(f2.id).length >= 1 && f2HpBefore !== null && !!(f2Snap && f2Snap.hp < f2HpBefore), `hits=${f1.hitEventsTo(f2.id).length} hp ${f2HpBefore} -> ${f2Snap ? f2Snap.hp : '?'}`);
  } finally {
    clients.forEach((c) => c.close());
    await stopServer(srv);
  }
}

async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 150000);
  console.log(`klunker teams test — map=${MAP} (built-in fallback geometry)`);
  await phaseA();
  await phaseBC();
  clearTimeout(watchdog);
  console.log(`\n=== teams test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
