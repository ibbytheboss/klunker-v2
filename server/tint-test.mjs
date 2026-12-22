// tint-test.mjs — Klunker v2 LOADOUT TINTS slice proof harness.
//   (a) join tint 5 -> welcome.tint 5, self snap row tint 5, self scoreboard row tint 5
//   (b) two-client round-trip: peer joins tint 3; B's snaps show peer tint 3,
//       peer sees B tint 6 (plus A tint 5 / B tint 6 cross-checks)
//   (c) hostile tints (99,-1,'red',2.5,{},null,missing) -> welcome/snap tint 0, never echoed
//   (d) bots in snaps all carry in-range integer tints, round-robin variety
//   (e) teams + domination joins carry tint (welcome + snap + scoreboard spot-check)
//   (f) the three TINT_PALETTE copies (ui.js/app.js/server.mjs) are identical, 8 distinct
//       vivid values, index 0 = 0x5a6b4a default; sanitize logic is integer-index only
// Spawns server.mjs locally. Exit 0 = PASS, 1 = FAIL. Run: node tint-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../server
const ROOT = path.dirname(HERE);
const MAP = 'depot';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail += 1; failures.push(name); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isTint = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 8;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
async function waitHealth(port, timeoutMs = 20000) {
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
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'klunker-tint-')), 'career.json');
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', KLUNKER_DB_PATH: dbPath, BOT_FILL_TARGET: String(botTarget) };
  delete env.KLUNKER_DOM_WIN; delete env.KLUNKER_STORE_URL;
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
    this.ws = null; this.welcome = null; this.id = null;
    this.snaps = []; // {tick, players, byId, scoreboard, fromWelcome}
  }
  lastSnap() { return this.snaps[this.snaps.length - 1] || null; }
  selfRow() { const s = this.lastSnap(); return s ? (s.byId.get(this.id) || null) : null; }
  otherRow(id) { const s = this.lastSnap(); return s ? (s.byId.get(id) || null) : null; }
  selfScoreRow() {
    const s = this.lastSnap();
    if (!s || !Array.isArray(s.scoreboard)) return null;
    return s.scoreboard.find((r) => r.id === this.id) || null;
  }
  async join(msg) {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`${this.name}: open timeout`)), 8000);
      this.ws.once('open', () => { clearTimeout(to); resolve(); });
      this.ws.once('error', reject);
    });
    this.ws.on('message', (data) => {
      let m; try { m = JSON.parse(String(data)); } catch { return; }
      if (m.t === 'welcome') {
        this.welcome = m; this.id = m.id;
        this.snaps.push({ tick: m.tick || 0, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), scoreboard: m.scoreboard || [], fromWelcome: true });
      } else if (m.t === 'snap') {
        this.snaps.push({ tick: m.tick, players: m.players || [], byId: new Map((m.players || []).map((p) => [p.id, p])), scoreboard: m.scoreboard || [] });
        if (this.snaps.length > 400) this.snaps.splice(0, this.snaps.length - 400);
      }
    });
    this.ws.send(JSON.stringify(msg));
    const t0 = Date.now();
    while (!this.welcome && Date.now() - t0 < 8000) await sleep(40);
    if (!this.welcome) throw new Error(`${this.name}: no welcome`);
    return this.welcome;
  }
  async waitSnap(timeoutMs = 6000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const s = this.lastSnap();
      if (s && !s.fromWelcome) return s;
      await sleep(60);
    }
    return this.lastSnap();
  }
  close() { try { this.ws && this.ws.close(); } catch { /* gone */ } }
}
const joinMsg = (name, extra = {}) => ({ t: 'join', name, cls: 'assault', map: MAP, mode: 'ffa', ...extra });

// ------------------------------------------------ palette identity (f) --
function paletteOf(rel) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const m = src.match(/TINT_PALETTE\s*=\s*\[([^\]]+)\]/);
  if (!m) return { src, vals: null };
  const vals = [...m[1].matchAll(/0x[0-9a-fA-F]+/g)].map((x) => parseInt(x[0], 16));
  return { src, vals };
}
function palettePhase() {
  console.log('\n[palette] three copies identical + sanitize shape');
  const ui = paletteOf('ui.js'), app = paletteOf('app.js'), srv = paletteOf('server/server.mjs');
  check('F1 ui.js TINT_PALETTE found (8 values)', Array.isArray(ui.vals) && ui.vals.length === 8, JSON.stringify(ui.vals));
  check('F2 app.js TINT_PALETTE found (8 values)', Array.isArray(app.vals) && app.vals.length === 8, JSON.stringify(app.vals));
  check('F3 server.mjs TINT_PALETTE found (8 values)', Array.isArray(srv.vals) && srv.vals.length === 8, JSON.stringify(srv.vals));
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  check('F4 ui.js palette === app.js palette', same(ui.vals, app.vals));
  check('F5 app.js palette === server.mjs palette', same(app.vals, srv.vals));
  check('F6 index 0 is the default 0x5a6b4a', Array.isArray(ui.vals) && ui.vals[0] === 0x5a6b4a, ui.vals && ('0x' + ui.vals[0].toString(16)));
  check('F7 all 8 palette values distinct', Array.isArray(ui.vals) && new Set(ui.vals).size === 8);
  check('F8 server sanitize is integer-index only', /function sanitizeTint\(v\)\s*\{\s*return \(typeof v === 'number' && Number\.isInteger\(v\) && v >= 0 && v < TINT_PALETTE\.length\) \? v : 0; \}/.test(srv.src));
  check('F9 ui.js lobby swatches + getConfig tint wired', ui.src.includes('kl-swatches') && ui.src.includes('tint: selectedTint') && ui.src.includes('role="radio"'));
  check('F10 app.js join tint + welcome myTint + remote tintColor wired', app.src.includes('tint:sanitizeTint(cfg.tint)') && app.src.includes('myTint=sanitizeTint(m.tint)') && app.src.includes('tintColor(r.tint)'));
  check('F11 no raw-RGB tint path: clients only ever send cfg.tint index', app.src.includes('tint:sanitizeTint(cfg.tint)') && !/joinMsg\.tint\s*=/.test(app.src));
}

async function main() {
  palettePhase();
  const srv = await spawnServer(8);
  check('server up', srv.up === true);
  if (!srv.up) { console.log(srv.log()); throw new Error('server failed to start'); }
  const clients = [];
  try {
    // (a) valid tint 5, self visibility
    console.log('\n[a] join tint 5');
    const a = new Client(srv.url, 'TintAlpha'); clients.push(a);
    const wa = await a.join(joinMsg('TintAlpha', { tint: 5 }));
    check('A1 welcome tint === 5', wa.tint === 5, `welcome.tint=${JSON.stringify(wa.tint)}`);
    await a.waitSnap();
    check('A2 self snap row tint === 5', a.selfRow()?.tint === 5, `snap.tint=${JSON.stringify(a.selfRow()?.tint)}`);
    check('A3 self scoreboard row tint === 5', a.selfScoreRow()?.tint === 5, `scoreboard.tint=${JSON.stringify(a.selfScoreRow()?.tint)}`);
    const wRowA = (wa.players || []).find((p) => p.id === wa.id);
    check('A4 welcome roster self row tint === 5', wRowA?.tint === 5, `welcome.players tint=${JSON.stringify(wRowA?.tint)}`);

    // (b) round-trip: A tint 3 in a fresh room? No — same room: B joins tint 6; B must see A=5? Use A=5 above.
    // Spec case (b) is two-client: B's snaps show A's tint. A is 5 here; assert exactly that, plus A sees B=6.
    console.log('\n[b] two-client round-trip');
    const b = new Client(srv.url, 'TintBravo'); clients.push(b);
    const wb = await b.join(joinMsg('TintBravo', { tint: 6 }));
    check('B1 B welcome tint === 6', wb.tint === 6, `welcome.tint=${JSON.stringify(wb.tint)}`);
    await b.waitSnap(); await a.waitSnap();
    await sleep(400); await b.waitSnap(); await a.waitSnap();
    check("B2 B's snap shows A's tint 5", b.otherRow(a.id)?.tint === 5, `B sees A tint=${JSON.stringify(b.otherRow(a.id)?.tint)}`);
    check("B3 A's snap shows B's tint 6", a.otherRow(b.id)?.tint === 6, `A sees B tint=${JSON.stringify(a.otherRow(b.id)?.tint)}`);
    check('B4 B self snap tint === 6', b.selfRow()?.tint === 6);
    // Spec-exact round-trip: a third peer joins with tint 3; B must see tint 3 for that peer.
    const c3 = new Client(srv.url, 'TintChar3'); clients.push(c3);
    const wc3 = await c3.join(joinMsg('TintChar3', { tint: 3 }));
    check('B5 peer welcome tint === 3', wc3.tint === 3, `welcome.tint=${JSON.stringify(wc3.tint)}`);
    await b.waitSnap(); await sleep(400); await b.waitSnap(); await c3.waitSnap();
    check("B6 B's snaps show peer tint 3 (spec round-trip)", b.otherRow(c3.id)?.tint === 3, `B sees peer tint=${JSON.stringify(b.otherRow(c3.id)?.tint)}`);
    check("B7 peer's snaps show B tint 6", c3.otherRow(b.id)?.tint === 6, `peer sees B tint=${JSON.stringify(c3.otherRow(b.id)?.tint)}`);

    // (d) bots present, in-range, round-robin variety (checked here while bots fill the room)
    console.log('\n[d] bots carry in-range round-robin tints');
    const snapD = b.lastSnap();
    const botRows = (snapD?.players || []).filter((p) => p.bot === true);
    check('D1 bots present in snap', botRows.length >= 4, `botRows=${botRows.length} total=${snapD?.players?.length}`);
    check('D2 every bot tint is an integer in [0,8)', botRows.every((p) => isTint(p.tint)), JSON.stringify(botRows.map((p) => p.tint)));
    check('D3 bot tints vary (round-robin, >=3 distinct)', new Set(botRows.map((p) => p.tint)).size >= 3, JSON.stringify([...new Set(botRows.map((p) => p.tint))]));
    const sbBots = (snapD?.scoreboard || []).filter((r) => r.bot === true);
    check('D4 every bot scoreboard tint in range', sbBots.length > 0 && sbBots.every((r) => isTint(r.tint)), JSON.stringify(sbBots.map((r) => r.tint)));

    // (c) hostile values -> 0, never echoed
    console.log('\n[c] hostile tint values fall back to 0');
    const hostile = [
      ['99', { tint: 99 }], ['-1', { tint: -1 }], ["'red'", { tint: 'red' }],
      ['2.5', { tint: 2.5 }], ['{}', { tint: {} }], ['null', { tint: null }], ['missing', {}],
    ];
    let hi = 0;
    for (const [label, extra] of hostile) {
      hi += 1;
      const nm = `TintHostile${hi}`;
      const c = new Client(srv.url, nm); clients.push(c);
      const w = await c.join(joinMsg(nm, extra));
      await c.waitSnap();
      check(`C${hi} tint ${label} -> welcome 0`, w.tint === 0, `welcome.tint=${JSON.stringify(w.tint)}`);
      check(`C${hi}b tint ${label} -> self snap 0`, c.selfRow()?.tint === 0, `snap.tint=${JSON.stringify(c.selfRow()?.tint)}`);
      c.close();
      await sleep(120);
    }

    // (e) teams carry tint
    console.log('\n[e] teams + domination carry tint');
    const t1 = new Client(srv.url, 'TintTeamOne'); clients.push(t1);
    const wt = await t1.join({ t: 'join', name: 'TintTeamOne', cls: 'assault', map: MAP, mode: 'teams', tint: 4 });
    check('E1 teams welcome tint === 4', wt.tint === 4, `welcome.tint=${JSON.stringify(wt.tint)} mode=${wt.mode}`);
    check('E2 teams welcome has a team', wt.team === 'red' || wt.team === 'blue', `team=${JSON.stringify(wt.team)}`);
    await t1.waitSnap();
    check('E3 teams self snap tint === 4', t1.selfRow()?.tint === 4, `snap.tint=${JSON.stringify(t1.selfRow()?.tint)}`);
    check('E4 teams self scoreboard tint === 4', t1.selfScoreRow()?.tint === 4, `scoreboard.tint=${JSON.stringify(t1.selfScoreRow()?.tint)}`);
    const t2 = new Client(srv.url, 'TintTeamTwo'); clients.push(t2);
    const wt2 = await t2.join({ t: 'join', name: 'TintTeamTwo', cls: 'assault', map: MAP, mode: 'teams', tint: 7 });
    await t2.waitSnap(); await sleep(300); await t2.waitSnap();
    check("E5 teams peer sees other tint 4", t2.otherRow(t1.id)?.tint === 4, `sees=${JSON.stringify(t2.otherRow(t1.id)?.tint)}`);
    check('E6 teams second welcome tint === 7', wt2.tint === 7);

    const d1 = new Client(srv.url, 'TintDomOne'); clients.push(d1);
    const wd = await d1.join({ t: 'join', name: 'TintDomOne', cls: 'assault', map: MAP, mode: 'domination', tint: 2 });
    check('E7 domination welcome tint === 2', wd.tint === 2, `welcome.tint=${JSON.stringify(wd.tint)} mode=${wd.mode}`);
    await d1.waitSnap();
    check('E8 domination self snap tint === 2', d1.selfRow()?.tint === 2, `snap.tint=${JSON.stringify(d1.selfRow()?.tint)}`);
  } finally {
    for (const c of clients) c.close();
    await stopServer(srv);
  }
  console.log(`\n=== tint test: ${pass} passed, ${fail} failed ===`);
  if (failures.length) console.log('FAILURES: ' + failures.join(' | '));
  console.log(fail === 0 ? 'PASS' : 'FAIL');
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('ERROR', e); console.log('FAIL'); process.exit(1); });
