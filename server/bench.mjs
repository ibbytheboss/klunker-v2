// ============================================================================
// bench.mjs — headless Klunker v2 server benchmark / load harness.
//
//   node bench.mjs                       6 fake clients, 8s, bots fill to 12
//   node bench.mjs --clients 16 --seconds 10
//   node bench.mjs --bots 40 --seconds 12   load mode: 2 rooms x 24 cap,
//                                           ~46 server bots fighting
//   node bench.mjs --url ws://127.0.0.1:8780   bench an already-running server
//
// Spawns `node server.mjs` on a free port (unless --url), drives real ws
// clients with the exact client contract (join + input only), and reports:
// join latency, snapshot Hz + tick jitter, ping RTT, observed hit/kill
// events, bot movement, max self-step (teleport/authority sanity), server
// /health numbers, and a clean SIGTERM shutdown check.
// Exits non-zero if a hard check fails.
// ============================================================================
import { spawn } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, dflt) { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; }
function hasFlag(name) { return args.includes(`--${name}`); }
const SECONDS = Math.max(3, parseInt(arg('seconds', '8'), 10) || 8);
const BOT_MODE = parseInt(arg('bots', '0'), 10) || 0;
const CLIENTS = BOT_MODE ? Math.max(2, Math.ceil(BOT_MODE / 24)) : Math.max(1, parseInt(arg('clients', '6'), 10) || 6);
const EXTERNAL_URL = arg('url', null);
const ROOMS_POOL = [['neonside', 'ffa'], ['duneworks', 'ffa'], ['foundry', 'ffa'], ['neonside', 'tdm'], ['duneworks', 'ctf']]; // real maps.json geometry ('depot' fallback still works if maps.json is empty)

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function httpJson(url) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    lib.get(url, (res) => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
async function waitHealth(base, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { return await httpJson(`${base}/health`); } catch { await sleep(150); }
  }
  throw new Error(`server did not become healthy at ${base}/health`);
}
function stats(a) {
  if (!a.length) return { n: 0 };
  const s = [...a].sort((x, y) => x - y);
  const at = q => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { n: s.length, min: +s[0].toFixed(2), p50: +at(0.5).toFixed(2), p95: +at(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2), avg: +(s.reduce((x, y) => x + y, 0) / s.length).toFixed(2) };
}
const WORLD = 250; // must stay >= server WORLD_BOUND
function yawTo(from, to) { const dx = to.x - from.x, dz = to.z - from.z; return Math.atan2(-dx, -dz); }
function pitchTo(from, to) { const d = Math.hypot(to.x - from.x, to.z - from.z); return d > 0.01 ? Math.atan2((to.y + 1.2) - (from.y + 1.62), d) : 0; }

// ------------------------------------------------------------- fake client --
class FakeClient {
  constructor(idx, roomSpec) {
    this.idx = idx; this.roomSpec = roomSpec;
    this.name = `Bench${idx}`;
    this.ws = null; this.id = null;
    this.joinLatencyMs = null; this.pings = [];
    this.snaps = 0; this.snapTimes = []; this.snapTicks = [];
    this.hits = 0; this.kills = 0; this.spawns = 0;
    this.lastSnap = null; this.prevSelf = null; this.wasAlive = true;
    this.maxStep = 0; this.seq = 0; this.timer = null; this.teleportCheckDone = false;
    this.minBogusDist = Infinity; this.badTeleport = false;
    this.botSeen = new Map(); this.botMoved = 0;
    this.errors = [];
  }
  connect(wsUrl) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error(`${this.name}: welcome timeout`)), 10000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ t: 'join', name: this.name, cls: ['assault', 'smg', 'scout', 'breacher', 'support'][this.idx % 5], map: this.roomSpec[0], mode: this.roomSpec[1] }));
      });
      ws.on('message', (data) => {
        let m; try { m = JSON.parse(String(data)); } catch { return; }
        if (m.t === 'welcome') {
          clearTimeout(timer);
          this.joinLatencyMs = Date.now() - t0;
          this.id = m.id; this.welcome = m;
          resolve(m);
        } else if (m.t === 'snap') {
          this.snaps += 1;
          this.snapTimes.push(Date.now());
          this.snapTicks.push(m.tick);
          this.lastSnap = m;
          const self = (m.players || []).find(p => p.id === this.id);
          if (self && this.prevSelf && this.wasAlive && self.alive) {
            const step = Math.hypot(self.x - this.prevSelf.x, self.z - this.prevSelf.z);
            if (step > 1.2) console.log(`[bench] BIGSTEP ${this.name} tick=${m.tick} step=${step.toFixed(3)} from=(${this.prevSelf.x},${this.prevSelf.y},${this.prevSelf.z}) to=(${self.x},${self.y},${self.z}) cls=${self.cls}`);
            if (step > this.maxStep) this.maxStep = step;
          }
          if (self) {
            if (this.teleportCheckDone) {
              const bogusD = Math.hypot(self.x - 999, self.z - 999);
              if (bogusD < this.minBogusDist) this.minBogusDist = bogusD;
              if (Math.abs(self.x) > WORLD || Math.abs(self.z) > WORLD || self.y > 20) this.badTeleport = true;
            }
            this.wasAlive = self.alive; this.prevSelf = self;
          }
          for (const p of m.players || []) {
            if (!p.bot) continue;
            const prev = this.botSeen.get(p.id);
            if (prev) {
              const d = Math.hypot(p.x - prev.x, p.z - prev.z);
              if (d > 0.05 && !this.botMovedIds?.has(p.id)) { this.botMovedIds = this.botMovedIds || new Set(); this.botMovedIds.add(p.id); this.botMoved += 1; }
            }
            this.botSeen.set(p.id, p);
          }
        } else if (m.t === 'event') {
          if (m.kind === 'hit') this.hits += 1;
          if (m.kind === 'kill') this.kills += 1;
          if (m.kind === 'spawn') this.spawns += 1;
        } else if (m.t === 'pong') {
          if (m.at != null) this.pings.push(Date.now() - Number(m.at));
        } else if (m.t === 'error') { this.errors.push(m.error); }
      });
      ws.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
  }
  startSending() {
    this.timer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== 1 || !this.lastSnap) return;
      const self = this.lastSnap.players.find(p => p.id === this.id);
      const enemies = this.lastSnap.players.filter(p => p.id !== this.id && p.alive);
      enemies.sort((a, b) => ((a.x - self?.x) ** 2 + (a.z - self?.z) ** 2) - ((b.x - self?.x) ** 2 + (b.z - self?.z) ** 2));
      const target = enemies[0];
      let yaw = self?.yaw || 0, pitch = 0, fire = false, mz = 1, mx = (this.idx % 3) - 1, sprint = true;
      if (target) {
        yaw = yawTo(self, target); pitch = pitchTo(self, target);
        const d = Math.hypot(target.x - self.x, target.z - self.z);
        fire = d < 40;
        mz = d > 10 ? 1 : 0.2;
        mx = ((Date.now() >> 10) + this.idx) % 2 ? 0.7 : -0.7;
      }
      this.seq += 1;
      const msg = {
        t: 'input', seq: this.seq, mx, mz, jump: this.seq % 40 === 0, crouch: false, sprint,
        yaw, pitch, fire, ads: fire, reload: (self && self.ammo <= 0) || false,
        dt: 0.05, tick: Math.max(0, (this.lastSnap?.tick || 0) - 2), // 100ms lag — server rewinds
      };
      // Authority probe (sustained, every input once armed): bogus
      // client-claimed position/velocity must be ignored by the server.
      // The snap handler below asserts |serverPos - (999,50,999)| stays huge.
      if (this.seq > 20) { msg.x = 999; msg.y = 50; msg.z = 999; msg.vx = 999; msg.vy = 999; msg.vz = 999; this.teleportCheckDone = true; }
      this.ws.send(JSON.stringify(msg));
    }, 50);
    this.pingTimer = setInterval(() => { try { this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: 'ping', at: Date.now() })); } catch {} }, 1000);
  }
  stop() { clearInterval(this.timer); clearInterval(this.pingTimer); try { this.ws?.close(); } catch {} }
}

// ------------------------------------------------------------------- main --
async function main() {
  let child = null, base, wsUrl, port;
  if (EXTERNAL_URL) {
    const u = new URL(EXTERNAL_URL);
    const secure = u.protocol === 'wss:' || u.protocol === 'https:';
    base = `${secure ? 'https' : 'http'}://${u.hostname}${u.port ? ':' + u.port : ''}`; wsUrl = EXTERNAL_URL; port = u.port || (secure ? 443 : 80);
  } else {
    port = await freePort();
    base = `http://127.0.0.1:${port}`; wsUrl = `ws://127.0.0.1:${port}`;
    const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', BOT_FILL_TARGET: BOT_MODE ? '24' : '12' };
    child = spawn(process.execPath, ['server.mjs'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', d => process.stdout.write(`  [server] ${d}`));
    child.stderr.on('data', d => process.stderr.write(`  [server:err] ${d}`));
  }
  console.log(`[bench] ${BOT_MODE ? `LOAD bots=${BOT_MODE}` : `clients=${CLIENTS}`} seconds=${SECONDS} target=${wsUrl}`);
  const health0 = await waitHealth(base);
  console.log(`[bench] healthy: ${JSON.stringify(health0)}`);

  const clients = [];
  const joinLatencies = [];
  for (let i = 0; i < CLIENTS; i++) {
    const spec = BOT_MODE || CLIENTS > 16 ? ROOMS_POOL[i % ROOMS_POOL.length] : ROOMS_POOL[0];
    const c = new FakeClient(i, spec);
    clients.push(c);
    await c.connect(wsUrl);
    joinLatencies.push(c.joinLatencyMs);
    c.startSending();
  }
  console.log(`[bench] joined ids=${clients.map(c => c.id).join(',')}`);

  await sleep(1500);
  const healthMid = await httpJson(`${base}/health`).catch(() => null);
  console.log(`[bench] mid-run health: ${JSON.stringify(healthMid)}`);

  await sleep(SECONDS * 1000);

  // Summary per client then aggregate.
  const snapHz = [], jitter = [], missingTicks = [];
  for (const c of clients) {
    if (c.snapTimes.length > 2) {
      const gaps = [];
      for (let i = 1; i < c.snapTimes.length; i++) gaps.push(c.snapTimes[i] - c.snapTimes[i - 1]);
      snapHz.push(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
      const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      jitter.push(Math.sqrt(gaps.reduce((a, b) => a + (b - avg) ** 2, 0) / gaps.length));
      let miss = 0;
      for (let i = 1; i < c.snapTicks.length; i++) miss += Math.max(0, (c.snapTicks[i] - c.snapTicks[i - 1]) - 1);
      missingTicks.push(miss);
    }
    console.log(`[bench] ${c.name} id=${c.id} snaps=${c.snaps} hits=${c.hits} killsSeen=${c.kills} spawnsSeen=${c.spawns} maxStep=${c.maxStep.toFixed(2)}m botsMoved=${c.botMoved} minBogusDist=${Number.isFinite(c.minBogusDist) ? c.minBogusDist.toFixed(1) : '-'} errors=${JSON.stringify(c.errors)}`);
    c.stop();
  }
  const health1 = await httpJson(`${base}/health`).catch(() => null);
  const result = {
    mode: BOT_MODE ? 'load' : 'clients',
    seconds: SECONDS, clients: CLIENTS, botsRequested: BOT_MODE || null,
    healthStart: health0, healthMid, healthEnd: health1,
    joinLatencyMs: stats(joinLatencies),
    snapshotHz: stats(snapHz),
    snapIntervalJitterMs: stats(jitter),
    missingTicksTotal: missingTicks.reduce((a, b) => a + b, 0),
    pingRttMs: stats(clients.flatMap(c => c.pings)),
    totalHitsObserved: clients.reduce((a, c) => a + c.hits, 0),
    totalKillsObserved: clients.reduce((a, c) => a + c.kills, 0),
    maxSelfStepM: +(Math.max(0, ...clients.map(c => c.maxStep))).toFixed(3),
    botsMovedClientReports: clients.reduce((a, c) => a + c.botMoved, 0),
    botsMovedDistinct: (() => { const s = new Set(); for (const c of clients) for (const id of c.botMovedIds || []) s.add(`${c.roomSpec.join(':')}:${id}`); return s.size; })(),
    errors: clients.flatMap(c => c.errors.map(e => `${c.name}:${e}`)),
  };
  console.log('[bench] RESULT_JSON ' + JSON.stringify(result, null, 2));

  // Graceful SIGTERM proof (only for the child we spawned).
  let sigtermOk = null;
  if (child) {
    const exited = new Promise(r => child.once('exit', (code, signal) => r({ code, signal })));
    child.kill('SIGTERM');
    const race = await Promise.race([exited, sleep(8000).then(() => null)]);
    sigtermOk = race ? { exited: true, code: race.code, signal: race.signal } : { exited: false };
    console.log(`[bench] SIGTERM: ${JSON.stringify(sigtermOk)}`);
  }
  result.sigterm = sigtermOk;

  const failures = [];
  if (result.snapshotHz.avg < 15) failures.push(`snapshot Hz too low: ${result.snapshotHz.avg}`);
  if (result.joinLatencyMs.p95 > 2000) failures.push(`join p95 too high: ${result.joinLatencyMs.p95}ms`);
  if (result.missingTicksTotal > clients.length * 5) failures.push(`missing ticks: ${result.missingTicksTotal}`);
  // Teleport authority is proven by the x=999 probe above (server ignores
  // client positions entirely); this threshold catches gross acceptance only.
  // Max legit tick step at 20Hz is ~0.6m at sprint; stub collide push-out can
  // pop ~1.5m legitimately, so fail only above 2.5m.
  if (result.maxSelfStepM > 2.5) failures.push(`self-step too large (teleport?): ${result.maxSelfStepM}m`);
  for (const c of clients) {
    if (c.badTeleport) failures.push(`${c.name}: server position left the world (client-claimed position accepted?)`);
    if (c.teleportCheckDone && Number.isFinite(c.minBogusDist) && c.minBogusDist < 200) failures.push(`${c.name}: server position came within ${c.minBogusDist.toFixed(1)}m of bogus (999,999) — authority broken`);
  }
  if (BOT_MODE && !(health1?.players >= BOT_MODE)) failures.push(`load players ${health1?.players} < requested bots ${BOT_MODE}`);
  if (child && sigtermOk && !sigtermOk.exited) failures.push('server did not exit on SIGTERM');
  if (failures.length) { console.error('[bench] FAIL: ' + failures.join('; ')); process.exit(1); }
  console.log('[bench] PASS');
}

main().catch(e => { console.error('[bench] ERROR', e); process.exit(1); });
