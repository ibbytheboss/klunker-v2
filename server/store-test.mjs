// store-test.mjs — proof for the env-gated external durable store (version assertions).
//   node store-test.mjs        (after: npm install --omit=dev)
//
// Spins up a LOCAL mock KV implementing the contract KLUNKER_STORE_URL
// expects (GET -> {careers,accounts}|null, PUT replaces the whole doc),
// then proves:
//   A. cold boot with KLUNKER_STORE_URL loads a PRE-SEEDED external account
//      before listening — login works immediately, no local file involved;
//   B. a write (register + signed-in join) persists across a full server
//      RESTART pointing at the same mock (independent of the local file:
//      the restart gets a FRESH local db path);
//   C. a FAILED external load (mock returns 500) leaves durableLoaded=false,
//      blocks external writes, and the mock's stored bytes stay byte-for-byte
//      unchanged across register attempts + debounce + SIGTERM, while a
//      guest can still play from the local fallback;
//   D. env-unset regression: version/flags are local-file mode and the
//      register/login/token flow behaves exactly as 1.1.0.
// Prints PASS lines; exits non-zero on any failure.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NAME = 'StoreAce', KEY = 'storeace', PASSWORD = 'correct-horse-9', WRONG = 'wrong-horse-9';
const SEED_NAME = 'SeededPro', SEED_KEY = 'seededpro', SEED_PW = 'seeded-pw-9';
let checks = 0;
let currentChild = null;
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
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: res.status, body };
}
function postJson(base, pathname, obj) {
  return fetchJson(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) });
}
async function waitHealth(base, pred, timeoutMs = 20000) {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < timeoutMs) {
    try {
      const h = await fetchJson(`${base}/health`);
      if (h.status === 200 && h.body?.ok && pred(h.body)) return h.body;
      last = h.body;
    } catch (e) { last = e.message; }
    await sleep(150);
  }
  throw new Error(`server not healthy at ${base}: ${JSON.stringify(last)}`);
}
function startServer(port, dbPath, storeEnv) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: HERE,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: '12', ...storeEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => process.stdout.write(`  [server] ${d}`));
  child.stderr.on('data', d => process.stdout.write(`  [server-err] ${d}`));
  currentChild = child;
  return child;
}
async function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return child?.exitCode ?? null;
  const exited = new Promise(r => child.once('exit', (code) => r(code)));
  child.kill('SIGTERM');
  const race = await Promise.race([exited, sleep(10000).then(() => null)]);
  if (race === null) { child.kill('SIGKILL'); await exited; }
  if (currentChild === child) currentChild = null;
  return race;
}
function joinClient(port, join) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    openClients.add(ws);
    const done = (v) => { try { ws.close(); } catch {} openClients.delete(ws); resolve(v); };
    const timer = setTimeout(() => done({ result: 'timeout' }), 9000);
    ws.on('open', () => ws.send(JSON.stringify(join)));
    ws.on('message', (data) => {
      let m; try { m = JSON.parse(String(data)); } catch { return; }
      if (m.t === 'welcome') { clearTimeout(timer); done({ result: 'welcome', msg: m }); }
      if (m.t === 'error') { clearTimeout(timer); done({ result: 'error', msg: m }); }
    });
    ws.on('error', () => { clearTimeout(timer); done({ result: 'ws-error' }); });
  });
}
const wsUrl = (p) => `ws://127.0.0.1:${p}`;

// ------------------------------------------------------------ mock KV --
function startMockKV() {
  return new Promise((resolve) => {
    const state = { doc: null, puts: 0, gets: 0, failGets: false, lastPutBytes: null };
    const server = http.createServer((req, res) => {
      const send = (code, body) => {
        const text = body === null ? '' : JSON.stringify(body);
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(text);
      };
      if (req.url !== '/kv/klunker-store') { send(404, null); return; }
      if (req.method === 'GET') {
        state.gets += 1;
        if (state.failGets) { send(500, { error: 'mock failure' }); return; }
        send(200, state.doc); // null -> '' per contract; server treats empty as empty store
        return;
      }
      if (req.method === 'PUT') {
        let buf = '';
        req.on('data', d => { buf += d; });
        req.on('end', () => {
          try { state.doc = JSON.parse(buf); } catch { send(400, { error: 'bad json' }); return; }
          state.puts += 1; state.lastPutBytes = buf;
          send(200, { ok: true });
        });
        return;
      }
      send(405, null);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, state, url: `http://127.0.0.1:${port}/kv/klunker-store` });
    });
  });
}
function seedDoc() {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(SEED_PW, salt, 64).toString('hex');
  return {
    careers: { [SEED_KEY]: { kills: 11, deaths: 3, matches: 7, wins: 2 } },
    accounts: { [SEED_KEY]: { salt, hash, name: SEED_NAME, createdAt: 1700000000000 } },
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-store-'));
  console.log(`[store-test] temp=${tmp} node=${process.version}`);
  const mock = await startMockKV();
  console.log(`[store-test] mock KV at ${mock.url}`);
  let token = null;

  try {
    // ---- A+B: cold boot loads seeded external account; write persists ----
    mock.state.doc = seedDoc();
    const seedBytes = JSON.stringify(mock.state.doc);
    const portA = await freePort();
    const dbA = path.join(tmp, 'a', 'career.json');
    let child = startServer(portA, dbA, { KLUNKER_STORE_URL: mock.url });
    let health = await waitHealth(`http://127.0.0.1:${portA}`, h => h.durableLoaded === true && h.externalLoaded === true);
    assertPass(health.service.includes('1.10.0'), 'A1 version is 1.10.0', health.service);
    assertPass(health.externalStore === true && health.durableStore === 'external', 'A2 health reports external store', JSON.stringify({ externalStore: health.externalStore, durableStore: health.durableStore }));

    const seededLogin = await postJson(`http://127.0.0.1:${portA}`, '/login', { name: SEED_NAME, password: SEED_PW });
    assertPass(seededLogin.status === 200 && seededLogin.body.token, 'A3 cold boot: seeded external account logs in before any local write', `status=${seededLogin.status} career=${JSON.stringify(seededLogin.body.career)}`);
    assertPass(seededLogin.body.career?.kills === 11 && seededLogin.body.career?.matches === 7, 'A4 seeded career carried over (kills=11, matches=7)', JSON.stringify(seededLogin.body.career));
    const wrong = await postJson(`http://127.0.0.1:${portA}`, '/login', { name: SEED_NAME, password: WRONG });
    assertPass(wrong.status === 401, 'A5 wrong password for seeded account rejected 401', `status=${wrong.status}`);

    const reg = await postJson(`http://127.0.0.1:${portA}`, '/register', { name: NAME, password: PASSWORD });
    assertPass(reg.status === 200 && reg.body.token, 'B1 register under external store', `status=${reg.status}`);
    token = reg.body.token;
    const joined = await joinClient(portA, { t: 'join', name: NAME, cls: 'assault', map: 'neonside', mode: 'ffa', token });
    assertPass(joined.result === 'welcome', 'B2 signed-in join under external store', joined.result);
    // Force the debounced save + shutdown flush, then confirm the mock saw a PUT.
    await sleep(700);
    const codeA = await stopServer(child);
    assertPass(codeA === 0, 'B3 SIGTERM exit 0 (flush attempted)', `exit=${codeA}`);
    assertPass(mock.state.puts >= 1, 'B4 debounced/shutdown save PUT to mock KV', `puts=${mock.state.puts} gets=${mock.state.gets}`);
    assertPass(!!mock.state.doc?.accounts?.[KEY], 'B5 mock doc now holds the new account', Object.keys(mock.state.doc?.accounts || {}).join(','));
    const mockKillsBefore = mock.state.doc.careers?.[SEED_KEY]?.kills;
    assertPass(mockKillsBefore === 11, 'B6 seeded career survived the merge before PUT (kills=11, not reset)', `kills=${mockKillsBefore}`);

    // Restart with a FRESH local db path: only the mock can supply the account.
    const portB = await freePort();
    const dbB = path.join(tmp, 'b-fresh', 'career.json');
    child = startServer(portB, dbB, { KLUNKER_STORE_URL: mock.url });
    health = await waitHealth(`http://127.0.0.1:${portB}`, h => h.durableLoaded === true && h.externalLoaded === true);
    assertPass(health.durableLoaded === true, 'B7 restart (fresh local file) loads external store');
    const relogin = await postJson(`http://127.0.0.1:${portB}`, '/login', { name: NAME, password: PASSWORD });
    assertPass(relogin.status === 200 && relogin.body.token === token, 'B8 same account+token after restart from external store alone', `status=${relogin.status} sameToken=${relogin.body?.token === token}`);
    assertPass(relogin.body.career?.matches >= 1, 'B9 career matches credited before restart persisted externally', JSON.stringify(relogin.body.career));
    const rejoin = await joinClient(portB, { t: 'join', name: NAME, cls: 'assault', map: 'neonside', mode: 'ffa', token });
    assertPass(rejoin.result === 'welcome', 'B10 same token joins after restart', rejoin.result);
    const codeB = await stopServer(child);
    assertPass(codeB === 0, 'B11 second SIGTERM exit 0', `exit=${codeB}`);
    void seedBytes;

    // ---- C: failed load blocks writes, mock bytes unchanged ----
    const putsBeforeFail = mock.state.puts;
    mock.state.failGets = true;
    const failDocBefore = JSON.stringify(mock.state.doc);
    const portC = await freePort();
    const dbC = path.join(tmp, 'c-fail', 'career.json');
    // Stale local file with a competing career: even though local fallback
    // loads, its state must NEVER be PUT over the external doc.
    fs.mkdirSync(path.dirname(dbC), { recursive: true });
    fs.writeFileSync(dbC, JSON.stringify({ careers: { [KEY]: { kills: 999, deaths: 0, matches: 999, wins: 0 } }, accounts: {} }) + '\n');
    child = startServer(portC, dbC, { KLUNKER_STORE_URL: mock.url });
    health = await waitHealth(`http://127.0.0.1:${portC}`, h => h.externalStore === true);
    assertPass(health.durableLoaded === false && health.externalLoaded === false, 'C1 failed boot load: durableLoaded=false, externalLoaded=false', JSON.stringify({ durableLoaded: health.durableLoaded, externalLoaded: health.externalLoaded }));
    const guestJoin = await joinClient(portC, { t: 'join', name: 'GuestStore1', cls: 'assault', map: 'neonside', mode: 'ffa' });
    assertPass(guestJoin.result === 'welcome', 'C2 guest still plays from local fallback while external is down', guestJoin.result);
    const regFail = await postJson(`http://127.0.0.1:${portC}`, '/register', { name: 'BlockedAce', password: PASSWORD });
    assertPass(regFail.status === 200, 'C3 register accepted locally during outage (fallback)', `status=${regFail.status}`);
    await sleep(900); // let any (incorrect) debounced PUT fire
    const codeC = await stopServer(child);
    assertPass(codeC === 0, 'C4 SIGTERM exit 0 during outage', `exit=${codeC}`);
    await sleep(300);
    assertPass(mock.state.puts === putsBeforeFail, 'C5 NO PUT reached the mock while load was failing', `puts=${mock.state.puts} (was ${putsBeforeFail})`);
    assertPass(JSON.stringify(mock.state.doc) === failDocBefore, 'C6 mock bytes byte-for-byte unchanged after outage + shutdown', `len=${JSON.stringify(mock.state.doc).length} vs ${failDocBefore.length}`);
    assertPass(!mock.state.doc.accounts?.['blockedace'], 'C7 outage-only account did not leak into the external store');
    mock.state.failGets = false;

    // ---- D: env-unset regression (1.1.0 behaviour) ----
    const portD = await freePort();
    const dbD = path.join(tmp, 'd-local', 'career.json');
    child = startServer(portD, dbD, {});
    health = await waitHealth(`http://127.0.0.1:${portD}`, h => h.durableLoaded === true);
    assertPass(health.externalStore === false && health.durableStore === 'local-file', 'D1 env-unset: local-file mode flags', JSON.stringify({ externalStore: health.externalStore, durableStore: health.durableStore }));
    assertPass(health.service.includes('1.10.0'), 'D2 env-unset version string', health.service);
    const regD = await postJson(`http://127.0.0.1:${portD}`, '/register', { name: 'LocalAce', password: PASSWORD });
    assertPass(regD.status === 200 && regD.body.token, 'D3 env-unset register works', `status=${regD.status}`);
    const dupD = await postJson(`http://127.0.0.1:${portD}`, '/register', { name: 'LocalAce', password: PASSWORD });
    assertPass(dupD.status === 409, 'D4 env-unset duplicate register 409', `status=${dupD.status}`);
    const badD = await postJson(`http://127.0.0.1:${portD}`, '/login', { name: 'LocalAce', password: WRONG });
    assertPass(badD.status === 401, 'D5 env-unset wrong password 401', `status=${badD.status}`);
    const joinD = await joinClient(portD, { t: 'join', name: 'LocalAce', cls: 'assault', map: 'neonside', mode: 'ffa', token: regD.body.token });
    assertPass(joinD.result === 'welcome', 'D6 env-unset valid-token join', joinD.result);
    const noTokD = await joinClient(portD, { t: 'join', name: 'LocalAce', cls: 'assault', map: 'neonside', mode: 'ffa' });
    assertPass(noTokD.result === 'error' && noTokD.msg?.error === 'auth_required', 'D7 env-unset registered join without token refused auth_required', JSON.stringify(noTokD.msg));
    await sleep(600);
    const codeD = await stopServer(child);
    assertPass(codeD === 0, 'D8 env-unset SIGTERM exit 0', `exit=${codeD}`);
    const localDoc = JSON.parse(fs.readFileSync(dbD, 'utf8'));
    assertPass(!!localDoc.accounts?.['localace'] && !JSON.stringify(localDoc).includes(PASSWORD), 'D9 env-unset local file holds salted account only (no plaintext)');

    console.log(`\nSTORE-TEST PASS (${checks} checks)`);
  } finally {
    for (const ws of openClients) { try { ws.close(); } catch {} }
    if (currentChild && currentChild.exitCode === null) { try { currentChild.kill('SIGKILL'); } catch {} }
    mock.server.close();
  }
}
main().then(() => process.exit(0)).catch((e) => {
  console.error(`\nSTORE-TEST FAIL: ${e.message}`);
  process.exit(1);
});
