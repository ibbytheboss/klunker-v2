// progression-test.mjs — Klunker v2 PROGRESSION slice proof (v1.6 target).
//   node progression-test.mjs        (after: npm install --omit=dev)
// Career xp: stored integer >=0; level DERIVED server-side 1+floor(xp/100).
//   (a) derivation + migration: seeded store xp 0/99/100/250 and corrupt
//       -5 / "abc" / 12.7 / missing -> /login levels 1,1,2,3,1,1,1,1 with
//       sane integer xp (12.7 -> 12; negatives/non-numbers/missing -> 0).
//   (b) kill xp: signed-in tester kills a bot (auth-test hunt pattern);
//       kills increment AND xp grows by exactly 25 per kill vs pre-kill.
//   (c) win xp exactly once: KLUNKER_DOM_WIN=5 (weapon-test phase E pattern,
//       no firing -> no kill xp in the match); winner xp = pre + 100, still
//       +100 after a further wait; loser win-xp delta 0; domination_win
//       exactly once; wins unchanged (winner 1, loser 0).
//   (d) guests/bots: a guest join creates no career entry; store careers
//       contain no bot-name keys (bot kills create no careers).
//   (e) persistence: xp survives SIGTERM + restart on the same store path.
// Exit 0 = PASS, 1 = FAIL.
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PW = 'progression-pass-9';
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
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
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
async function spawnServer(port, dbPath, { botTarget = 12, domWin } = {}) {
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
  await Promise.race([new Promise((r) => srv.child.once('exit', r)), sleep(4000)]);
  try { srv.child.kill('SIGKILL'); } catch { /* gone */ }
  await sleep(300);
}

// ------------------------------------------------------------- auth hunter --
function yawTo(from, to) { return Math.atan2(-(to.x - from.x), -(to.z - from.z)); }
function pitchTo(from, to) { const d = Math.hypot(to.x - from.x, to.z - from.z); return d > 0.01 ? Math.atan2((to.y + 1.2) - (from.y + 1.62), d) : 0; }
function boxBounds(b) {
  if (b?.min && b?.max) return { minX: b.min.x, minY: b.min.y, minZ: b.min.z, maxX: b.max.x, maxY: b.max.y, maxZ: b.max.z };
  const x = Number(b?.x ?? 0), y = Number(b?.y ?? 0), z = Number(b?.z ?? 0);
  return { minX: x, minY: y, minZ: z, maxX: x + Number(b?.w ?? 1), maxY: y + Number(b?.h ?? 1), maxZ: z + Number(b?.d ?? 1) };
}
function losClear(boxes, self, target) {
  const a = { x: self.x, y: self.y + 1.62, z: self.z };
  const b = { x: target.x, y: target.y + 1.2, z: target.z };
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6 || !boxes?.length) return true;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  let best = Infinity;
  for (const raw of boxes) {
    const bb = boxBounds(raw);
    let tmin = 0, tmax = Infinity, blocked = false;
    for (const [axis, lo, hi] of [['x', 'minX', 'maxX'], ['y', 'minY', 'maxY'], ['z', 'minZ', 'maxZ']]) {
      if (Math.abs(d[axis]) < 1e-9) { if (d[axis] < bb[lo] || a[axis] > bb[hi]) { blocked = true; break; } }
      else {
        let t1 = (bb[lo] - a[axis]) / d[axis], t2 = (bb[hi] - a[axis]) / d[axis];
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) { blocked = true; break; }
      }
    }
    if (!blocked && tmin < best) best = tmin;
  }
  return best >= len - 0.5;
}
function makeHunter(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const c = { ws, id: null, welcome: null, errors: [], events: [], lastSnap: null };
  ws.on('message', (data) => {
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.t === 'welcome') { c.welcome = m; c.id = m.id; }
    else if (m.t === 'snap') c.lastSnap = m;
    else if (m.t === 'event') c.events.push(m);
    else if (m.t === 'error') c.errors.push(m);
  });
  c.opened = new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  c.opened.catch(() => {});
  return c;
}
async function hunterJoin(c, msg) {
  await c.opened;
  c.ws.send(JSON.stringify(msg));
  const t0 = Date.now();
  while (Date.now() - t0 < 8000) {
    if (c.welcome) return c.welcome;
    if (c.errors.length) throw new Error('join error ' + JSON.stringify(c.errors[0]));
    await sleep(25);
  }
  throw new Error('no welcome');
}
async function huntForKill(c, deadlineMs = 90000) {
  const boxes = c.welcome?.mapDef?.boxes || [];
  let seq = 0;
  const timer = setInterval(() => {
    const snap = c.lastSnap;
    if (!snap?.players || c.ws.readyState !== 1) return;
    const self = snap.players.find(p => p.id === c.id);
    if (!self) return;
    let yaw = self.yaw || 0, pitch = self.pitch || 0, fire = false, mx = 0, mz = 0, sprint = false;
    if (self.alive) {
      const enemies = snap.players.filter(p => p.id !== c.id && p.alive)
        .map(p => ({ p, d: Math.hypot(p.x - self.x, p.z - self.z) })).sort((a, b) => a.d - b.d);
      const locked = enemies.find(e => e.d < 45 && losClear(boxes, self, e.p)) || null;
      const target = locked || enemies[0] || null;
      if (target) {
        yaw = yawTo(self, target.p); pitch = pitchTo(self, target.p);
        fire = !!locked; sprint = target.d > 10;
        mz = target.d > 9 ? 1 : 0.15;
        mx = ((Date.now() >> 9) % 2) ? 0.7 : -0.7;
      }
    }
    seq += 1;
    c.ws.send(JSON.stringify({ t: 'input', seq, mx, mz, jump: false, crouch: false, sprint, yaw, pitch, fire, ads: fire, reload: !!self && self.ammo <= 0, dt: 0.05, tick: Math.max(0, (snap.tick || 0) - 2) }));
  }, 50);
  const t0 = Date.now();
  try {
    while (Date.now() - t0 < deadlineMs) {
      const kill = c.events.find(e => e.kind === 'kill' && e.killer === c.id);
      if (kill) return kill;
      await sleep(80);
    }
    return null;
  } finally { clearInterval(timer); }
}

// ------------------------------------------------------- weapon-test client --
class Client {
  constructor(url, name) {
    this.name = name; this.url = url; this.ws = null; this.welcome = null; this.id = null; this.team = undefined;
    this.seq = 0; this.lastSnapTick = 0; this.snaps = []; this.events = []; this.plan = null; this.timer = null; this.closed = false;
  }
  self() { const l = this.snaps[this.snaps.length - 1]; return l && this.id ? (l.byId.get(this.id) || null) : null; }
  dom() { const l = this.snaps[this.snaps.length - 1]; return l ? l.dom : null; }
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
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), dom: ('dom' in m ? m.dom : undefined), fromWelcome: true });
      } else if (m.t === 'snap') {
        this.lastSnapTick = m.tick || this.lastSnapTick;
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), dom: ('dom' in m ? m.dom : undefined) });
        if (this.snaps.length > 1200) this.snaps.splice(0, this.snaps.length - 1200);
      } else if (m.t === 'event') this.events.push(m);
    });
    this.ws.send(JSON.stringify({ t: 'join', cls: 'assault', map: 'depot', ...joinMsg }));
    const t0 = Date.now();
    while (!this.welcome && Date.now() - t0 < 8000) await sleep(40);
    if (!this.welcome) throw new Error(`${this.name}: no welcome`);
    this.timer = setInterval(() => this.tick(), 50);
    return this.welcome;
  }
  tick() {
    if (this.closed || !this.ws || this.ws.readyState !== 1) return;
    const plan = this.plan ? this.plan(this) : null;
    const self = this.self();
    const inp = plan || { mx: 0, mz: 0, yaw: self ? self.yaw : 0, pitch: 0, fire: false, ads: false };
    this.ws.send(JSON.stringify({ t: 'input', seq: this.seq++, mx: clamp(inp.mx || 0, -1, 1), mz: clamp(inp.mz || 0, -1, 1), jump: false, crouch: false, sprint: !!inp.sprint, yaw: inp.yaw || 0, pitch: inp.pitch || 0, fire: !!inp.fire, ads: !!inp.ads, reload: false, dt: 0.05, tick: this.lastSnapTick }));
  }
  close() { this.closed = true; if (this.timer) clearInterval(this.timer); try { this.ws && this.ws.close(); } catch { /* ignore */ } }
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
async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return true; await sleep(60); }
  console.log(`  (timeout waiting for ${label})`);
  return false;
}

// ------------------------------------------------------------------- phases --
async function main() {
  const watchdog = setTimeout(() => { console.log('FAIL watchdog timeout'); process.exit(1); }, 420000);
  console.log(`klunker progression test — node=${process.version}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-prog-'));
  const dbPath = path.join(tmp, 'career.json');
  const port = await freePort();
  const accounts = [
    { name: 'XpZero', key: 'xpzero', seed: 0, wantXp: 0, wantLevel: 1 },
    { name: 'Xp99', key: 'xp99', seed: 99, wantXp: 99, wantLevel: 1 },
    { name: 'Xp100', key: 'xp100', seed: 100, wantXp: 100, wantLevel: 2 },
    { name: 'Xp250', key: 'xp250', seed: 250, wantXp: 250, wantLevel: 3 },
    { name: 'XpNeg', key: 'xpneg', seed: -5, wantXp: 0, wantLevel: 1 },
    { name: 'XpStr', key: 'xpstr', seed: 'abc', wantXp: 0, wantLevel: 1 },
    { name: 'XpFrac', key: 'xpfrac', seed: 12.7, wantXp: 12, wantLevel: 1 },
    { name: 'XpMiss', key: 'xpmiss', seed: undefined, wantXp: 0, wantLevel: 1 },
    { name: 'XpHunter', key: 'xphunter', seed: 0, wantXp: 0, wantLevel: 1 },
  ];
  const registeredKeys = new Set(accounts.map(a => a.key));
  let srv = await spawnServer(port, dbPath, { botTarget: 12 });
  check('A0 server up', srv.up, srv.up ? `port ${srv.port}` : srv.log().slice(-600));
  if (!srv.up) { await stopServer(srv); throw new Error('server failed to start'); }

  // Register fresh accounts; register response must already carry xp/level.
  let regOk = true;
  for (const a of accounts) {
    const r = await postJson(srv.base, '/register', { name: a.name, password: PW });
    a.token = r.body && r.body.token;
    if (!(r.status === 200 && a.token && r.body.career && r.body.career.xp === 0 && r.body.career.level === 1)) regOk = false;
  }
  check('A1 fresh register returns career xp=0 level=1', regOk);
  await sleep(900); // debounced save flush before stopping
  await stopServer(srv);

  // Seed corrupt/pre-xp values directly in the store file, then restart.
  {
    const store = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    for (const a of accounts) {
      if (!store.careers[a.key]) store.careers[a.key] = { kills: 0, deaths: 0, matches: 0, wins: 0 };
      if (a.seed === undefined) delete store.careers[a.key].xp; else store.careers[a.key].xp = a.seed;
    }
    fs.writeFileSync(dbPath, JSON.stringify(store, null, 2) + '\n');
  }
  srv = await spawnServer(port, dbPath, { botTarget: 12 });
  check('A2 server restarted on seeded store', srv.up, srv.up ? '' : srv.log().slice(-600));
  for (const a of accounts.slice(0, 8)) {
    const r = await postJson(srv.base, '/login', { name: a.name, password: PW });
    const c = r.body && r.body.career;
    check(`A3 ${a.name}: seed=${String(a.seed)} -> xp=${a.wantXp} level=${a.wantLevel}`,
      r.status === 200 && !!c && c.xp === a.wantXp && c.level === a.wantLevel && Number.isInteger(c.xp),
      JSON.stringify(c));
  }

  // (b) kill xp: pre-kill baseline, deterministic hunt, exactly +25/kill.
  const pre = await postJson(srv.base, '/login', { name: 'XpHunter', password: PW });
  const preKills = pre.body.career.kills, preXp = pre.body.career.xp;
  const hunter = makeHunter(srv.url);
  const hw = await hunterJoin(hunter, { t: 'join', name: 'XpHunter', cls: 'assault', map: 'neonside', mode: 'ffa', token: accounts.find(a => a.name === 'XpHunter').token });
  check('B1 signed-in welcome career carries xp+level', !!hw.career && hw.career.xp === preXp && hw.career.level === 1 + Math.floor(preXp / 100), JSON.stringify(hw.career));
  const kill = await huntForKill(hunter, 90000);
  check('B2 signed-in tester landed a real kill', !!kill, kill ? `victim=${kill.victimName} killer=${kill.killerName}` : `hits=${hunter.events.filter(e => e.kind === 'hit').length}`);
  try { hunter.ws.close(); } catch { /* ignore */ }
  await sleep(900);
  const post = await postJson(srv.base, '/login', { name: 'XpHunter', password: PW });
  const dKills = post.body.career.kills - preKills;
  const dXp = post.body.career.xp - preXp;
  check('B3 kill credit: kills incremented AND xp +25 per kill', dKills >= 1 && dXp === 25 * dKills,
    `pre kills=${preKills} xp=${preXp} -> post kills=${post.body.career.kills} xp=${post.body.career.xp} (dKills=${dKills} dXp=${dXp})`);

  // (d) guests/bots create no careers.
  {
    const g = makeHunter(srv.url);
    const gw = await hunterJoin(g, { t: 'join', name: 'GuestProg1', cls: 'assault', map: 'neonside', mode: 'ffa' });
    check('D1 guest welcome: signedIn=false career=null', gw.auth?.signedIn === false && gw.career === null, JSON.stringify(gw.auth));
    try { g.ws.close(); } catch { /* ignore */ }
    await sleep(900);
    const store = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    const keys = Object.keys(store.careers || {});
    const botNames = new Set(['viper','ghost','nova','pixel','rogue','echo','jolt','sable','orion','fable','kite','rune','vanta','onyx','mira','koda','zev','iris','bodhi','lux','tarn','wex','nyx','pax']);
    check('D2 guest join created no career entry', !keys.includes('guestprog1'), `careerKeys=${keys.join(',')}`);
    check('D3 bot activity created no bot careers (keys subset of registered)', keys.every(k => registeredKeys.has(k)) && !keys.some(k => botNames.has(k)), `careerKeys=${keys.join(',')}`);
    check('D4 every stored career xp is a sane non-negative integer',
      keys.every(k => Number.isInteger(store.careers[k].xp) && store.careers[k].xp >= 0),
      keys.map(k => `${k}:${store.careers[k].xp}`).join(' '));
  }

  // (e) persistence across SIGTERM + restart on same store path.
  const beforeRestart = post.body.career;
  await stopServer(srv);
  srv = await spawnServer(port, dbPath, { botTarget: 12 });
  check('E0 server restarted for persistence phase', srv.up, srv.up ? '' : srv.log().slice(-600));
  const relogin = await postJson(srv.base, '/login', { name: 'XpHunter', password: PW });
  check('E1 xp/level/kills survive SIGTERM+restart',
    relogin.status === 200 && relogin.body.career.xp === beforeRestart.xp && relogin.body.career.level === beforeRestart.level && relogin.body.career.kills === beforeRestart.kills,
    `before=${JSON.stringify(beforeRestart)} after=${JSON.stringify(relogin.body && relogin.body.career)}`);
  await stopServer(srv);

  // (c) Domination win xp exactly once (weapon-test phase E pattern).
  console.log('\n[Phase C] domination win xp credited exactly once');
  const srv2 = await spawnServer(await freePort(), path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-progwin-')), 'career.json'), { botTarget: 0, domWin: 5 });
  check('C0 server up (dom win=5, no bots)', srv2.up, srv2.up ? `port ${srv2.port}` : srv2.log().slice(-600));
  if (srv2.up) {
    const clients = [];
    try {
      const regW = await postJson(srv2.base, '/register', { name: 'WinXpAce', password: 'win-xp-pass-9' });
      const regL = await postJson(srv2.base, '/register', { name: 'LoseXpAce', password: 'lose-xp-pass-9' });
      check('C1 both accounts registered', !!(regW.body && regW.body.token && regL.body && regL.body.token), `regW=${regW.status} regL=${regL.status}`);
      const w = new Client(srv2.url, 'WinXpAce'); clients.push(w);
      const ww = await w.join({ name: 'WinXpAce', cls: 'assault', mode: 'domination', token: regW.body.token });
      const RED = ww.team, BLU = RED === 'red' ? 'blue' : 'red';
      const l = new Client(srv2.url, 'LoseXpAce'); clients.push(l);
      await l.join({ name: 'LoseXpAce', cls: 'assault', mode: 'domination', token: regL.body.token, team: RED });
      check('C2 accounts on opposite teams', (RED === 'red' || RED === 'blue') && l.team === BLU, `winnerTeam=${RED} loserTeam=${l.team}`);
      const preW = await postJson(srv2.base, '/login', { name: 'WinXpAce', password: 'win-xp-pass-9' });
      const preL = await postJson(srv2.base, '/login', { name: 'LoseXpAce', password: 'lose-xp-pass-9' });
      check('C3 pre-match xp/wins are 0 for both', preW.body.career.xp === 0 && preW.body.career.wins === 0 && preL.body.career.xp === 0 && preL.body.career.wins === 0,
        `W=${JSON.stringify(preW.body.career)} L=${JSON.stringify(preL.body.career)}`);
      const zones = ww.dom.zones;
      w.plan = holdPlan({ x: zones[0].x, z: zones[0].z }); // loser idle; winner sole-captures A, nobody fires -> no kill xp
      const won = await waitFor(() => { const d = w.dom(); return d && d.winner === RED; }, 40000, 'C domination win');
      check('C4 domination win reached for winner team', won, JSON.stringify(w.dom() && { scores: w.dom().scores, winner: w.dom().winner }));
      const winEvents = w.events.filter((e) => e.kind === 'domination_win');
      check('C5 domination_win emitted exactly once', winEvents.length === 1 && winEvents[0].winner === RED, `count=${winEvents.length}`);
      w.plan = null;
      const loginW = await postJson(srv2.base, '/login', { name: 'WinXpAce', password: 'win-xp-pass-9' });
      check('C6 winner xp delta exactly +100 and wins===1', loginW.body.career.xp === preW.body.career.xp + 100 && loginW.body.career.wins === 1 && loginW.body.career.level === 1 + Math.floor(loginW.body.career.xp / 100),
        `pre=${JSON.stringify(preW.body.career)} post=${JSON.stringify(loginW.body.career)}`);
      await sleep(2500);
      const loginW2 = await postJson(srv2.base, '/login', { name: 'WinXpAce', password: 'win-xp-pass-9' });
      check('C7 winner xp/wins unchanged after further wait (no double credit)', loginW2.body.career.xp === preW.body.career.xp + 100 && loginW2.body.career.wins === 1,
        JSON.stringify(loginW2.body.career));
      const loginL = await postJson(srv2.base, '/login', { name: 'LoseXpAce', password: 'lose-xp-pass-9' });
      check('C8 loser win-xp delta 0 and wins===0', loginL.body.career.xp === preL.body.career.xp && loginL.body.career.wins === 0,
        `pre=${JSON.stringify(preL.body.career)} post=${JSON.stringify(loginL.body.career)}`);
    } finally {
      clients.forEach((c) => c.close());
      await stopServer(srv2);
    }
  } else {
    await stopServer(srv2);
  }

  clearTimeout(watchdog);
  console.log(`\n=== progression test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('failures: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('FAIL harness error:', e && e.stack || e); process.exit(1); });
