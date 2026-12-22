// ============================================================================
// Klunker v2 — authoritative game server (fresh build, ws transport)
//
// Run:  node server.mjs            (PORT env, default 8780, HOST 0.0.0.0)
//   or: npm start
//
// CLIENT CONTRACT (exact, do not change casually):
//   client -> server  {t:'join',  name, cls, map, mode}
//   client -> server  {t:'input', seq, mx, mz, jump, crouch, sprint,
//                      yaw, pitch, fire, ads, reload, dt}
//   server -> client  {t:'welcome', id, map, ...}
//   server -> client  {t:'snap', tick, players:[...]}        (20 Hz)
//   server -> client  {t:'event', kind:'kill'|'hit'|'spawn', ...}
// Accounts (additive; the guest contract above is unchanged):
//   POST /register|/login {name,password} -> {ok,name,token,career}
//   Clients store the token in localStorage ('klunker.token') and send it
//   as join {token}. A REGISTERED callsign joins only with a valid token;
//   guests (unregistered names) still join instantly with no account.
// Extra tolerated fields: input.tick / input.clientTick (client render tick
// for lag rewind), {t:'ping', at} -> {t:'pong', at}. Any x/y/z/vx fields a
// client sends are IGNORED — clients send intent only, never positions.
//
// SIM ADAPTER (the seam with the parallel sim build):
//   import { createPlayer, stepPlayer, WEAPONS, tryShoot } from './sim.js'
//   The real sim.js (../klunker-v2-sim/sim.js) is copied beside this file.
//   This server normalises whatever that module returns (missing fields are
//   defaulted here, stepPlayer may mutate or return a new state object,
//   WEAPONS may be a map or an array) and stays authoritative regardless:
//   ammo, fire-rate, HP, raycasts and respawns are all decided here, so a
//   tryShoot() veto can only ever *reduce* what the server allows.
//   Map format: {id, name, spawns:[{x,y,z,yaw?}], waypoints:[{x,y,z}],
//     boxes:[{x,y,z,w,h,d}]} with x,y,z the MIN corner, Y-up, metres.
//   A maps.json beside this file ({maps:[...]} or {id:def}) overrides the
//   built-in default map(s) when the world owner ships real geometry.
//
// Tick: fixed 20 Hz, one interval driving every room. Snapshots quantized
// (pos 2dp, yaw/pitch 3dp) and carry the live scoreboard (kills/deaths per
// player) every tick, so a client's scoreboard/killfeed update from either
// `snap` or `event kind:kill`.
// ============================================================================

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createPlayer, stepPlayer, WEAPONS as SIM_WEAPONS, tryShoot } from './sim.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = process.env.KLUNKER_VERSION || 'klunker-v2-server/1.1.0';
const PORT = intEnv('PORT', 8780);
const HOST = process.env.HOST || '0.0.0.0';
const TICK_HZ = 20;
const TICK_MS = 1000 / TICK_HZ;
const TICK_DT = 1 / TICK_HZ;
const ROOM_CAP = 24;
const BOT_TARGET = intEnv('BOT_FILL_TARGET', 8); // total players bots fill up to
const RESPAWN_TICKS = 60;          // 3 s at 20 Hz
const HISTORY_TICKS = 60;          // 3 s of rewindable positions per player
const REWIND_MAX_TICKS = 10;       // 500 ms hard clamp on lag rewind
const WORLD_BOUND = 250;
const HEARTBEAT_MS = 15000;
const STALE_INPUT_MS = 300;

function intEnv(name, dflt) { const n = parseInt(process.env[name] || '', 10); return Number.isFinite(n) ? n : dflt; }
function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function q2(v) { return Math.round(num(v, 0) * 100) / 100; }
function q3(v) { return Math.round(num(v, 0) * 1000) / 1000; }
function wrapAngle(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
function sanitizeWord(v, dflt, max = 32) {
  const s = String(v ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, max);
  return s || dflt;
}
function sanitizeName(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 24);
  return s || 'Player';
}
function normalizeKey(name) {
  return String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 24);
}

// ------------------------------------------------------------ accounts --
// Durable JSON store: { careers, accounts } keyed by normalized callsign
// (trimmed, lowercased, whitespace-collapsed, max 24 chars; display casing
// is kept in accounts[key].name). Passwords exist only as salted scrypt
// hashes. Session tokens are a deterministic HMAC of the normalized name
// keyed by the account's salt+hash material, so they validate after a
// server restart/redeploy with no extra env secret; a token changes only
// if the stored salt/hash changes.
const DB_PATH = process.env.KLUNKER_DB_PATH ? path.resolve(process.env.KLUNKER_DB_PATH) : path.join(HERE, 'career.json');
const accounts = {}; // normalized name -> { salt, hash, name (display), createdAt }
const careers = {};  // normalized name -> { kills, deaths, matches, wins }
let durableLoaded = false; // true only after the initial load succeeded
let durable = false;       // true once durable storage is loaded & writable
let saveTimer = null;
const SCRYPT_KEYLEN = 64;

function emptyCareer() { return { kills: 0, deaths: 0, matches: 0, wins: 0 }; }
function saneCount(v) { const n = Math.round(num(v, 0)); return Number.isFinite(n) && n > 0 ? n : 0; }
function saneCareer(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return emptyCareer();
  return { kills: saneCount(c.kills), deaths: saneCount(c.deaths), matches: saneCount(c.matches), wins: saneCount(c.wins) };
}
function ensureCareer(key) { if (!careers[key]) careers[key] = emptyCareer(); return careers[key]; }
function creditCareer(key, field) {
  if (!key) return;
  const c = ensureCareer(key);
  c[field] = saneCount(c[field]) + 1;
  scheduleSave();
}
function hashPassword(password, salt) { return crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN); }
function tokenFor(key, acct) {
  return crypto.createHmac('sha256', `${acct.salt}:${acct.hash}`).update(key).digest('hex');
}
function validToken(key, acct, token) {
  if (!acct || typeof token !== 'string' || !token) return false;
  const expected = Buffer.from(tokenFor(key, acct));
  const given = Buffer.from(token);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
function verifyPassword(acct, password) {
  try {
    const got = hashPassword(password, acct.salt);
    const stored = Buffer.from(String(acct.hash), 'hex');
    return got.length === stored.length && crypto.timingSafeEqual(got, stored);
  } catch { return false; }
}
function applyLoadedStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('store root is not an object');
  const hasStore = 'careers' in raw || 'accounts' in raw;
  const rawCareers = hasStore ? (raw.careers || {}) : raw; // legacy flat career-only file
  const rawAccounts = hasStore ? (raw.accounts || {}) : {};
  if (!rawCareers || typeof rawCareers !== 'object' || Array.isArray(rawCareers)) throw new Error('store.careers is not an object');
  if (!rawAccounts || typeof rawAccounts !== 'object' || Array.isArray(rawAccounts)) throw new Error('store.accounts is not an object');
  for (const [k, v] of Object.entries(rawCareers)) { const key = normalizeKey(k); if (key) careers[key] = saneCareer(v); }
  for (const [k, v] of Object.entries(rawAccounts)) {
    const key = normalizeKey(k);
    if (key && v && typeof v.salt === 'string' && v.salt && typeof v.hash === 'string' && v.hash) {
      accounts[key] = { salt: v.salt, hash: v.hash, name: sanitizeName(v.name || k), createdAt: saneCount(v.createdAt) };
    }
  }
}
async function loadStore() {
  try {
    const text = await fs.promises.readFile(DB_PATH, 'utf8');
    applyLoadedStore(JSON.parse(text));
    console.log(`[klunker] durable store loaded from ${DB_PATH} (${Object.keys(accounts).length} account(s), ${Object.keys(careers).length} career(s))`);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      console.log(`[klunker] no durable store at ${DB_PATH} - starting empty (first save creates it)`);
    } else {
      console.error(`[klunker] FAILED to load durable store ${DB_PATH}: ${e.message} - durableLoaded=false, writes blocked, existing file left untouched`);
      return false;
    }
  }
  durableLoaded = true;
  durable = true;
  return true;
}
let storeLoadPromise = null;
function ensureStoreLoaded() { if (!storeLoadPromise) storeLoadPromise = loadStore(); return storeLoadPromise; }
function writeStoreNow() {
  if (!durableLoaded) return false; // never overwrite durable state before a successful load
  try {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const tmp = `${DB_PATH}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ careers, accounts }, null, 2) + '\n');
    fs.renameSync(tmp, DB_PATH);
    return true;
  } catch (e) {
    console.error(`[klunker] durable save failed (${DB_PATH}):`, e?.message || e);
    return false;
  }
}
function flushStore() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  return writeStoreNow();
}
function scheduleSave() {
  if (!durableLoaded || saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; writeStoreNow(); }, 250);
  saveTimer.unref?.();
}


// ---------------------------------------------------------------- sim shim --
// The shipped sim.js uses (spawn, cls) creation, nested pos/vel state,
// collider-array stepping and pellet-event shooting; an older stub used
// (cls, spawn) + flat x/y/z. This adapter speaks the shipped API while
// mirroring flat aliases (x/y/z/vx/vy/vz/crouch) so the rest of the server
// stays sim-agnostic. The server remains authoritative for HP/kills/respawn.
const WEAPONS = new Map();
function normWeapon(raw, k) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || k || 'rifle').toLowerCase();
  return {
    id, name: raw.name || id,
    dmg: num(raw.damage ?? raw.dmg, 26),
    rpm: num(raw.rpm, 600),
    auto: raw.auto ?? (raw.mode ? String(raw.mode) === 'auto' : true),
    mag: num(raw.magSize ?? raw.mag, 30),
    reloadMs: num(raw.reloadMs, 1400),
    range: num(raw.maxRange ?? raw.range, 220),
    spread: num(raw.spread ?? raw.spreadBaseDeg, 0.7),
    pellets: num(raw.pellets, 1),
    headMult: num(raw.headMult, 2),
  };
}
for (const [k, w] of Object.entries(SIM_WEAPONS || {})) {
  const n = normWeapon(w, k);
  if (n) WEAPONS.set(n.id, n);
}
if (Array.isArray(SIM_WEAPONS)) for (const w of SIM_WEAPONS) { const n = normWeapon(w, w?.id); if (n) WEAPONS.set(n.id, n); }
if (!WEAPONS.size) WEAPONS.set('rifle', normWeapon({ id: 'rifle', dmg: 26, rpm: 600, mag: 30, reloadMs: 1400, range: 220, spread: 0.7, pellets: 1 }, 'rifle'));
const DEFAULT_WEAPON = WEAPONS.get('rifle') || WEAPONS.values().next().value;
function magOf(w) { return Math.max(1, Math.round(num(w?.mag, 30))); }
function reloadMsOf(w) { return Math.max(50, num(w?.reloadMs, 1400)); }
function weaponOf(state) {
  const raw = state?.weapon;
  if (raw && typeof raw === 'object') {
    const hit = WEAPONS.get(String(raw.id || '').toLowerCase());
    return hit || normWeapon(raw, raw.id) || DEFAULT_WEAPON;
  }
  return WEAPONS.get(String(state?.weaponId || raw || '').toLowerCase()) || DEFAULT_WEAPON;
}
const CLS_ALIAS = { rifleman: 'assault', assault: 'assault', scout: 'scout', sniper: 'scout', marksman: 'scout', smg: 'smg', gunner: 'smg', runner: 'smg', heavy: 'breacher', breacher: 'breacher', support: 'support', medic: 'support' };
function canonCls(cls) { return CLS_ALIAS[String(cls || '').toLowerCase()] || 'assault'; }

function syncState(st) {
  if (!st || typeof st !== 'object') return st;
  if (st.pos && typeof st.pos === 'object') {
    st.x = num(st.pos.x, 0); st.y = num(st.pos.y, 0); st.z = num(st.pos.z, 0);
  } else {
    st.pos = { x: num(st.x, 0), y: num(st.y, 0), z: num(st.z, 0) };
  }
  if (st.vel && typeof st.vel === 'object') {
    st.vx = num(st.vel.x, 0); st.vy = num(st.vel.y, 0); st.vz = num(st.vel.z, 0);
  } else {
    st.vel = { x: num(st.vx, 0), y: num(st.vy, 0), z: num(st.vz, 0) };
  }
  st.crouch = !!(st.crouched || st.sliding || st.crouch);
  st.height = num(st.height, st.crouch ? 1.25 : 1.8);
  st.eyeHeight = num(st.eyeHeight, st.crouch ? 1.05 : 1.62);
  st.hp = num(st.hp, 100);
  st.maxHp = Math.max(1, num(st.maxHp, st.hp));
  return st;
}

function makeSimPlayer(cls, spawn, idNum, name) {
  const canon = canonCls(cls);
  const s = spawn || {};
  // YAW CONVENTION (parent integration fix, mirror of the client fix):
  // maps.js spawn.yaw is WORLD convention — forward (sin yaw, cos yaw),
  // authored facing map centre. sim.js forward is (-sin yaw, -cos yaw).
  // So a player created/respawned from a map spawn must start at
  // simYaw = spawn.yaw + PI or they face the perimeter wall, not the arena.
  // This is the ONLY create/respawn path (join + respawn both funnel here);
  // mapDefs keep authored world yaw (welcome.mapDef is unchanged), bots are
  // unaffected (botInput derives its own sim-convention yaw every tick).
  const simSpawn = { ...s, yaw: wrapAngle(num(s.yaw, 0) + Math.PI) };
  let p = null;
  const opts = {};
  if (idNum !== undefined) opts.id = `s${idNum}`;
  if (name) opts.name = name;
  try { p = createPlayer(simSpawn, canon, opts); } catch { p = null; }
  if (!p || typeof p !== 'object' || !p.pos) {
    try { p = createPlayer(canon, simSpawn); } catch { p = null; }
  }
  if (!p || typeof p !== 'object') p = {};
  p.yaw = num(p.yaw ?? simSpawn.yaw, 0);
  p.pitch = clamp(num(p.pitch, 0), -1.55, 1.55);
  if (!p.weapon && !p.weaponId) p.weaponId = DEFAULT_WEAPON.id;
  syncState(p);
  p.alive = true;
  return p;
}

function stepSim(state, input, dt, mapDef, room) {
  const colliders = (mapDef && mapDef.boxes) || [];
  const simInput = { ...input, now: room ? room.tick * TICK_DT : 0 };
  let out = null;
  try { out = stepPlayer(state, simInput, dt, colliders); } catch { out = null; }
  const p = (out && typeof out === 'object') ? out : state;
  if (p.pos) {
    p.pos.x = clamp(num(p.pos.x, 0), -WORLD_BOUND, WORLD_BOUND);
    p.pos.y = clamp(num(p.pos.y, 0), -10, 200);
    p.pos.z = clamp(num(p.pos.z, 0), -WORLD_BOUND, WORLD_BOUND);
  } else {
    p.x = clamp(num(p.x, 0), -WORLD_BOUND, WORLD_BOUND);
    p.y = clamp(num(p.y, 0), -10, 200);
    p.z = clamp(num(p.z, 0), -WORLD_BOUND, WORLD_BOUND);
  }
  return syncState(p);
}

// ------------------------------------------------------------------- maps --
function ringSpawns(n, r) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push({ x: q2(Math.cos(a) * r), y: 0, z: q2(Math.sin(a) * r), yaw: Math.atan2(-Math.cos(a), -Math.sin(a)) }); // WORLD convention, facing centre (converted +PI in makeSimPlayer)
  }
  return out;
}

const DEFAULT_MAPS = {
  depot: {
    id: 'depot', name: 'Depot',
    spawns: ringSpawns(8, 16),
    waypoints: ringSpawns(8, 8).concat([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 10 }, { x: -10, y: 0, z: -10 }]),
    // Placeholder cover so raycasts/LOS are meaningful until real maps land.
    boxes: [
      { x: -2, y: 0, z: -2, w: 4, h: 3, d: 4 },
      { x: -12, y: 0, z: 10, w: 3, h: 2, d: 3 }, { x: 9, y: 0, z: 10, w: 3, h: 2, d: 3 },
      { x: -12, y: 0, z: -13, w: 3, h: 2, d: 3 }, { x: 9, y: 0, z: -13, w: 3, h: 2, d: 3 },
      { x: -1.5, y: 0, z: 14, w: 3, h: 1.4, d: 2 }, { x: -1.5, y: 0, z: -16, w: 3, h: 1.4, d: 2 },
      { x: -16, y: 0, z: -1.5, w: 2, h: 1.4, d: 3 }, { x: 14, y: 0, z: -1.5, w: 2, h: 1.4, d: 3 },
    ],
  },
};

const MAPS = new Map(Object.entries(DEFAULT_MAPS));
try {
  const raw = JSON.parse(fs.readFileSync(path.join(HERE, 'maps.json'), 'utf8'));
  const list = Array.isArray(raw) ? raw : Array.isArray(raw.maps) ? raw.maps : Object.values(raw);
  for (const m of list) {
    if (m && m.id) MAPS.set(sanitizeWord(m.id, 'depot'), m);
  }
  if (list.length) console.log(`[klunker] loaded ${list.length} map(s) from maps.json`);
} catch { /* built-in defaults only */ }

function getMapDef(mapId) {
  const id = sanitizeWord(mapId, 'depot');
  const hit = MAPS.get(id);
  if (hit) return { ...hit, id };
  // Unknown map name (world not shipped yet): same sane layout, room still
  // keyed by the requested name so lobbies behave as promised.
  return { ...DEFAULT_MAPS.depot, id, name: id };
}

function boxBounds(b) {
  if (b?.min && b?.max) return { minX: num(b.min.x, 0), minY: num(b.min.y, 0), minZ: num(b.min.z, 0), maxX: num(b.max.x, 0), maxY: num(b.max.y, 0), maxZ: num(b.max.z, 0) };
  const x = num(b?.x ?? b?.minX, 0), y = num(b?.y ?? b?.minY, 0), z = num(b?.z ?? b?.minZ, 0);
  const w = num(b?.w ?? b?.sx ?? (b?.maxX != null ? num(b.maxX, 0) - x : 1), 1);
  const h = num(b?.h ?? b?.sy ?? (b?.maxY != null ? num(b.maxY, 0) - y : 1), 1);
  const d = num(b?.d ?? b?.sz ?? (b?.maxZ != null ? num(b.maxZ, 0) - z : 1), 1);
  return { minX: x, minY: y, minZ: z, maxX: x + w, maxY: y + h, maxZ: z + d };
}

// --------------------------------------------------------------- geometry --
function rayVsAABB(o, d, bb) {
  let tmin = 0, tmax = Infinity;
  const axes = [['x', 'minX', 'maxX'], ['y', 'minY', 'maxY'], ['z', 'minZ', 'maxZ']];
  for (const [a, lo, hi] of axes) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < bb[lo] || o[a] > bb[hi]) return Infinity;
    } else {
      let t1 = (bb[lo] - o[a]) / d[a];
      let t2 = (bb[hi] - o[a]) / d[a];
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}

function wallHitT(origin, dir, boxes) {
  let best = Infinity;
  for (const b of boxes || []) {
    const t = rayVsAABB(origin, dir, boxBounds(b));
    if (t < best) best = t;
  }
  return best;
}

// Closest points between ray O+tD (t>=0) and the vertical capsule segment
// base..base+(0,h,0). Returns {t, dist, y} for the closest approach.
function rayVsCapsule(o, d, base, height) {
  const p1 = { x: base.x, y: base.y + 0.15, z: base.z };
  const p2 = { x: base.x, y: base.y + Math.max(0.4, height), z: base.z };
  const u = d; // unit-ish (we normalise before calling)
  const v = { x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z };
  const w0 = { x: o.x - p1.x, y: o.y - p1.y, z: o.z - p1.z };
  const a = u.x * u.x + u.y * u.y + u.z * u.z;
  const b = u.x * v.x + u.y * v.y + u.z * v.z;
  const c = v.x * v.x + v.y * v.y + v.z * v.z;
  const dd = u.x * w0.x + u.y * w0.y + u.z * w0.z;
  const e = v.x * w0.x + v.y * w0.y + v.z * w0.z;
  const denom = a * c - b * b;
  let s = denom > 1e-9 ? (a * e - b * dd) / denom : 0;
  s = clamp(s, 0, 1);
  let t = (b * s - dd) / (a || 1);
  if (t < 0) { t = 0; s = clamp(e / (c || 1), 0, 1); }
  const cx = o.x + u.x * t, cy = o.y + u.y * t, cz = o.z + u.z * t;
  const px = p1.x + v.x * s, py = p1.y + v.y * s, pz = p1.z + v.z * s;
  return { t, dist: Math.hypot(cx - px, cy - py, cz - pz), y: py };
}

function eyeOf(state) {
  return { x: num(state.x, 0), y: num(state.y, 0) + num(state.eyeHeight, 1.62), z: num(state.z, 0) };
}
function aimDir(yaw, pitch) {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}

// ------------------------------------------------------------------ rooms --
let nextId = 1;
const rooms = new Map(); // key `${map}:${mode}` -> room
const BOT_NAMES = ['Viper', 'Ghost', 'Nova', 'Pixel', 'Rogue', 'Echo', 'Jolt', 'Sable', 'Orion', 'Fable', 'Kite', 'Rune', 'Vanta', 'Onyx', 'Mira', 'Koda', 'Zev', 'Iris', 'Bodhi', 'Lux', 'Tarn', 'Wex', 'Nyx', 'Pax'];
const BOT_CLASSES = ['assault', 'smg', 'scout', 'breacher', 'support'];
const MODES = new Set(['ffa', 'tdm', 'domination', 'ctf', 'elimination']);

function roomKey(map, mode) { return `${sanitizeWord(map, 'depot')}:${sanitizeWord(mode, 'ffa')}`; }

function getOrCreateRoom(mapId, modeId) {
  const key = roomKey(mapId, modeId);
  let room = rooms.get(key);
  if (!room) {
    const mapDef = getMapDef(mapId);
    room = {
      key, map: mapDef.id, mode: sanitizeWord(modeId, 'ffa'),
      mapDef, tick: 0, players: new Map(), // id -> player record
      startedAt: Date.now(),
    };
    rooms.set(key, room);
  }
  return room;
}

function pickSpawn(room, avoidState = null) {
  const spawns = Array.isArray(room.mapDef.spawns) && room.mapDef.spawns.length
    ? room.mapDef.spawns : [{ x: 0, y: 0, z: 0, yaw: 0 }];
  let best = spawns[0], bestScore = -Infinity;
  for (const s of spawns) {
    let minD = Infinity;
    for (const pl of room.players.values()) {
      if (!pl.state.alive || pl === avoidState) continue;
      const st = pl.state;
      const d = (num(st.x, 0) - num(s.x, 0)) ** 2 + (num(st.z, 0) - num(s.z, 0)) ** 2;
      if (d < minD) minD = d;
    }
    const score = Math.min(minD, 900); // prefer far-from-enemy spawns, cap so ties break by order
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return best;
}

function resetPlayerState(rec, spawn) {
  rec.state = makeSimPlayer(rec.cls, spawn, rec.id, rec.name);
  rec.alive = true;
  rec.respawnAtTick = 0;
  rec.ammo = magOf(weaponOf(rec.state));
  rec.reloadingUntilTick = 0;
  rec.nextFireAtTick = 0;
  rec.lastFireTick = -999;
  rec.history.length = 0;
  rec.kills = 0; rec.deaths = 0; rec.hits = 0;
}

function createRec(room, { name, cls, ws, isBot, authKey = null }) {
  const id = nextId++;
  const spawn = pickSpawn(room);
  const rec = {
    id, name: sanitizeName(name), cls: sanitizeWord(cls, 'assault'),
    isBot: !!isBot, ws: ws || null, room,
    authKey: authKey || null, // normalized account key when signed in, else null (guest/bot)
    state: null,
    input: null, lastInputAt: Date.now(), lastInputSeq: -1,
    alive: true, respawnAtTick: 0,
    ammo: 0, reloadingUntilTick: 0, nextFireAtTick: 0, lastFireTick: -999,
    kills: 0, deaths: 0, hits: 0, shotsFired: 0,
    history: [], // {tick,x,y,z,h} ring, newest last
    bot: isBot ? { wp: null, thinkAt: 0, strafeDir: 1, targetId: null } : null,
    joinedAtTick: room.tick,
  };
  resetPlayerState(rec, spawn);
  rec.history.length = 0;
  room.players.set(id, rec);
  return rec;
}

function removeRec(rec, reason = 'leave') {
  const room = rec.room;
  if (!room) return;
  room.players.delete(rec.id);
  rec.ws = null;
  if (!room.players.size) rooms.delete(room.key);
  else broadcastEvent(room, { kind: 'leave', id: rec.id, name: rec.name, reason });
}

function send(rec, obj) {
  if (!rec.ws || rec.ws.readyState !== 1) return;
  try { rec.ws.send(JSON.stringify(obj)); } catch { /* socket racing close */ }
}

function broadcast(room, obj, exceptId = null) {
  const s = JSON.stringify(obj);
  for (const pl of room.players.values()) {
    if (pl.isBot || pl.id === exceptId || !pl.ws || pl.ws.readyState !== 1) continue;
    try { pl.ws.send(s); } catch { /* ignore */ }
  }
}

function broadcastEvent(room, ev, exceptId = null) {
  broadcast(room, { t: 'event', ...ev }, exceptId);
}

function snapshotPlayer(pl) {
  const st = pl.state;
  return {
    id: pl.id, name: pl.name, cls: pl.cls, bot: pl.isBot,
    x: q2(st.x), y: q2(st.y), z: q2(st.z),
    yaw: q3(st.yaw), pitch: q3(st.pitch),
    hp: Math.max(0, Math.round(pl.state.hp)), maxHp: Math.max(1, Math.round(num(st.maxHp, 100))),
    alive: !!pl.alive && num(st.hp, 0) > 0,
    crouch: !!st.crouch,
    weapon: weaponOf(st).id,
    ammo: pl.ammo, reloading: roomTickReloading(pl) || !!pl.state.reloading,
    kills: pl.kills, deaths: pl.deaths,
  };
}
function roomTickReloading(pl) { return pl.room.tick < pl.reloadingUntilTick; }

function roomScoreboard(room) {
  return [...room.players.values()]
    .sort((a, b) => (b.kills - a.kills) || (a.deaths - b.deaths) || (a.id - b.id))
    .map(pl => ({ id: pl.id, name: pl.name, cls: pl.cls, bot: pl.isBot, kills: pl.kills, deaths: pl.deaths, hp: Math.max(0, Math.round(pl.state.hp)), alive: pl.alive }));
}

// ------------------------------------------------------------------- bots --
function botInput(room, rec) {
  const bot = rec.bot;
  const st = rec.state;
  const now = room.tick;
  const inp = { mx: 0, mz: 0, jump: false, crouch: false, sprint: false, yaw: st.yaw, pitch: 0, fire: false, ads: false, reload: false };
  const aliveEnemies = [...room.players.values()].filter(p => p.id !== rec.id && p.alive && num(p.state.hp, 0) > 0);
  let target = aliveEnemies.find(p => p.id === bot.targetId) || null;
  if (!target && aliveEnemies.length) {
    aliveEnemies.sort((a, b) => dist2(st, a.state) - dist2(st, b.state));
    target = aliveEnemies[0];
    bot.targetId = target.id;
  }
  if (target && now >= bot.thinkAt) {
    bot.thinkAt = now + 10; // re-strafe every 0.5 s
    bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
  }
  if (target) {
    const ts = target.state;
    const dx = num(ts.x, 0) - num(st.x, 0), dz = num(ts.z, 0) - num(st.z, 0);
    const d = Math.hypot(dx, dz);
    const desiredYaw = Math.atan2(-dx, -dz);
    st.yaw += clamp(wrapAngle(desiredYaw - st.yaw), -0.14, 0.14);
    const eyeT = num(ts.y, 0) + num(ts.eyeHeight, 1.62);
    const eyeMe = num(st.y, 0) + num(st.eyeHeight, 1.62);
    const aimPitch = d > 0.01 ? Math.atan2(eyeT - eyeMe, d) : 0;
    st.pitch += clamp(aimPitch - st.pitch, -0.1, 0.1);
    inp.yaw = st.yaw; inp.pitch = st.pitch;
    // Approach to a fighting range, strafe the rest.
    inp.mz = d > 14 ? 1 : (d < 5 ? -0.4 : 0.15);
    inp.mx = bot.strafeDir * (d < 20 ? 0.8 : 0.3);
    inp.sprint = d > 18;
    inp.fire = d < 45 && hasLOS(room, eyeOf(st), eyeOf(ts));
    inp.ads = d > 12;
    if (plAmmo(rec) <= 0) inp.reload = true;
    return inp;
  }
  // No visible/located enemy: roam waypoints (loop a shuffled-ish pick).
  const wps = Array.isArray(room.mapDef.waypoints) && room.mapDef.waypoints.length
    ? room.mapDef.waypoints : [{ x: 0, y: 0, z: 0 }];
  if (!bot.wp || (Math.abs(num(st.x, 0) - bot.wp.x) < 1.5 && Math.abs(num(st.z, 0) - bot.wp.z) < 1.5)) {
    bot.wp = wps[Math.floor(Math.random() * wps.length)];
  }
  const dx = bot.wp.x - num(st.x, 0), dz = bot.wp.z - num(st.z, 0);
  const desiredYaw = Math.atan2(-dx, -dz);
  st.yaw += clamp(wrapAngle(desiredYaw - st.yaw), -0.12, 0.12);
  inp.yaw = st.yaw; inp.pitch = st.pitch;
  inp.mz = 1; inp.sprint = true;
  return inp;
}

function dist2(a, b) { return (num(a.x, 0) - num(b.x, 0)) ** 2 + (num(a.z, 0) - num(b.z, 0)) ** 2; }
function plAmmo(rec) { return rec.ammo; }

function hasLOS(room, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  return wallHitT(a, d, room.mapDef.boxes) >= len - 0.5;
}

function ensureBots(room) {
  const humans = [...room.players.values()].filter(p => !p.isBot).length;
  const want = Math.max(0, Math.min(ROOM_CAP, BOT_TARGET) - humans);
  const bots = [...room.players.values()].filter(p => p.isBot).length;
  for (let i = bots; i < want; i++) {
    const name = BOT_NAMES[(room.key.length + i * 7) % BOT_NAMES.length] + (i >= BOT_NAMES.length ? i - BOT_NAMES.length + 1 : '');
    const cls = BOT_CLASSES[i % BOT_CLASSES.length];
    createRec(room, { name, cls, ws: null, isBot: true });
  }
}

// --------------------------------------------------------------- shooting --
function rewindState(room, targetTick) {
  // Returns Map<playerId, {x,y,z,height,crouch}> at (or nearest before) tick.
  const out = new Map();
  const tt = clamp(Math.round(targetTick), room.tick - REWIND_MAX_TICKS, room.tick);
  for (const pl of room.players.values()) {
    let best = null;
    for (let i = pl.history.length - 1; i >= 0; i--) {
      if (pl.history[i].tick <= tt) { best = pl.history[i]; break; }
    }
    if (!best && pl.history.length) best = pl.history[0];
    if (best) out.set(pl.id, best);
    else out.set(pl.id, { tick: tt, x: num(pl.state.x, 0), y: num(pl.state.y, 0), z: num(pl.state.z, 0), h: num(pl.state.height, 1.8), crouch: !!pl.state.crouch });
  }
  return out;
}

function resolveShot(room, shooter, input) {
  const st = shooter.state;
  if (!shooter.alive || num(st.hp, 0) <= 0) return;
  const w = weaponOf(st);
  const mag = magOf(w);
  const nowSec = room.tick * TICK_DT;

  if (input.reload) {
    if ('ammoInMag' in st) {
      if (!st.reloading && num(st.ammoInMag, mag) < mag) {
        st.reloading = true;
        st.reloadEndsAt = nowSec + reloadMsOf(w) / 1000;
      }
    } else if (shooter.ammo < mag && room.tick >= shooter.reloadingUntilTick) {
      shooter.reloadingUntilTick = room.tick + Math.max(1, Math.round(reloadMsOf(w) / TICK_MS));
    }
    return;
  }
  if (!input.fire) return;

  // Lag rewind: targets evaluated where they were when the shot was taken.
  // Client tick clamped to the sim ceiling (300 ms / 6 ticks at 20 Hz).
  const clientTick = num(input.tick ?? input.clientTick ?? room.tick, room.tick);
  const targetTick = clamp(Math.round(clientTick), room.tick - 6, room.tick);
  const past = rewindState(room, targetTick);
  const clones = [...room.players.values()].map(pl => {
    const c = { ...pl.state };
    const pp = past.get(pl.id);
    if (pp && c.pos) c.pos = { x: num(pp.x, c.pos.x), y: num(pp.y, c.pos.y), z: num(pp.z, c.pos.z) };
    else if (pp) { c.x = num(pp.x, c.x); c.y = num(pp.y, c.y); c.z = num(pp.z, c.z); }
    if (pp && pp.h !== undefined) c.height = num(pp.h, c.height);
    c.alive = pl.alive && num(pl.state.hp, 0) > 0;
    return c;
  });

  let events = null;
  try { events = tryShoot(st, room.mapDef.boxes || [], clones, nowSec); } catch { events = null; }

  if (Array.isArray(events)) {
    if ('ammoInMag' in st) shooter.ammo = num(st.ammoInMag, shooter.ammo);
    const shotEv = events.find(e => e && e.type === 'shot');
    if (!shotEv) return; // rejected by sim: cooldown/reloading/empty/trigger-held
    shooter.shotsFired += 1;
    const bySimId = new Map([...room.players.values()].map(pl => [String(pl.state.id ?? pl.id), pl]));
    for (const pel of shotEv.pellets || []) {
      if (!pel || pel.type !== 'hit' || pel.targetId == null) continue;
      const victim = bySimId.get(String(pel.targetId));
      if (!victim || victim.id === shooter.id) continue;
      const dmg = Math.max(1, Math.round(num(pel.damage, 0)));
      victim.state.hp = Math.max(0, num(victim.state.hp, 100) - dmg);
      shooter.hits += 1;
      send(shooter, { t: 'event', kind: 'hit', victim: victim.id, victimName: victim.name, dmg, head: !!pel.headshot, dist: q2(pel.dist) });
      if (victim.state.hp <= 0 && victim.alive) {
        victim.alive = false;
        victim.deaths += 1;
        shooter.kills += 1;
        creditCareer(shooter.authKey, 'kills');
        creditCareer(victim.authKey, 'deaths');
        victim.respawnAtTick = room.tick + RESPAWN_TICKS;
        broadcastEvent(room, {
          kind: 'kill', killer: shooter.id, killerName: shooter.name,
          victim: victim.id, victimName: victim.name,
          weapon: w.id, head: !!pel.headshot, dist: q2(pel.dist),
          killerKills: shooter.kills, victimDeaths: victim.deaths,
        });
      }
    }
    return;
  }

  // Legacy fallback (stub-style sim): server-owned rate/ammo + raycast.
  if (room.tick < shooter.nextFireAtTick) return;
  const intervalTicks = Math.max(1, Math.round((60 / Math.max(1, num(w.rpm, 600))) * TICK_HZ));
  shooter.nextFireAtTick = room.tick + intervalTicks;
  if (room.tick < shooter.reloadingUntilTick) return;
  if (shooter.ammo <= 0) {
    shooter.reloadingUntilTick = room.tick + Math.max(1, Math.round(reloadMsOf(w) / TICK_MS));
    return;
  }
  shooter.ammo -= 1;
  shooter.lastFireTick = room.tick;
  shooter.shotsFired += 1;
  const pellets = Math.max(1, Math.round(num(w.pellets, 1)));
  const range = Math.max(10, num(w.range, 220));
  const spreadRad = (num(w.spread, 0.7) * Math.PI) / 180 * (input.ads ? 0.45 : 1);
  const headMult = Math.max(1, num(w.headMult, 2));
  const origin = eyeOf(st);
  const dir0 = aimDir(num(st.yaw, 0), num(st.pitch, 0));
  for (let pIdx = 0; pIdx < pellets; pIdx++) {
    const d = { ...dir0 };
    if (spreadRad > 0) {
      const a = Math.random() * Math.PI * 2;
      const r = spreadRad * Math.sqrt(Math.random());
      const right = { x: Math.cos(st.yaw), y: 0, z: -Math.sin(st.yaw) };
      const upv = { x: -Math.sin(st.yaw) * Math.sin(st.pitch), y: Math.cos(st.pitch), z: -Math.cos(st.yaw) * Math.sin(st.pitch) };
      d.x += (right.x * Math.cos(a) + upv.x * Math.sin(a)) * r;
      d.y += (right.y * Math.cos(a) + upv.y * Math.sin(a)) * r;
      d.z += (right.z * Math.cos(a) + upv.z * Math.sin(a)) * r;
    }
    const len = Math.hypot(d.x, d.y, d.z) || 1;
    d.x /= len; d.y /= len; d.z /= len;
    const wallT = wallHitT(origin, d, room.mapDef.boxes);
    const maxT = Math.min(range, wallT);
    let best = null;
    for (const pl of room.players.values()) {
      if (pl.id === shooter.id || !pl.alive || num(pl.state.hp, 0) <= 0) continue;
      const pos = past.get(pl.id) || pl.state;
      const r = rayVsCapsule(origin, d, { x: num(pos.x, 0), y: num(pos.y, 0), z: num(pos.z, 0) }, num(pos.h, 1.8));
      if (r.t < maxT && r.dist <= 0.55 && (!best || r.t < best.t)) best = { victim: pl, t: r.t, y: r.y, pos };
    }
    if (!best) continue;
    const victim = best.victim;
    const headY = num(best.pos.y, 0) + num(best.pos.h, 1.8) - 0.28;
    const isHead = best.y >= headY;
    let dmg = num(w.dmg, 26) * (isHead ? headMult : 1);
    if (best.t > range * 0.6) dmg *= 1 - 0.35 * ((best.t - range * 0.6) / (range * 0.4));
    dmg = Math.max(1, Math.round(dmg));
    victim.state.hp = Math.max(0, num(victim.state.hp, 100) - dmg);
    shooter.hits += 1;
    send(shooter, { t: 'event', kind: 'hit', victim: victim.id, victimName: victim.name, dmg, head: isHead, dist: q2(best.t) });
    if (victim.state.hp <= 0 && victim.alive) {
      victim.alive = false;
      victim.deaths += 1;
      shooter.kills += 1;
      creditCareer(shooter.authKey, 'kills');
      creditCareer(victim.authKey, 'deaths');
      victim.respawnAtTick = room.tick + RESPAWN_TICKS;
      broadcastEvent(room, {
        kind: 'kill', killer: shooter.id, killerName: shooter.name,
        victim: victim.id, victimName: victim.name,
        weapon: w.id, head: isHead, dist: q2(best.t),
        killerKills: shooter.kills, victimDeaths: victim.deaths,
      });
    }
  }
}

// --------------------------------------------------------------------- tick --
function sanitizeInput(raw) {
  const r = raw || {};
  return {
    seq: Number.isFinite(Number(r.seq)) ? Math.round(Number(r.seq)) : -1,
    mx: clamp(num(r.mx, 0), -1, 1),
    mz: clamp(num(r.mz, 0), -1, 1),
    jump: !!r.jump, crouch: !!r.crouch, sprint: !!r.sprint,
    yaw: num(r.yaw, 0), pitch: clamp(num(r.pitch, 0), -1.55, 1.55),
    fire: !!r.fire, ads: !!r.ads, reload: !!r.reload,
    dt: clamp(num(r.dt, TICK_DT), 0, 0.25),
    tick: r.tick, clientTick: r.clientTick,
    // x/y/z/vx/vy/vz from clients are deliberately dropped here.
  };
}

function stepRoom(room) {
  room.tick += 1;
  const tick = room.tick;
  for (const rec of [...room.players.values()]) {
    // Respawn
    if (!rec.alive && tick >= rec.respawnAtTick && rec.respawnAtTick > 0) {
      const spawn = pickSpawn(room, rec);
      const kills = rec.kills, deaths = rec.deaths;
      rec.state = makeSimPlayer(rec.cls, spawn, rec.id, rec.name);
      rec.kills = kills; rec.deaths = deaths;
      rec.alive = true; rec.ammo = magOf(weaponOf(rec.state));
      rec.reloadingUntilTick = 0; rec.nextFireAtTick = 0; rec.respawnAtTick = 0;
      rec.history.length = 0;
      const spawnEv = { kind: 'spawn', id: rec.id, name: rec.name, x: q2(rec.state.x), y: q2(rec.state.y), z: q2(rec.state.z) };
      broadcastEvent(room, spawnEv, rec.id); // everyone else sees one spawn...
      send(rec, { t: 'event', ...spawnEv });  // ...and the respawned player exactly one
    }
    if (rec.reloadingUntilTick && tick >= rec.reloadingUntilTick) {
      rec.ammo = magOf(weaponOf(rec.state));
      rec.reloadingUntilTick = 0;
    }
    if ('ammoInMag' in rec.state) rec.ammo = rec.state.ammoInMag;

    let input;
    if (rec.isBot) {
      input = rec.alive ? botInput(room, rec) : null;
    } else {
      const fresh = rec.input && (Date.now() - rec.lastInputAt <= STALE_INPUT_MS);
      input = (rec.alive && fresh) ? rec.input : { mx: 0, mz: 0, jump: false, crouch: false, sprint: false, yaw: rec.state.yaw, pitch: rec.state.pitch, fire: false, ads: false, reload: false };
    }
    if (rec.alive && input) {
      rec.state = stepSim(rec.state, input, TICK_DT, room.mapDef, room);
      if (rec.isBot) {
        // botInput already steered yaw/pitch directly for responsiveness;
        // keep sim's view authoritative after the step.
      }
      resolveShot(room, rec, input);
    }
    // History ring for lag rewind (push after moving, newest at end).
    rec.history.push({
      tick, x: num(rec.state.x, 0), y: num(rec.state.y, 0), z: num(rec.state.z, 0),
      h: num(rec.state.height, rec.state.crouch ? 1.25 : 1.8), crouch: !!rec.state.crouch,
    });
    if (rec.history.length > HISTORY_TICKS) rec.history.shift();
    rec.state.hp = clamp(num(rec.state.hp, 100), 0, Math.max(1, num(rec.state.maxHp, 100)));
    if (rec.alive && rec.state.hp <= 0) { rec.alive = false; rec.respawnAtTick = tick + RESPAWN_TICKS; }
  }
  // Snapshot broadcast (scoreboard embedded every tick).
  const snap = { t: 'snap', tick, time: Date.now(), players: [...room.players.values()].map(snapshotPlayer), scoreboard: roomScoreboard(room) };
  broadcast(room, snap);
}

let tickTimer = null;
let lastTickAt = Date.now();
const tickStats = { ticks: 0, lateMs: 0, maxLateMs: 0 };

function startTickLoop() {
  tickTimer = setInterval(() => {
    const now = Date.now();
    const late = now - lastTickAt - TICK_MS;
    if (late > 25) { tickStats.lateMs += late; tickStats.maxLateMs = Math.max(tickStats.maxLateMs, late); }
    lastTickAt = now;
    for (const room of [...rooms.values()]) {
      try { stepRoom(room); } catch (e) { console.error(`[klunker] room ${room.key} tick error:`, e?.message || e); }
    }
    tickStats.ticks += 1;
    // Prune empty rooms (players gone) so /health rooms count stays honest.
    for (const [key, room] of rooms) if (!room.players.size) rooms.delete(key);
  }, TICK_MS);
  tickTimer.unref?.();
}

// ------------------------------------------------------------------- http --
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm' };
const CLIENT_DIRS = [path.join(HERE, '..', 'client'), path.join(HERE, '..', 'klunker-v2-client'), path.join(HERE, 'client'), path.join(process.cwd(), 'client')];

function resolveStatic(urlPath) {
  const clean = decodeURIComponent((urlPath || '/').split('?')[0]);
  const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  if (rel.includes('..')) return null;
  for (const base of CLIENT_DIRS) {
    const full = path.join(base, rel);
    if (full.startsWith(base) && fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return null;
}

function totalPlayers() { let n = 0; for (const r of rooms.values()) n += r.players.size; return n; }

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(body);
}
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 16384) { reject(Object.assign(new Error('body_too_large'), { status: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('invalid_json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
function handleAuthBody(res, pathname, body) {
  const key = normalizeKey(body?.name);
  const password = body?.password;
  if (!key || typeof password !== 'string' || password.length < 4 || password.length > 128) {
    return sendJson(res, 400, { ok: false, error: 'invalid_input', message: 'name required (1-24 chars after trim); password must be a string of 4-128 chars' });
  }
  if (pathname === '/register') {
    if (accounts[key]) return sendJson(res, 409, { ok: false, error: 'name_taken' });
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(password, salt).toString('hex');
    accounts[key] = { salt, hash, name: sanitizeName(body.name), createdAt: Date.now() };
    const career = ensureCareer(key);
    scheduleSave();
    return sendJson(res, 200, { ok: true, name: accounts[key].name, token: tokenFor(key, accounts[key]), career: { ...career } });
  }
  const acct = accounts[key];
  if (!acct || !verifyPassword(acct, password)) return sendJson(res, 401, { ok: false, error: 'invalid_credentials' });
  return sendJson(res, 200, { ok: true, name: acct.name, token: tokenFor(key, acct), career: { ...ensureCareer(key) } });
}

const httpServer = http.createServer((req, res) => {
  const url = req.url || '/';
  if (url === '/health' || url.startsWith('/health?')) {
    const body = JSON.stringify({ ok: true, service: VERSION, version: VERSION, rooms: rooms.size, players: totalPlayers(), tickHz: TICK_HZ, durable, durableLoaded, uptimeMs: Math.round(process.uptime() * 1000), node: process.version });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    return res.end(body);
  }
  const pathname = url.split('?')[0];
  if (pathname === '/register' || pathname === '/login') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' });
      return res.end();
    }
    if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
    readJsonBody(req)
      .then((body) => handleAuthBody(res, pathname, body))
      .catch((e) => sendJson(res, e.status || 400, { ok: false, error: e.message === 'body_too_large' ? 'body_too_large' : 'invalid_json' }));
    return;
  }
  if (url === '/' || url.startsWith('/?')) {
    // Fallback topology: if a client build sits beside us, serve it at the
    // root; the plain banner is only for dev boxes with no client present.
    const idx = resolveStatic('/');
    if (idx) {
      res.writeHead(200, { 'content-type': MIME['.html'] });
      return fs.createReadStream(idx).pipe(res);
    }
    const body = `klunker v2 authoritative server (${VERSION}) — ws on same port; GET /health for status. Rooms: ${rooms.size}, players: ${totalPlayers()}.\n`;
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end(body);
  }
  const file = resolveStatic(url);
  if (file) {
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
    return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'not_found', path: url }));
});

// ---------------------------------------------------------------------- ws --
const wss = new WebSocketServer({ noServer: true });
const clientRecs = new WeakMap(); // ws -> rec

httpServer.on('upgrade', (req, socket, head) => {
  // Any path upgrades to the game socket (clients may use / or /ws).
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(String(data)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'ping') { safeSend(ws, { t: 'pong', at: msg.at ?? null, serverTime: Date.now() }); return; }

    if (msg.t === 'join') {
      const existing = clientRecs.get(ws);
      if (existing) { send(existing, { t: 'error', error: 'already_joined' }); return; }
      // Account gate: a REGISTERED callsign may only join with its valid
      // token (never joined, no welcome, on refusal). Guests (unregistered
      // names) join instantly exactly as before.
      const authKeyName = normalizeKey(msg.name);
      const acct = authKeyName ? accounts[authKeyName] : null;
      let authKey = null;
      if (acct) {
        if (typeof msg.token !== 'string' || !msg.token) { safeSend(ws, { t: 'error', error: 'auth_required' }); return; }
        if (!validToken(authKeyName, acct, msg.token)) { safeSend(ws, { t: 'error', error: 'auth_invalid' }); return; }
        authKey = authKeyName;
      }
      const mapId = sanitizeWord(msg.map, 'depot');
      const modeId = sanitizeWord(msg.mode, 'ffa');
      const room = getOrCreateRoom(mapId, modeId);
      if (room.players.size >= ROOM_CAP) {
        safeSend(ws, { t: 'error', error: 'room_full', map: mapId, mode: modeId, cap: ROOM_CAP });
        return;
      }
      const rec = createRec(room, { name: msg.name, cls: msg.cls || msg.class || 'assault', ws, isBot: false, authKey });
      let career = null;
      if (authKey) {
        career = ensureCareer(authKey);
        career.matches = saneCount(career.matches) + 1;
        scheduleSave();
        career = { ...career };
      }
      // Honour a spawn yaw hint from the sim spawn; drop any client position.
      clientRecs.set(ws, rec);
      ensureBots(room);
      const st = rec.state;
      safeSend(ws, {
        t: 'welcome', id: rec.id, map: room.map, mode: room.mode, cls: rec.cls,
        tickHz: TICK_HZ, tick: room.tick, cap: ROOM_CAP,
        spawn: { x: q2(st.x), y: q2(st.y), z: q2(st.z), yaw: q3(st.yaw) },
        weapon: weaponOf(st).id, hp: Math.round(st.hp), maxHp: Math.round(num(st.maxHp, 100)),
        auth: authKey ? { signedIn: true, name: acct.name } : { signedIn: false },
        career,
        players: [...room.players.values()].map(snapshotPlayer),
        scoreboard: roomScoreboard(room),
        mapDef: { id: room.mapDef.id, name: room.mapDef.name || room.map, spawns: room.mapDef.spawns || [], waypoints: room.mapDef.waypoints || [], boxes: room.mapDef.boxes || [] },
      });
      broadcastEvent(room, { kind: 'join', id: rec.id, name: rec.name, cls: rec.cls, players: room.players.size }, rec.id);
      return;
    }

    const rec = clientRecs.get(ws);
    if (!rec) { safeSend(ws, { t: 'error', error: 'not_joined' }); return; }
    if (msg.t === 'input') {
      const input = sanitizeInput(msg);
      if (input.seq >= 0 && rec.lastInputSeq >= 0 && input.seq < rec.lastInputSeq) {
        // Out-of-order packet: ignore (keep newest intent).
        return;
      }
      if (input.seq >= 0) rec.lastInputSeq = input.seq;
      rec.input = input;
      rec.lastInputAt = Date.now();
      return;
    }
    if (msg.t === 'leave' || msg.t === 'quit') { removeRec(rec, 'leave'); clientRecs.delete(ws); return; }
    // Unknown message types are ignored, never trusted.
  });
  ws.on('close', () => {
    const rec = clientRecs.get(ws);
    if (rec) { removeRec(rec, 'disconnect'); clientRecs.delete(ws); }
  });
  ws.on('error', () => {
    const rec = clientRecs.get(ws);
    if (rec) { removeRec(rec, 'error'); clientRecs.delete(ws); }
  });
});

function safeSend(ws, obj) { try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch { /* ignore */ } }

// Heartbeat: terminate sockets that missed a pong cycle.
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { try { ws.terminate(); } catch { /* ignore */ } continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignore */ }
  }
}, HEARTBEAT_MS);
heartbeatTimer.unref?.();

// ------------------------------------------------------------------ boot --
export function startServer(port = PORT, host = HOST) {
  return (async () => {
    await ensureStoreLoaded(); // durable load BEFORE listening; writes stay blocked if it failed
    return new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(port, host, () => {
        console.log(`[klunker] ${VERSION} listening on ws://${host}:${port} (tick ${TICK_HZ}Hz, cap ${ROOM_CAP}/room, bots fill to ${BOT_TARGET}, durable ${DB_PATH} loaded=${durableLoaded})`);
        resolve({ port, host, server: httpServer, wss });
      });
    });
  })();
}

async function shutdown(signal) {
  console.log(`[klunker] ${signal} received — shutting down gracefully`);
  flushStore(); // persist debounced state before exit (no-op unless the initial load succeeded)
  if (tickTimer) clearInterval(tickTimer);
  clearInterval(heartbeatTimer);
  for (const room of rooms.values()) {
    broadcastEvent(room, { kind: 'shutdown', reason: signal });
  }
  for (const ws of wss.clients) { try { ws.close(1001, 'server shutdown'); } catch { /* ignore */ } }
  await new Promise((r) => wss.close(() => r()));
  await new Promise((r) => httpServer.close(() => r()));
  console.log('[klunker] shutdown complete');
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM').catch(() => process.exit(1)));
process.on('SIGINT', () => shutdown('SIGINT').catch(() => process.exit(1)));

const isMain = (() => {
  try { return path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url); } catch { return false; }
})();
if (isMain) {
  startTickLoop();
  // Reap empty rooms promptly even between ticks.
  setInterval(() => { for (const [k, r] of rooms) if (!r.players.size) rooms.delete(k); }, 5000).unref?.();
  startServer(PORT, HOST).catch((e) => { console.error('[klunker] failed to start:', e); process.exit(1); });
}

export { rooms, MAPS, wss, httpServer, startTickLoop, sanitizeInput, flushStore };
