// auth-test.mjs — runnable proof for Klunker v2 accounts + durable storage.
//   node auth-test.mjs        (after: npm install --omit=dev)
// Starts server.mjs on a free port with a temp KLUNKER_DB_PATH and asserts:
// register, duplicate/wrong-password rejection, login, guest join, registered
// joins refused without/with a bad token, accepted with a valid token, a real
// kill credited to the signed-in career, a full server RESTART (same token
// still joins, login + career persist), legacy flat-file migration, and that
// a failed durable load never overwrites the existing store. Prints PASS lines.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NAME = 'ProofAce', KEY = 'prooface', PASSWORD = 'correct-horse-9', WRONG = 'wrong-horse-9', GUEST = 'GuestProof1';
let checks = 0;
let currentChild = null;
let serverLog = '';
const openClients = new Set();

function pass(label, detail = '') { checks += 1; console.log(`PASS ${label}${detail ? ' — ' + detail : ''}`); }
function assert(cond, label, detail = '') { if (!cond) throw new Error(`ASSERT FAILED: ${label} ${detail}`); }
function assertPass(cond, label, detail = '') { assert(cond, label, detail); pass(label, detail); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), ...opts });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: res.status, body };
}
function postJson(base, pathname, obj) {
  return fetchJson(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) });
}
async function waitHealth(base, wantLoaded, timeoutMs = 15000) {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeoutMs) {
    try {
      const h = await fetchJson(`${base}/health`);
      if (h.status === 200 && h.body?.ok && (wantLoaded === null || h.body.durableLoaded === wantLoaded)) return h.body;
      lastErr = new Error(`health not ready: ${JSON.stringify(h.body)}`);
    } catch (e) { lastErr = e; }
    await sleep(150);
  }
  throw new Error(`server did not become healthy at ${base}/health: ${lastErr?.message || lastErr}`);
}
function startServer(port, dbPath) {
  serverLog = '';
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: HERE,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: '12' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { serverLog += String(d); });
  child.stderr.on('data', d => { serverLog += String(d); });
  currentChild = child;
  return child;
}
async function stopServer(child, label = '') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return { code: child?.exitCode ?? null, signal: child?.signalCode ?? null };
  const exited = new Promise(r => child.once('exit', (code, signal) => r({ code, signal })));
  child.kill('SIGTERM');
  const race = await Promise.race([exited, sleep(8000).then(() => null)]);
  if (!race) { child.kill('SIGKILL'); await exited; }
  if (currentChild === child) currentChild = null;
  if (label) pass(label, `exit code=${race?.code ?? 'killed'}`);
  return race || { code: null, signal: 'SIGKILL' };
}
function makeClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const c = { ws, id: null, welcome: null, errors: [], events: [], lastSnap: null, wsError: null, opened: null };
  c.opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', (e) => { c.wsError = e; reject(e); });
  });
  c.opened.catch(() => {});
  ws.on('message', (data) => {
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.t === 'welcome') { c.welcome = m; c.id = m.id; }
    else if (m.t === 'snap') c.lastSnap = m;
    else if (m.t === 'event') c.events.push(m);
    else if (m.t === 'error') c.errors.push(m);
  });
  openClients.add(c);
  return c;
}
function closeClient(c) {
  if (!c) return;
  openClients.delete(c);
  try { c.ws?.close(); } catch { /* ignore */ }
}
async function joinClient(c, msg, timeoutMs = 7000) {
  await c.opened;
  c.ws.send(JSON.stringify(msg));
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (c.welcome) return { outcome: 'welcome', welcome: c.welcome };
    if (c.errors.length) return { outcome: 'error', error: c.errors[0] };
    if (c.wsError) return { outcome: 'error', error: { t: 'error', error: `ws_error:${c.wsError.message}` } };
    await sleep(25);
  }
  return { outcome: 'timeout', error: null };
}
function yawTo(from, to) { return Math.atan2(-(to.x - from.x), -(to.z - from.z)); }
function pitchTo(from, to) {
  const d = Math.hypot(to.x - from.x, to.z - from.z);
  return d > 0.01 ? Math.atan2((to.y + 1.2) - (from.y + 1.62), d) : 0;
}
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
      if (Math.abs(d[axis]) < 1e-9) { if (a[axis] < bb[lo] || a[axis] > bb[hi]) { blocked = true; break; } }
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
async function huntForKill(c, deadlineMs = 60000) {
  const boxes = c.welcome?.mapDef?.boxes || [];
  let seq = 0;
  const timer = setInterval(() => {
    const snap = c.lastSnap;
    if (!snap?.players || c.ws.readyState !== 1) return;
    const self = snap.players.find(p => p.id === c.id);
    if (!self) return;
    let yaw = self.yaw || 0, pitch = self.pitch || 0, fire = false, mx = 0, mz = 0, sprint = false;
    if (self.alive) {
      const enemies = snap.players
        .filter(p => p.id !== c.id && p.alive)
        .map(p => ({ p, d: Math.hypot(p.x - self.x, p.z - self.z) }))
        .sort((a, b) => a.d - b.d);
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
    c.ws.send(JSON.stringify({
      t: 'input', seq, mx, mz, jump: false, crouch: false, sprint, yaw, pitch,
      fire, ads: fire, reload: !!self && self.ammo <= 0, dt: 0.05,
      tick: Math.max(0, (snap.tick || 0) - 2),
    }));
  }, 50);
  const t0 = Date.now();
  try {
    while (Date.now() - t0 < deadlineMs) {
      const kill = c.events.find(e => e.kind === 'kill' && e.killer === c.id);
      if (kill) return kill;
      await sleep(100);
    }
    return null;
  } finally { clearInterval(timer); }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-auth-'));
  const dbPath = path.join(tmp, 'career.json');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}`;
  console.log(`[auth-test] temp db=${dbPath} port=${port} node=${process.version}`);
  let success = false;
  try {
    startServer(port, dbPath);
    const health = await waitHealth(base, true);
    assertPass(health.durable === true && health.durableLoaded === true, 'health exposes durable=true and durableLoaded=true', `service=${health.service}`);

    const reg = await postJson(base, '/register', { name: NAME, password: PASSWORD });
    assert(reg.status === 200 && reg.body?.ok === true && typeof reg.body.token === 'string' && reg.body.token.length === 64, 'register ok', `status=${reg.status}`);
    const token = reg.body.token;
    pass('register ok', `status=200 name=${reg.body.name} token=${token.slice(0, 8)}… career=${JSON.stringify(reg.body.career)}`);

    const dup = await postJson(base, '/register', { name: NAME, password: PASSWORD });
    assertPass(dup.status === 409 && dup.body?.error === 'name_taken', 'duplicate register rejected', `status=${dup.status} error=${dup.body?.error}`);

    const wrong = await postJson(base, '/login', { name: NAME, password: WRONG });
    assertPass(wrong.status === 401 && wrong.body?.ok === false, 'login wrong-password rejected', `status=${wrong.status} error=${wrong.body?.error}`);

    const login = await postJson(base, '/login', { name: NAME, password: PASSWORD });
    assert(login.status === 200 && login.body?.ok === true && login.body.token === token, 'login ok', `status=${login.status}`);
    pass('login ok', `status=200 token stable=${login.body.token === token}`);

    // Guest join still works instantly with no account and no token.
    {
      const c = makeClient(wsUrl);
      const r = await joinClient(c, { t: 'join', name: GUEST, cls: 'assault', map: 'neonside', mode: 'ffa' });
      assert(r.outcome === 'welcome', 'guest join', JSON.stringify(r.error || r.outcome));
      assert(r.welcome.auth?.signedIn === false && r.welcome.career === null, 'guest welcome additive fields', JSON.stringify(r.welcome.auth));
      pass('guest join ok', `id=${r.welcome.id} auth.signedIn=false`);
      closeClient(c);
    }
    // Registered name without a token: refused, never welcomed.
    {
      const c = makeClient(wsUrl);
      const r = await joinClient(c, { t: 'join', name: NAME, cls: 'assault', map: 'neonside', mode: 'ffa' });
      await sleep(400);
      assert(r.outcome === 'error' && r.error?.error === 'auth_required' && !c.welcome, 'registered join without token refused', JSON.stringify(r.error));
      pass('registered name join without token refused', `error=auth_required welcome=${c.welcome ? 'PRESENT-BUG' : 'none'}`);
      closeClient(c);
    }
    // Registered name with a bad token: refused, never welcomed.
    {
      const c = makeClient(wsUrl);
      const r = await joinClient(c, { t: 'join', name: NAME, cls: 'assault', map: 'neonside', mode: 'ffa', token: '0'.repeat(64) });
      await sleep(400);
      assert(r.outcome === 'error' && r.error?.error === 'auth_invalid' && !c.welcome, 'registered join with bad token refused', JSON.stringify(r.error));
      pass('registered name join with bad token refused', `error=auth_invalid welcome=${c.welcome ? 'PRESENT-BUG' : 'none'}`);
      closeClient(c);
    }
    // Valid token: accepted, career credited a match.
    const hunter = makeClient(wsUrl);
    {
      const r = await joinClient(hunter, { t: 'join', name: NAME, cls: 'assault', map: 'neonside', mode: 'ffa', token });
      assert(r.outcome === 'welcome', 'valid-token join', JSON.stringify(r.error || r.outcome));
      assert(r.welcome.auth?.signedIn === true && r.welcome.career?.matches >= 1, 'valid-token welcome career', JSON.stringify(r.welcome.career));
      pass('registered name join with valid token accepted', `id=${r.welcome.id} career=${JSON.stringify(r.welcome.career)}`);
    }

    // A real server-decided kill by the signed-in player credits the career.
    const kill = await huntForKill(hunter, 60000);
    const hits = hunter.events.filter(e => e.kind === 'hit').length;
    assert(kill, 'signed-in kill event', `hits=${hits} events=${hunter.events.length}`);
    pass('signed-in kill landed', `victim=${kill.victimName} killerKills=${kill.killerKills} hitsSeen=${hits}`);
    await sleep(700); // let the 250ms debounced save flush
    {
      const raw = fs.readFileSync(dbPath, 'utf8');
      const store = JSON.parse(raw);
      const career = store.careers?.[KEY];
      assert(career && career.kills >= 1 && career.matches >= 1, 'career credited in durable store', JSON.stringify(career));
      pass('kill credits the signed-in career', `career=${JSON.stringify(career)}`);
      const acct = store.accounts?.[KEY];
      assert(acct && typeof acct.salt === 'string' && acct.salt.length >= 16 && typeof acct.hash === 'string' && acct.hash.length === 128, 'account stores salt+scrypt hash', `saltLen=${acct?.salt?.length} hashLen=${acct?.hash?.length}`);
      assert(!('password' in acct) && !raw.includes(PASSWORD) && !raw.includes(WRONG), 'no plaintext password in store', '');
      pass('store holds only salted scrypt hashes (no plaintext)', `salt=${acct.salt.slice(0, 8)}… hash=${acct.hash.slice(0, 8)}…`);
    }
    closeClient(hunter);
    await stopServer(currentChild, 'server stopped for restart (SIGTERM)');

    // ---- RESTART: same DB file, same port. Token must still join. ----
    startServer(port, dbPath);
    const health2 = await waitHealth(base, true);
    assertPass(health2.durableLoaded === true, 'after restart health durableLoaded=true', `players=${health2.players}`);
    const relogin = await postJson(base, '/login', { name: NAME, password: PASSWORD });
    assert(relogin.status === 200 && relogin.body?.token === token, 'login persists after restart', `status=${relogin.status}`);
    pass('after restart login persists', `status=200 tokenSame=${relogin.body.token === token} career=${JSON.stringify(relogin.body.career)}`);
    assert(relogin.body.career?.kills >= 1, 'career persists after restart (login view)', JSON.stringify(relogin.body.career));
    {
      const c = makeClient(wsUrl);
      const r = await joinClient(c, { t: 'join', name: NAME, cls: 'assault', map: 'neonside', mode: 'ffa', token });
      assert(r.outcome === 'welcome', 'same token joins after restart', JSON.stringify(r.error || r.outcome));
      assert(r.welcome.career?.kills >= 1 && r.welcome.career?.matches >= 2, 'career persists after restart (welcome view)', JSON.stringify(r.welcome.career));
      pass('after restart same token still joins', `id=${r.welcome.id} career=${JSON.stringify(r.welcome.career)}`);
      closeClient(c);
    }
    {
      const c = makeClient(wsUrl);
      const r = await joinClient(c, { t: 'join', name: GUEST, cls: 'assault', map: 'neonside', mode: 'ffa' });
      assert(r.outcome === 'welcome', 'guest join after restart', JSON.stringify(r.error || r.outcome));
      pass('guest join still ok after restart', `id=${r.welcome.id}`);
      closeClient(c);
    }
    await stopServer(currentChild, 'second server stopped (SIGTERM)');

    // ---- Legacy flat career-only file migrates on load. ----
    fs.writeFileSync(dbPath, JSON.stringify({ [KEY]: { kills: 7, deaths: 2, matches: 9, wins: 1 } }) + '\n');
    startServer(port, dbPath);
    await waitHealth(base, true);
    {
      const r = await postJson(base, '/register', { name: NAME, password: PASSWORD });
      assert(r.status === 200 && r.body?.career?.kills === 7 && r.body?.career?.matches === 9, 'legacy flat career-only file migrates', `status=${r.status} career=${JSON.stringify(r.body?.career)}`);
      pass('legacy flat career file migrates', `career=${JSON.stringify(r.body.career)}`);
    }
    await stopServer(currentChild, 'legacy-phase server stopped (SIGTERM)');

    // ---- A failed durable load must not overwrite the existing file. ----
    const corrupt = 'this is not json {\n';
    fs.writeFileSync(dbPath, corrupt);
    startServer(port, dbPath);
    const healthBad = await waitHealth(base, false);
    assert(healthBad.durableLoaded === false, 'failed load health durableLoaded=false', JSON.stringify(healthBad));
    pass('failed load exposes durableLoaded=false', `durable=${healthBad.durable}`);
    await postJson(base, '/register', { name: 'ShouldNotPersist', password: 'whatever-123' });
    await sleep(700);
    assert(fs.readFileSync(dbPath, 'utf8') === corrupt, 'failed load must not overwrite store', '');
    pass('failed load does not overwrite existing store', 'file bytes unchanged after register + debounce window');
    await stopServer(currentChild, 'failed-load-phase server stopped (SIGTERM)');
    assert(fs.readFileSync(dbPath, 'utf8') === corrupt, 'shutdown must not overwrite after failed load', '');
    pass('failed-load shutdown still does not overwrite store', 'file bytes unchanged after SIGTERM flush guard');

    success = true;
    console.log(`AUTH-TEST PASS (${checks} checks)`);
  } finally {
    for (const c of [...openClients]) closeClient(c);
    if (currentChild) await stopServer(currentChild).catch(() => {});
    if (success) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } }
    else console.log(`[auth-test] temp db retained for debugging: ${dbPath}`);
  }
}

main().catch(e => {
  console.error(`FAIL ${e?.stack || e}`);
  if (serverLog.trim()) console.error(`--- server output (tail) ---\n${serverLog.slice(-4000)}`);
  process.exit(1);
});
