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
// External durable store (opt-in, additive): set KLUNKER_STORE_URL to a
// simple HTTPS JSON KV endpoint (GET -> {careers,accounts}|null, PUT
// replaces the whole document; see README.md). When set it loads BEFORE
// listening (3 boot retries); durableLoaded stays false until that load
// succeeds; debounced saves merge-max then PUT; a failed load means the
// local file is fallback only and stale local state is never PUT over the
// external store. Unset = the 1.1.0 local-file behaviour unchanged.
// Extra tolerated fields: input.tick / input.clientTick (client render tick
// for lag rewind), {t:'ping', at} -> {t:'pong', at}. Any x/y/z/vx fields a
// client sends are IGNORED — clients send intent only, never positions.
//
// TEAMS MODE (additive; join with mode:'teams', alias 'tdm'/'team'):
//   Every player is auto-assigned to the smaller team by headcount — bots
//   included — tie-broken by smaller total team kills, then by a seeded
//   room RNG. A client MAY hint {team:'red'|'blue'} but the server is
//   authoritative: the hint is honoured only when it keeps |red-blue| <= 1
//   after the join, otherwise the player lands on the smaller team.
//   Friendly fire is OFF server-side: a pellet/ray that lands on a
//   same-team player deals 0 damage and emits NO hit event to the shooter
//   (the shot itself still happens: ammo/cooldown/recoil are unchanged).
//   On the sim path a friendly standing in the line is the pellet's
//   nearest hit, so the pellet is spent without reaching enemies behind
//   them; on the legacy fallback friendlies are skipped as targets.
//   Bots only target enemies and (re)spawn near their own team. Welcome
//   gains {team, teams} and the join/leave events gain {team}; every snap
//   player and scoreboard row gains {team:'red'|'blue'|null} and snap
//   gains {teams:{mode,red:{kills,deaths,players},blue:{...}}} (mode is
//   null outside team modes). In FFA team is ALWAYS null (the key is
//   present with a null value) and every other rule is unchanged. A
//   team-mode room never accepts a join that would break |red-blue| <= 1
//   at the 24-player cap (rejected with error 'team_balance_full' —
//   unreachable while bot fill + assignment keep the room balanced).
//
// DOMINATION MODE (additive; join with mode:'domination'):
//   Red/blue teams exactly as TEAMS (pickTeam balance, friendly fire OFF,
//   bots enemy-only). Three zones A (west), B (centre), C (east), radius 6m,
//   derived from the map's waypoint bounds (x at 20%/50%/80% of the range,
//   z at the range midpoint) and snapped to the nearest waypoint, kept at
//   that waypoint's x/y/z (ground/support height of the waypoint). Capture
//   is server-authoritative 20Hz: a team's alive players inside radius
//   (horizontal distance) contest the zone; the sole team inside — or the
//   nearer team when both are inside but neither is within 2m of the zone
//   centre — progresses captureTeam from 0..1 over 1.5s, then flips owner.
//   CONTESTED rule: when both teams are inside AND either team's nearest
//   alive player is within 2m of the centre, capture REGRESSES at the same
//   1/1.5s rate toward 0 (owner unchanged, captureTeam cleared at 0) — it
//   never flips while contested. With nobody inside, progress also decays
//   at that rate. Each owned zone scores 1 pt/sec for its owner; first team
//   to KLUNKER_DOM_WIN (default 100, env seam for tests only) wins: the
//   server emits {t:'event',kind:'domination_win',winner,scores} exactly
//   once and FREEZES scoring and capture from then on (room stays playable,
//   kills/chat of movement continue, scores/zones no longer change).
//   Broadcast additively: welcome and every snap gain
//   dom:{mode:'domination',zones:[{id,x,z,r,owner,progress,captureTeam}],
//   scores:{red,blue},winner}; outside domination dom is null on both.
//   Domination bots with no close visible enemy retarget the nearest
//   unowned/enemy zone (re-picked every 3-5s) via waypoint steering.
//
// HARDPOINT MODE (additive; join with mode:'hardpoint', alias 'hp'):
//   Red/blue teams exactly as TEAMS/DOMINATION. Three candidate zones
//   A/B/C are placed exactly like Domination zones (waypoint bounds
//   20/50/80% x, mid z, snapped to distinct nearest waypoints, r=6), but
//   exactly ONE zone is active at a time. The active zone rotates
//   A->B->C->A every KLUNKER_HP_ROTATE_SEC seconds (default 30; env seam
//   for tests only, clamped to [1,3600]). On rotation the new active
//   zone starts fresh (owner null, progress 0, captureTeam null); the
//   previous zone keeps its last owner/progress in the payload but does
//   NOT score and does NOT capture while inactive. Capture follows the
//   Domination rules for the ACTIVE zone only (sole/nearer team inside
//   progresses 1/1.5s, contested regresses, empty decays). Scoring is
//   1 pt/sec to the owner of the ACTIVE zone only (fractional, like
//   domination). First team to KLUNKER_HP_WIN (default 100; env seam)
//   emits {t:'event',kind:'hardpoint_win',winner,scores,...} exactly
//   once, credits signed-in winners wins+1/xp+100 exactly once inside
//   that guard, then FREEZES scoring, capture AND rotation (the room
//   stays playable). Broadcast additively: welcome and every snap gain
//   hp:{mode:'hardpoint',zones:[{id,x,z,r,owner,progress,captureTeam,
//   active}],activeId,scores:{red,blue},winner,rotateInSec}; outside
//   hardpoint hp is null on both, and dom stays pure null in hardpoint.
//   Hardpoint bots mirror Domination retargeting but steer only to the
//   ACTIVE zone waypoint, re-picked every 3-5s and immediately on
//   rotation; they fight only enemies within 45m with LOS.
// CAPTURE THE FLAG MODE (additive; join with mode:'ctf', alias 'capture'):
//   Red/blue teams exactly as TEAMS/DOMINATION/HARDPOINT (pickTeam balance,
//   friendly fire OFF, bots enemy-only). One flag per team, home at its
//   base. Bases are derived deterministically from mapDef (no per-map data):
//   red base = waypoint nearest the westmost spawn, blue base = waypoint
//   nearest the eastmost spawn (next-nearest distinct waypoint if both
//   nearest coincide), radius 6m, centre kept at that waypoint's x/y/z.
//   Flag state machine per team {state:'home'|'carried'|'dropped',
//   carrierId, x, y, z} (y internal; payload carries x/z only): an enemy
//   player within 2.5m XZ (and |dy| <= 3) of a home/dropped enemy flag
//   picks it up (a player carrying a flag cannot pick up the other); an
//   owner-team player within 3m XZ (and |dy| <= 3) of their own DROPPED
//   flag returns it home instantly. Carrier death (either kill path, the
//   respawn reset, or leaving the room) drops the flag at the carrier's
//   last position. CAPTURE: the carrier inside their own base radius (6m
//   XZ) scores 1 ONLY while their own flag is home - if their own flag is
//   carried or dropped there is no capture until it is returned (standard
//   CTF rule) - emits {t:'event',kind:'ctf_capture',team,scores,by},
//   resets the carried enemy flag home. First team to KLUNKER_CTF_WIN
//   (default 3; env seam for tests only) emits {t:'event',kind:'ctf_win',
//   winner,scores,...} exactly once, credits signed-in winners wins+1/
//   xp+100 exactly once inside that guard, then FREEZES captures, pickups
//   and returns (the room stays playable). Broadcast additively: welcome
//   and every snap gain ctf:{mode:'ctf',bases:{red:{x,z,r},blue:{x,z,r}},
//   flags:{red:{state,carrierId,x,z},blue:{state,carrierId,x,z}},
//   scores:{red,blue},winner}; outside ctf ctf is null on both, dom stays
//   pure null and snap hp stays null in ctf rooms. 'ctf' was verified
//   unused on welcome/snap before use (no collision, unlike 'hp').
// INFECTION MODE (additive; join with mode:'infected', alias 'infection'):
//   NOT a red/blue team mode: every player carries an explicit boolean
//   rec.infected (false = survivor); team stays null and pickTeam is never
//   consulted. Seed rule: the FIRST HUMAN to join an infected room becomes
//   the first infected (exactly one, room.infSeeded), IF the round has not
//   started/won; every later joiner (incl. late joiners while live) is a
//   survivor, never instantly infected. Bots fill after humans, so a bot is
//   seeded only if it somehow precedes any human — createRec seeds humans
//   only. An alive infected within 2.0m XZ and |dy| <= 2 of an alive
//   survivor CONVERTS them on touch (instant, server step; side flips,
//   position/class kept, no kill/death and NO xp/kill credit for the
//   converter — conversion replaces the kill credit in both shot paths,
//   whose infected-shooter branches are suppressed wholesale). Infected
//   fire input is ignored server-side (no pellets, no ammo) and same-side
//   (infected-vs-infected, survivor-vs-survivor) fire is OFF in both
//   resolveShot paths; survivor guns damage infected normally. Round timer
//   KLUNKER_INFECTED_ROUND_SEC (default 180, clamped [1,3600] like HP
//   rotate): survivors win when it expires with >=1 survivor alive;
//   infected win immediately when the survivor side reaches 0. Exactly one
//   {t:'event',kind:'infected_win',winner:'survivors'|'infected',scores}
//   then conversions, the timer and scoring FREEZE (room stays playable,
//   respawns keep their side); signed-in players on the winning side are
//   credited wins+1/xp+100 exactly once inside inf.winnerCredited.
//   Broadcast additively: welcome and every snap gain
//   inf:{mode:'infected',infectedIds,infectedCount,survivors,
//   roundEndsInSec,winner,scores:{survivors,infected}} — null outside
//   infected rooms, where dom stays null, snap hp stays null, ctf stays
//   null and welcome hp stays numeric health. 'inf' was verified unused on
//   welcome/snap before use (no collision, unlike 'hp'). Snapshot player
//   and scoreboard rows gain additive inf:true/false (false outside).
//   Infected bots suppress fire and steer to the nearest survivor;
//   survivor bots target infected as enemies (same-side filtered).
// GUN GAME MODE (additive; join with mode:'gun', alias 'gungame'):
//   FFA-style: team stays null in gun rooms, pickTeam is never consulted
//   (gun is not in TEAM_MODES), friendly fire is N/A (FFA damage as today).
//   Ladder of the 7 shipped weapons in order: 0 pistol, 1 burstrifle,
//   2 rifle, 3 smg, 4 shotgun, 5 lmg, 6 sniper (classes duelist/warden/
//   assault/gunner/breacher/support/scout respectively; weapon stats are
//   the sim WEAPONS table). Join (human or bot) starts at stage 0 with
//   that weapon at FULL mag + FULL reserve regardless of chosen cls (cls
//   only sets movement/hp at join; stage weapon governs firing). Respawn
//   keeps the current (post-demote) stage weapon refilled full. A gun
//   kill (both resolveShot paths, shooter != victim) advances the killer
//   exactly one stage IMMEDIATELY in the kill tick (weapon/ammo/reserve
//   swap, hp/position/movement unchanged, normal kill credit unchanged)
//   and emits exactly one gun_advance to the killer. ANY death in a gun
//   room demotes the victim one stage (floor 0), exactly once per death;
//   respawn carries the demoted stage weapon full. First player whose
//   stage reaches KLUNKER_GUN_WIN_STAGE (default 6, clamped [1,6]) ON AN
//   ADVANCE wins: exactly one {t:'event',kind:'gun_win',winner:<player
//   id>,...}, signed-in winner credited wins+1/xp+100 exactly once inside
//   gun.winnerCredited, everyone else 0 win credit; progression then
//   FREEZES (no further advance/demote; room stays playable, respawns
//   keep the frozen stage weapon). Broadcast additively: welcome and
//   every snap gain gun:{mode:'gun',stages:[7 weapon ids in ladder
//   order],ladder:[{id,stage,weapon,kills}] sorted stage desc then kills
//   desc (tiebreak id asc),winStage,winner:<player id|null>} - null
//   outside gun rooms, where dom stays null, snap hp stays null, ctf/inf
//   stay null and welcome hp stays numeric health. 'gun' was verified
//   unused as a word/field on welcome/snap before use (no collision, like
//   'inf' before it; dom/ctf/inf/hp are taken by their own payloads).
//   Snapshot player and scoreboard rows gain additive gunStage int
//   (0..6 in gun rooms, 0 outside - present on all rows in all modes).
//   Bots start stage 0 and advance/demote through the same server funnel
//   (no bots.js change); botInput reads the live sim state each tick, so
//   it fires/reloads the bot's CURRENT stage weapon as-is.
//   CTF bots (server botInput only, gated on ctf): priority on each
//   3-5s/state-change retarget - carrying -> own base; own flag carried
//   by an enemy -> chase the carrier; enemy flag dropped -> the drop
//   point; enemy flag home -> the enemy base; otherwise hold the own base
//   vicinity. They fight only enemies within 45m with LOS.
////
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
const VERSION = process.env.KLUNKER_VERSION || 'klunker-v2-server/1.16.0';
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
const TEAM_MODES = new Set(['teams', 'domination', 'hardpoint', 'ctf']); // modes with red/blue teams + friendly fire OFF
const DOM_WIN = Math.max(1, intEnv('KLUNKER_DOM_WIN', 100)); // domination win score (default 100; env seam for tests)
const HP_WIN = Math.max(1, intEnv('KLUNKER_HP_WIN', 100)); // hardpoint win score (default 100; env seam for tests only)
const HP_ROTATE_SEC = (() => { const n = num(process.env.KLUNKER_HP_ROTATE_SEC, 30); return Number.isFinite(n) && n >= 1 ? Math.min(3600, n) : 30; })(); // hardpoint rotation interval (default 30s; env seam for tests only, sane-clamped)
const HP_ROTATE_TICKS = Math.max(1, Math.round(HP_ROTATE_SEC / TICK_DT)); // rotation interval in ticks
const CTF_WIN = Math.max(1, intEnv('KLUNKER_CTF_WIN', 3)); // capture-the-flag win score (default 3; env seam for tests only)
const INFECTED_ROUND_SEC = (() => { const n = num(process.env.KLUNKER_INFECTED_ROUND_SEC, 180); return Number.isFinite(n) && n >= 1 ? Math.min(3600, n) : 180; })(); // infection round length (default 180s; env seam for tests only, clamped like HP rotate)
const INFECTED_ROUND_TICKS = Math.max(1, Math.round(INFECTED_ROUND_SEC / TICK_DT));
const GUN_WIN_STAGE = (() => { const n = num(process.env.KLUNKER_GUN_WIN_STAGE, 6); return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.floor(n)) : 6; })(); // gun-game win stage (default 6; env seam for tests only, clamped [1,6] like HP rotate)
const INFECTED_CONVERT_DIST = 2.0; // touch-conversion radius (m, XZ; |dy| <= 2 also required)
const CTF_RADIUS = 6; // base capture radius (m, XZ)
const CTF_PICKUP_DIST = 2.5; // enemy flag pickup radius (m, XZ; |dy| <= 3 also required)
const CTF_RETURN_DIST = 3; // own dropped-flag return radius (m, XZ; |dy| <= 3 also required)
const DOM_RADIUS = 6;
const DOM_CAPTURE_TICKS = Math.max(1, Math.round(1.5 / TICK_DT)); // 1.5s at 20Hz = 30 ticks
const MODES = new Set(['ffa', 'teams', 'tdm', 'domination', 'hardpoint', 'hp', 'ctf', 'capture', 'infected', 'infection', 'gun', 'gungame', 'elimination']); // recognised lobby modes ('tdm' aliases to 'teams', 'hp' aliases to 'hardpoint', 'capture' aliases to 'ctf', 'infection' aliases to 'infected', 'gungame' aliases to 'gun')
// Loadout tints (additive, cosmetic only): join may carry {tint} as a palette INDEX.
// Canonical tint palette (index 0 = default look). Keep this array IDENTICAL in ui.js, app.js and server/server.mjs — server/tint-test.mjs proves the three copies match. Clients send only an index here, never raw RGB.
const TINT_PALETTE = [0x5a6b4a, 0xe05545, 0x3f8fe0, 0x51b06a, 0xe0a93f, 0x9a6ae0, 0x3fc9b8, 0xd96aa8];
function sanitizeTint(v) { return (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < TINT_PALETTE.length) ? v : 0; }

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
const careers = {};  // normalized name -> { kills, deaths, matches, wins, xp } (level is derived, never stored)
let durableLoaded = false; // true only after the initial load succeeded
let durable = false;       // true once durable storage is loaded & writable
let saveTimer = null;
const SCRYPT_KEYLEN = 64;
// External durable store (KLUNKER_STORE_URL). Empty/unset = local-file mode.
const externalUrl = (process.env.KLUNKER_STORE_URL || '').trim() || null;
const externalToken = (process.env.KLUNKER_STORE_TOKEN || '').trim() || null;
const EXTERNAL_TIMEOUT_MS = 8000;
const EXTERNAL_BOOT_RETRIES = 3;
let externalLoaded = false; // true only after a successful external GET
let localWritable = false;  // local file usable (loaded or ENOENT) or external ok
let externalDirty = false;
let externalSavePromise = null;
if (externalUrl && !/^https?:\/\//i.test(externalUrl)) {
  console.error('[klunker] KLUNKER_STORE_URL is set but is not an http(s) URL - ignoring it (local-file mode)');
}
const EXTERNAL_URL = externalUrl && /^https?:\/\//i.test(externalUrl) ? externalUrl : null;

function emptyCareer() { return { kills: 0, deaths: 0, matches: 0, wins: 0, xp: 0 }; }
function saneXp(v) { return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0; }
function levelForXp(xp) { return 1 + Math.floor(saneXp(xp) / 100); }
function publicCareer(c) { const out = { ...c, xp: saneXp(c?.xp) }; out.level = levelForXp(out.xp); return out; }
function saneCount(v) { const n = Math.round(num(v, 0)); return Number.isFinite(n) && n > 0 ? n : 0; }
function saneCareer(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return emptyCareer();
  return { kills: saneCount(c.kills), deaths: saneCount(c.deaths), matches: saneCount(c.matches), wins: saneCount(c.wins), xp: saneXp(c.xp) };
}
function ensureCareer(key) { if (!careers[key]) careers[key] = emptyCareer(); else careers[key].xp = saneXp(careers[key].xp); return careers[key]; }
function creditCareer(key, field) {
  if (!key) return;
  const c = ensureCareer(key);
  c[field] = saneCount(c[field]) + 1;
  scheduleSave();
}
function addXp(key, amount) {
  if (!key) return;
  const c = ensureCareer(key);
  c.xp = saneXp(c.xp) + saneXp(amount);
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

function externalHeaders() {
  const h = { accept: 'application/json' };
  if (externalToken) h.authorization = `Bearer ${externalToken}`;
  return h;
}
async function fetchExternalRaw() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), EXTERNAL_TIMEOUT_MS);
  try {
    const res = await fetch(EXTERNAL_URL, { method: 'GET', headers: externalHeaders(), signal: ctrl.signal });
    if (res.status === 404) return null; // empty KV slot = empty store, load succeeded
    if (!res.ok) throw new Error(`store GET returned HTTP ${res.status}`);
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text); // CONTRACT: bare {careers,accounts} or null
  } finally { clearTimeout(t); }
}
async function putExternalRaw(snapshot) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), EXTERNAL_TIMEOUT_MS);
  try {
    const res = await fetch(EXTERNAL_URL, {
      method: 'PUT',
      headers: { ...externalHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify(snapshot),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`store PUT returned HTTP ${res.status}`);
    return true;
  } finally { clearTimeout(t); }
}
// Merge a store document read from the external KV into memory: career
// counters merge by MAX per field (counters only ever grow, so max never
// loses progress from either side), accounts merge per-account (union;
// accounts are immutable after /register, and on a conflicting record the
// external copy wins because it is the source of truth once loaded). There
// is no account-delete operation, so a union can resurrect nothing.
function mergeLoadedStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('store root is not an object');
  const hasStore = 'careers' in raw || 'accounts' in raw;
  const rawCareers = hasStore ? (raw.careers || {}) : raw;
  const rawAccounts = hasStore ? (raw.accounts || {}) : {};
  if (!rawCareers || typeof rawCareers !== 'object' || Array.isArray(rawCareers)) throw new Error('store.careers is not an object');
  if (!rawAccounts || typeof rawAccounts !== 'object' || Array.isArray(rawAccounts)) throw new Error('store.accounts is not an object');
  for (const [k, v] of Object.entries(rawCareers)) {
    const key = normalizeKey(k); if (!key) continue;
    const remote = saneCareer(v); const local = ensureCareer(key);
    local.kills = Math.max(local.kills, remote.kills);
    local.deaths = Math.max(local.deaths, remote.deaths);
    local.matches = Math.max(local.matches, remote.matches);
    local.wins = Math.max(local.wins, remote.wins);
    local.xp = Math.max(saneXp(local.xp), remote.xp);
  }
  for (const [k, v] of Object.entries(rawAccounts)) {
    const key = normalizeKey(k);
    if (key && v && typeof v.salt === 'string' && v.salt && typeof v.hash === 'string' && v.hash) {
      accounts[key] = { salt: v.salt, hash: v.hash, name: sanitizeName(v.name || k), createdAt: saneCount(v.createdAt) };
    }
  }
}
function writeLocalFileNow() {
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
async function loadLocalFileBestEffort() {
  try {
    const text = await fs.promises.readFile(DB_PATH, 'utf8');
    applyLoadedStore(JSON.parse(text));
    console.log(`[klunker] local fallback store loaded from ${DB_PATH} (${Object.keys(accounts).length} account(s), ${Object.keys(careers).length} career(s))`);
    return true;
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      console.log(`[klunker] no local store at ${DB_PATH} - starting empty (first save creates it)`);
      return true;
    }
    console.error(`[klunker] local fallback store ${DB_PATH} unreadable (${e.message}) - local writes blocked until external load succeeds`);
    return false;
  }
}
// One external sync round. The PUT is reached ONLY after a successful GET
// in this same round (merge-max first), so stale local state can never
// overwrite a newer external document, and a failed load blocks the PUT.
async function syncExternalOnce() {
  try {
    const raw = await fetchExternalRaw();
    if (raw !== null) mergeLoadedStore(raw);
    if (!externalLoaded) {
      externalLoaded = true; durableLoaded = true; durable = true; localWritable = true;
      console.log('[klunker] external store load succeeded; external writes unblocked');
    }
  } catch (e) {
    console.error(`[klunker] external load before write failed - PUT blocked, local fallback only: ${e.message}`);
    return false;
  }
  writeLocalFileNow(); // cache the merged snapshot locally
  const snapshot = JSON.parse(JSON.stringify({ careers, accounts }));
  try {
    await putExternalRaw(snapshot);
    return true;
  } catch (e) {
    console.error(`[klunker] external store PUT failed - will retry on next save: ${e.message}`);
    return false;
  }
}
function queueExternalSave() {
  if (!EXTERNAL_URL) return Promise.resolve(false);
  externalDirty = true;
  if (externalSavePromise) return externalSavePromise;
  externalSavePromise = (async () => {
    let ok = false;
    try {
      while (externalDirty) {
        externalDirty = false;
        ok = await syncExternalOnce();
        if (!ok) { externalDirty = true; break; } // stays dirty; next save/shutdown retries
      }
    } catch (e) {
      externalDirty = true;
      console.error('[klunker] external save failed:', e?.message || e);
    } finally { externalSavePromise = null; }
    return ok;
  })();
  return externalSavePromise;
}

async function loadStore() {
  if (!EXTERNAL_URL) {
    // ---- 1.1.0 local-file mode, unchanged ----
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
    localWritable = true;
    return true;
  }
  // ---- External mode: load BEFORE listening, 3 retries. Until a load
  // succeeds durableLoaded/externalLoaded stay false: the local file is
  // fallback only and NO external PUT happens (syncExternalOnce gates it).
  localWritable = await loadLocalFileBestEffort();
  for (let attempt = 1; attempt <= EXTERNAL_BOOT_RETRIES; attempt++) {
    try {
      const raw = await fetchExternalRaw();
      if (raw !== null) mergeLoadedStore(raw); // max-merge over any local fallback state
      externalLoaded = true; durableLoaded = true; durable = true; localWritable = true;
      writeLocalFileNow(); // cache the merged snapshot locally
      console.log(`[klunker] external store loaded from KLUNKER_STORE_URL (attempt ${attempt}/${EXTERNAL_BOOT_RETRIES}; ${Object.keys(accounts).length} account(s), ${Object.keys(careers).length} career(s))`);
      return true;
    } catch (e) {
      console.error(`[klunker] external store load attempt ${attempt}/${EXTERNAL_BOOT_RETRIES} failed: ${e.message}`);
      if (attempt < EXTERNAL_BOOT_RETRIES) await new Promise((r) => setTimeout(r, 800));
    }
  }
  durableLoaded = false; durable = false; externalLoaded = false;
  console.error('[klunker] external store FAILED to load after 3 attempts - durableLoaded=false, external writes blocked, local file fallback only (stale local state will never be PUT over the external store)');
  return false;
}
let storeLoadPromise = null;
function ensureStoreLoaded() { if (!storeLoadPromise) storeLoadPromise = loadStore(); return storeLoadPromise; }
function writeStoreNow() {
  if (!EXTERNAL_URL) {
    if (!durableLoaded) return false; // never overwrite durable state before a successful load
    return writeLocalFileNow();
  }
  // External mode: local file is the fallback/cache. A local write is
  // allowed when the local load was usable or the external load succeeded;
  // the external PUT itself is gated inside queueExternalSave().
  if (!localWritable && !externalLoaded) return false;
  const ok = writeLocalFileNow();
  if (ok) queueExternalSave();
  return ok;
}
async function flushStore() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const ok = writeStoreNow();
  if (EXTERNAL_URL) { try { await queueExternalSave(); } catch { /* already logged */ } }
  return ok;
}
function scheduleSave() {
  if (saveTimer) return;
  if (!EXTERNAL_URL && !durableLoaded) return; // external mode: local fallback saves even while externalLoaded=false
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
const CLS_ALIAS = { rifleman: 'assault', assault: 'assault', scout: 'scout', sniper: 'scout', marksman: 'scout', smg: 'smg', gunner: 'smg', runner: 'smg', heavy: 'breacher', breacher: 'breacher', support: 'support', medic: 'support', duelist: 'duelist', pistol: 'duelist', sidearm: 'duelist', warden: 'warden', burst: 'warden', lancer: 'lancer', railgunner: 'lancer', rail: 'lancer', railgun: 'lancer' };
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

// ------------------------------------------------------------------- teams --
// Teams are server-assigned at createRec time and immutable afterwards.
// pickTeam counts EVERYONE already in the room (humans + bots): the smaller
// team wins; on a headcount tie the team with fewer total kills wins; on a
// further tie a seeded per-room LCG breaks it (deterministic per room key,
// no Math.random, so assignments are reproducible in tests).
function hash31(str) { let h = 2166136261 >>> 0; const s = String(str || ''); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function teamModeOf(room) { return room && TEAM_MODES.has(room.mode) ? room.mode : null; }
function normalizeModeId(v) {
  const s = sanitizeWord(v, 'ffa');
  if (s === 'tdm' || s === 'team') return 'teams'; // lobby alias -> canonical mode
  if (s === 'hp') return 'hardpoint'; // lobby alias -> canonical mode
  if (s === 'capture') return 'ctf'; // lobby alias -> canonical mode
  if (s === 'infection') return 'infected'; // lobby alias -> canonical mode
  if (s === 'gungame') return 'gun'; // lobby alias -> canonical mode
  return s; // unknown modes keep their historical pass-through room keying
}
function teamCounts(room) {
  const c = { red: 0, blue: 0 };
  for (const pl of room.players.values()) { if (pl.team === 'red') c.red += 1; else if (pl.team === 'blue') c.blue += 1; }
  return c;
}
function teamKills(room, team) { let n = 0; for (const pl of room.players.values()) if (pl.team === team) n += pl.kills || 0; return n; }
function pickTeam(room, explicit) {
  if (!teamModeOf(room)) return null;
  const want = typeof explicit === 'string' && (explicit.toLowerCase() === 'red' || explicit.toLowerCase() === 'blue') ? explicit.toLowerCase() : null;
  const c = teamCounts(room);
  if (want) {
    const other = want === 'red' ? 'blue' : 'red';
    if (c[want] <= c[other]) return want; // honoured only if |red-blue| stays <= 1
  }
  if (c.red !== c.blue) return c.red < c.blue ? 'red' : 'blue';
  const kr = teamKills(room, 'red'), kb = teamKills(room, 'blue');
  if (kr !== kb) return kr < kb ? 'red' : 'blue';
  room.teamSeed = (Math.imul(room.teamSeed || 1, 1664525) + 1013904223) >>> 0;
  return (room.teamSeed & 1) ? 'red' : 'blue';
}
function isFriendlyFire(room, shooter, victim) {
  return !!(teamModeOf(room) && shooter && victim && shooter.team && victim.team && shooter.team === victim.team);
}
function roomTeamScore(room) {
  const out = { mode: teamModeOf(room), red: { kills: 0, deaths: 0, players: 0 }, blue: { kills: 0, deaths: 0, players: 0 } };
  for (const pl of room.players.values()) {
    if (pl.team !== 'red' && pl.team !== 'blue') continue;
    out[pl.team].kills += pl.kills || 0;
    out[pl.team].deaths += pl.deaths || 0;
    out[pl.team].players += 1;
  }
  return out;
}
function isDomination(room) { return !!(room && room.mode === 'domination'); }
function domZonesForMap(mapDef) {
  const src = (Array.isArray(mapDef.waypoints) && mapDef.waypoints.length) ? mapDef.waypoints
    : (Array.isArray(mapDef.spawns) && mapDef.spawns.length) ? mapDef.spawns : [{ x: 0, y: 0, z: 0 }];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const w of src) { const x = num(w.x, 0), z = num(w.z, 0); if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  if (!Number.isFinite(minX)) { minX = maxX = minZ = maxZ = 0; }
  const midZ = (minZ + maxZ) / 2;
  const targets = [0.2, 0.5, 0.8].map((f) => ({ x: minX + (maxX - minX) * f, z: midZ }));
  const used = new Set();
  return ['A', 'B', 'C'].map((id, i) => {
    let best = null, bestD = Infinity, bestIdx = -1;
    src.forEach((w, idx) => {
      if (used.has(idx)) return;
      const d = (num(w.x, 0) - targets[i].x) ** 2 + (num(w.z, 0) - targets[i].z) ** 2;
      if (d < bestD) { bestD = d; best = w; bestIdx = idx; }
    });
    if (bestIdx >= 0) used.add(bestIdx);
    const w = best || targets[i];
    return { id, x: num(w.x, targets[i].x), y: num(w.y, 0), z: num(w.z, targets[i].z), r: DOM_RADIUS, owner: null, progress: 0, captureTeam: null };
  });
}
function initDom(room) {
  if (!isDomination(room)) { room.dom = null; return; }
  room.dom = { zones: domZonesForMap(room.mapDef), scores: { red: 0, blue: 0 }, winner: null, winnerCredited: false };
}
function domPayload(room) {
  if (!isDomination(room) || !room.dom) return null;
  return {
    mode: 'domination',
    zones: room.dom.zones.map((z) => ({ id: z.id, x: q2(z.x), z: q2(z.z), r: q2(z.r), owner: z.owner, progress: q3(clamp(z.progress, 0, 1)), captureTeam: z.captureTeam })),
    scores: { red: q2(room.dom.scores.red), blue: q2(room.dom.scores.blue) },
    winner: room.dom.winner,
  };
}
function stepDomination(room) {
  if (!isDomination(room) || !room.dom) return;
  const dom = room.dom;
  if (dom.winner) return; // frozen after win: scoring + capture stop, room stays playable
  const decay = 1 / DOM_CAPTURE_TICKS;
  for (const zone of dom.zones) {
    let nRed = 0, nBlue = 0, nearRed = Infinity, nearBlue = Infinity;
    for (const pl of room.players.values()) {
      if (!pl.alive || num(pl.state.hp, 0) <= 0 || (pl.team !== 'red' && pl.team !== 'blue')) continue;
      const d = Math.hypot(num(pl.state.x, 0) - zone.x, num(pl.state.z, 0) - zone.z);
      if (d > zone.r) continue;
      if (pl.team === 'red') { nRed += 1; if (d < nearRed) nearRed = d; } else { nBlue += 1; if (d < nearBlue) nearBlue = d; }
    }
    const contested = nRed > 0 && nBlue > 0 && (nearRed <= 2 || nearBlue <= 2);
    if (contested) {
      zone.progress = Math.max(0, zone.progress - decay);
      if (zone.progress <= 0) zone.captureTeam = null;
      continue;
    }
    let team = null;
    if (nRed > 0 && nBlue === 0) team = 'red';
    else if (nBlue > 0 && nRed === 0) team = 'blue';
    else if (nRed > 0 && nBlue > 0) team = nearRed <= nearBlue ? 'red' : 'blue'; // nearer team progresses
    if (!team) {
      zone.progress = Math.max(0, zone.progress - decay);
      if (zone.progress <= 0) zone.captureTeam = null;
      continue;
    }
    if (zone.owner === team) { zone.progress = 0; zone.captureTeam = null; continue; }
    if (zone.captureTeam !== team) { zone.captureTeam = team; zone.progress = 0; }
    zone.progress += decay;
    if (zone.progress >= 1) { zone.owner = team; zone.progress = 0; zone.captureTeam = null; }
  }
  for (const zone of dom.zones) if (zone.owner === 'red' || zone.owner === 'blue') dom.scores[zone.owner] += TICK_DT; // 1 pt/sec/zone
  if (dom.scores.red >= DOM_WIN || dom.scores.blue >= DOM_WIN) {
    dom.winner = dom.scores.red === dom.scores.blue ? (dom.scores.red >= dom.scores.blue ? 'red' : 'blue') : (dom.scores.red > dom.scores.blue ? 'red' : 'blue');
    if (!dom.winnerCredited) { // exactly once: the winner freeze above already fires once; this flag makes it explicit
      dom.winnerCredited = true;
      for (const pl of room.players.values()) if (pl.authKey && pl.team === dom.winner) { creditCareer(pl.authKey, 'wins'); addXp(pl.authKey, 100); }
    }
    broadcastEvent(room, { kind: 'domination_win', winner: dom.winner, scores: { red: q2(dom.scores.red), blue: q2(dom.scores.blue) } });
  }
}
function isHardpoint(room) { return !!(room && room.mode === 'hardpoint'); }
function initHp(room) {
  if (!isHardpoint(room)) { room.hp = null; return; }
  room.hp = {
    zones: domZonesForMap(room.mapDef), // same placement as Domination zones A/B/C (distinct snapped waypoints, r=6, waypoint y kept)
    scores: { red: 0, blue: 0 }, winner: null, winnerCredited: false,
    activeIdx: 0, rotateAtTick: HP_ROTATE_TICKS, lastRotatedTick: 0,
  };
  room.hp.zones.forEach((z, i) => { z.active = i === 0; });
}
function hpPayload(room) {
  if (!isHardpoint(room) || !room.hp) return null;
  const hp = room.hp;
  const activeId = hp.zones[hp.activeIdx] ? hp.zones[hp.activeIdx].id : null;
  return {
    mode: 'hardpoint',
    zones: hp.zones.map((z, i) => ({ id: z.id, x: q2(z.x), z: q2(z.z), r: q2(z.r), owner: z.owner, progress: q3(clamp(z.progress, 0, 1)), captureTeam: z.captureTeam, active: i === hp.activeIdx })),
    activeId,
    scores: { red: q2(hp.scores.red), blue: q2(hp.scores.blue) },
    winner: hp.winner,
    rotateInSec: hp.winner ? 0 : q2(Math.max(0, (hp.rotateAtTick - room.tick) * TICK_DT)),
  };
}
function stepHardpoint(room) {
  if (!isHardpoint(room) || !room.hp) return;
  const hp = room.hp;
  if (hp.winner) return; // frozen after win: scoring + capture + rotation stop, room stays playable
  if (room.tick >= hp.rotateAtTick) {
    // Rotate A->B->C->A... The previous zone keeps its last owner/progress
    // recorded (payload still lists it, active:false) but from here on it
    // neither scores nor captures. The new active zone starts fresh.
    hp.activeIdx = (hp.activeIdx + 1) % hp.zones.length;
    const nz = hp.zones[hp.activeIdx];
    nz.owner = null; nz.progress = 0; nz.captureTeam = null;
    hp.rotateAtTick = room.tick + HP_ROTATE_TICKS;
    hp.lastRotatedTick = room.tick;
  }
  hp.zones.forEach((z, i) => { z.active = i === hp.activeIdx; });
  const zone = hp.zones[hp.activeIdx];
  if (!zone) return;
  // Capture: Domination rules, ACTIVE zone only.
  const decay = 1 / DOM_CAPTURE_TICKS;
  let nRed = 0, nBlue = 0, nearRed = Infinity, nearBlue = Infinity;
  for (const pl of room.players.values()) {
    if (!pl.alive || num(pl.state.hp, 0) <= 0 || (pl.team !== 'red' && pl.team !== 'blue')) continue;
    const d = Math.hypot(num(pl.state.x, 0) - zone.x, num(pl.state.z, 0) - zone.z);
    if (d > zone.r) continue;
    if (pl.team === 'red') { nRed += 1; if (d < nearRed) nearRed = d; } else { nBlue += 1; if (d < nearBlue) nearBlue = d; }
  }
  const contested = nRed > 0 && nBlue > 0 && (nearRed <= 2 || nearBlue <= 2);
  if (contested) {
    zone.progress = Math.max(0, zone.progress - decay);
    if (zone.progress <= 0) zone.captureTeam = null;
  } else {
    let team = null;
    if (nRed > 0 && nBlue === 0) team = 'red';
    else if (nBlue > 0 && nRed === 0) team = 'blue';
    else if (nRed > 0 && nBlue > 0) team = nearRed <= nearBlue ? 'red' : 'blue'; // nearer team progresses
    if (!team) {
      zone.progress = Math.max(0, zone.progress - decay);
      if (zone.progress <= 0) zone.captureTeam = null;
    } else if (zone.owner === team) {
      zone.progress = 0; zone.captureTeam = null;
    } else {
      if (zone.captureTeam !== team) { zone.captureTeam = team; zone.progress = 0; }
      zone.progress += decay;
      if (zone.progress >= 1) { zone.owner = team; zone.progress = 0; zone.captureTeam = null; }
    }
  }
  // Scoring: 1 pt/sec to the owner of the ACTIVE zone only.
  if (zone.owner === 'red' || zone.owner === 'blue') hp.scores[zone.owner] += TICK_DT;
  if (hp.scores.red >= HP_WIN || hp.scores.blue >= HP_WIN) {
    hp.winner = hp.scores.red === hp.scores.blue ? 'red' : (hp.scores.red > hp.scores.blue ? 'red' : 'blue');
    if (!hp.winnerCredited) { // exactly once, mirroring Domination's winnerCredited pattern
      hp.winnerCredited = true;
      for (const pl of room.players.values()) if (pl.authKey && pl.team === hp.winner) { creditCareer(pl.authKey, 'wins'); addXp(pl.authKey, 100); }
    }
    broadcastEvent(room, { kind: 'hardpoint_win', winner: hp.winner, scores: { red: q2(hp.scores.red), blue: q2(hp.scores.blue) }, activeId: hp.zones[hp.activeIdx] ? hp.zones[hp.activeIdx].id : null });
  }
}
function isCtf(room) { return !!(room && room.mode === 'ctf'); }
function ctfBasesForMap(mapDef) {
  const spawns = (Array.isArray(mapDef.spawns) && mapDef.spawns.length) ? mapDef.spawns
    : (Array.isArray(mapDef.waypoints) && mapDef.waypoints.length) ? mapDef.waypoints : [{ x: 0, y: 0, z: 0 }];
  const wps = (Array.isArray(mapDef.waypoints) && mapDef.waypoints.length) ? mapDef.waypoints : spawns;
  let westIdx = 0, eastIdx = 0;
  spawns.forEach((s, i) => { if (num(s.x, 0) < num(spawns[westIdx].x, 0)) westIdx = i; });
  spawns.forEach((s, i) => { if (num(s.x, 0) > num(spawns[eastIdx].x, 0)) eastIdx = i; });
  const ranked = (s) => wps.map((w, i) => ({ i, d: (num(w.x, 0) - num(s.x, 0)) ** 2 + (num(w.z, 0) - num(s.z, 0)) ** 2 }))
    .sort((a, b) => (a.d - b.d) || (a.i - b.i)).map((e) => e.i);
  const redIdx = ranked(spawns[westIdx])[0];
  const blueIdx = ranked(spawns[eastIdx]).find((i) => i !== redIdx) ?? ranked(spawns[eastIdx])[0];
  const at = (idx, fb) => { const w = wps[idx] || fb; return { x: num(w.x, fb.x), y: num(w.y, 0), z: num(w.z, fb.z), r: CTF_RADIUS }; };
  return { red: at(redIdx, spawns[westIdx]), blue: at(blueIdx, spawns[eastIdx]) };
}
function initCtf(room) {
  if (!isCtf(room)) { room.ctf = null; return; }
  const bases = ctfBasesForMap(room.mapDef);
  const homeFlag = (team) => ({ team, state: 'home', carrierId: null, x: bases[team].x, y: bases[team].y, z: bases[team].z });
  room.ctf = { bases, flags: { red: homeFlag('red'), blue: homeFlag('blue') }, scores: { red: 0, blue: 0 }, winner: null, winnerCredited: false };
}
function ctfFlagPayload(f) { return { state: f.state, carrierId: f.carrierId, x: q2(f.x), z: q2(f.z) }; }
function ctfPayload(room) {
  if (!isCtf(room) || !room.ctf) return null;
  const c = room.ctf;
  return {
    mode: 'ctf',
    bases: { red: { x: q2(c.bases.red.x), z: q2(c.bases.red.z), r: q2(c.bases.red.r) }, blue: { x: q2(c.bases.blue.x), z: q2(c.bases.blue.z), r: q2(c.bases.blue.r) } },
    flags: { red: ctfFlagPayload(c.flags.red), blue: ctfFlagPayload(c.flags.blue) },
    scores: { red: c.scores.red, blue: c.scores.blue },
    winner: c.winner,
  };
}
function dropCtfFlag(room, player) {
  if (!isCtf(room) || !room.ctf || !player) return;
  for (const team of ['red', 'blue']) {
    const f = room.ctf.flags[team];
    if (f.state === 'carried' && f.carrierId === player.id) {
      f.state = 'dropped'; f.carrierId = null;
      f.x = num(player.state.x, 0); f.y = num(player.state.y, 0); f.z = num(player.state.z, 0);
    }
  }
}
function resetCtfFlagHome(room, team) {
  const f = room.ctf.flags[team]; const b = room.ctf.bases[team];
  f.state = 'home'; f.carrierId = null; f.x = b.x; f.y = b.y; f.z = b.z;
}
function stepCtf(room) {
  if (!isCtf(room) || !room.ctf) return;
  const ctf = room.ctf;
  if (ctf.winner) return; // frozen after win: captures + pickups + returns stop, room stays playable
  // Safety net: a carrier who died without a kill-path drop still drops at
  // their last position. Both kill paths drop immediately (see resolveShot).
  for (const pl of room.players.values()) {
    if (!pl.alive || num(pl.state.hp, 0) <= 0) dropCtfFlag(room, pl);
  }
  for (const pl of room.players.values()) {
    if (!pl.alive || num(pl.state.hp, 0) <= 0 || (pl.team !== 'red' && pl.team !== 'blue')) continue;
    const enemyTeam = pl.team === 'red' ? 'blue' : 'red';
    const px = num(pl.state.x, 0), py = num(pl.state.y, 0), pz = num(pl.state.z, 0);
    // Return: owner-team player touching their own DROPPED flag sends it home.
    const ownFlag = ctf.flags[pl.team];
    if (ownFlag.state === 'dropped'
      && Math.hypot(px - ownFlag.x, pz - ownFlag.z) <= CTF_RETURN_DIST
      && Math.abs(py - num(ownFlag.y, 0)) <= 3) {
      resetCtfFlagHome(room, pl.team);
    }
    // Pickup: enemy player touching a home/dropped enemy flag; one flag per player.
    const carryingAny = ctf.flags.red.carrierId === pl.id || ctf.flags.blue.carrierId === pl.id;
    const enemyFlag = ctf.flags[enemyTeam];
    if (!carryingAny && enemyFlag.state !== 'carried') {
      if (Math.hypot(px - enemyFlag.x, pz - enemyFlag.z) <= CTF_PICKUP_DIST && Math.abs(py - num(enemyFlag.y, 0)) <= 3) {
        enemyFlag.state = 'carried'; enemyFlag.carrierId = pl.id; // x/y/z keep the pickup point; clients derive the live carrier position from players
      }
    }
    // Capture: carrier in own base radius while OWN flag is home (standard CTF rule).
    const ef = ctf.flags[enemyTeam];
    if (ef.state === 'carried' && ef.carrierId === pl.id && ctf.flags[pl.team].state === 'home') {
      const base = ctf.bases[pl.team];
      if (Math.hypot(px - base.x, pz - base.z) <= base.r) {
        ctf.scores[pl.team] += 1;
        broadcastEvent(room, { kind: 'ctf_capture', team: pl.team, scores: { red: ctf.scores.red, blue: ctf.scores.blue }, by: pl.id });
        resetCtfFlagHome(room, enemyTeam);
        if (ctf.scores[pl.team] >= CTF_WIN) {
          ctf.winner = pl.team;
          if (!ctf.winnerCredited) { // exactly once, mirroring Domination/Hardpoint winnerCredited
            ctf.winnerCredited = true;
            for (const p2 of room.players.values()) if (p2.authKey && p2.team === ctf.winner) { creditCareer(p2.authKey, 'wins'); addXp(p2.authKey, 100); }
          }
          broadcastEvent(room, { kind: 'ctf_win', winner: ctf.winner, scores: { red: ctf.scores.red, blue: ctf.scores.blue }, by: pl.id });
          return; // frozen from here: no further pickups/captures this or any later tick
        }
      }
    }
  }
}
function isInfected(room) { return !!(room && room.mode === 'infected'); }
function infSameSide(room, a, b) {
  return !!(isInfected(room) && a && b && !!a.infected === !!b.infected);
}
function initInf(room) {
  if (!isInfected(room)) { room.inf = null; return; }
  room.inf = { winner: null, winnerCredited: false, endsAtTick: INFECTED_ROUND_TICKS, frozenScores: null };
  room.infSeeded = false; // flips true when the first human joiner is seeded below
  room.infHadSurvivor = false; // flips true when the first survivor joins (guards the 0-survivor win before anyone else has joined)
}
function infCounts(room) {
  let infected = 0;
  for (const pl of room.players.values()) if (pl.infected) infected += 1;
  return { infected, survivors: room.players.size - infected };
}
function infPayload(room) {
  if (!isInfected(room) || !room.inf) return null;
  const inf = room.inf;
  const c = infCounts(room);
  return {
    mode: 'infected',
    infectedIds: [...room.players.values()].filter((pl) => pl.infected).map((pl) => pl.id).sort((a, b) => a - b),
    infectedCount: c.infected,
    survivors: c.survivors,
    roundEndsInSec: inf.winner ? 0 : q2(Math.max(0, (inf.endsAtTick - room.tick) * TICK_DT)),
    winner: inf.winner,
    scores: inf.frozenScores ? { ...inf.frozenScores } : { survivors: c.survivors, infected: c.infected },
  };
}
function infWin(room, winner) {
  const inf = room.inf;
  if (!inf || inf.winner) return;
  inf.winner = winner;
  const c = infCounts(room);
  inf.frozenScores = { survivors: c.survivors, infected: c.infected };
  if (!inf.winnerCredited) { // exactly once, mirroring Domination/Hardpoint/CTF winnerCredited
    inf.winnerCredited = true;
    for (const pl of room.players.values()) if (pl.authKey && !!pl.infected === (winner === 'infected')) { creditCareer(pl.authKey, 'wins'); addXp(pl.authKey, 100); }
  }
  broadcastEvent(room, { kind: 'infected_win', winner, scores: { ...inf.frozenScores } });
}
function stepInfected(room) {
  if (!isInfected(room) || !room.inf) return;
  const inf = room.inf;
  if (inf.winner) return; // frozen after win: conversions + timer + scoring stop, room stays playable
  // Touch conversion (instant, once per flip). A flipped victim is infected
  // immediately, so no second converter can re-convert them this tick.
  for (const src of [...room.players.values()]) {
    if (!src.infected || !src.alive || num(src.state.hp, 0) <= 0) continue;
    for (const victim of [...room.players.values()]) {
      if (victim.infected || !victim.alive || num(victim.state.hp, 0) <= 0) continue;
      const dx = num(victim.state.x, 0) - num(src.state.x, 0);
      const dz = num(victim.state.z, 0) - num(src.state.z, 0);
      const dy = Math.abs(num(victim.state.y, 0) - num(src.state.y, 0));
      if (Math.hypot(dx, dz) <= INFECTED_CONVERT_DIST && dy <= 2) {
        victim.infected = true; // keeps position/class; no kill/death, no credit for the converter
        const c = infCounts(room);
        broadcastEvent(room, { kind: 'infected_convert', victim: victim.id, by: src.id, survivors: c.survivors, infectedCount: c.infected });
      }
    }
  }
  const c = infCounts(room);
  if (room.infSeeded && room.infHadSurvivor && c.infected >= 1 && c.survivors === 0) { infWin(room, 'infected'); return; } // HadSurvivor guard: the lone seeded infected alone at room birth is not a win
  if (room.tick >= inf.endsAtTick) {
    let aliveSurvivors = 0;
    for (const pl of room.players.values()) if (!pl.infected && pl.alive && num(pl.state.hp, 0) > 0) aliveSurvivors += 1;
    infWin(room, aliveSurvivors >= 1 ? 'survivors' : 'infected'); // expiry with no live survivor (all awaiting respawn) falls to infected
  }
}
// ----------------------------------------------------------------- gun game --
const GUN_STAGES = ['pistol', 'burstrifle', 'rifle', 'smg', 'shotgun', 'lmg', 'sniper']; // stage 0..6 ladder (sim WEAPONS ids)
function isGun(room) { return !!(room && room.mode === 'gun'); }
function initGun(room) {
  if (!isGun(room)) { room.gun = null; return; }
  room.gun = { winner: null, winnerCredited: false };
}
function gunStageOf(rec) {
  const n = Math.round(num(rec && rec.gunStage, 0));
  return Number.isFinite(n) ? clamp(n, 0, GUN_STAGES.length - 1) : 0;
}
// Server-only stage weapon swap onto the LIVE sim player record. Nothing
// in sim.js caches the weapon: tryShoot/startReload/finishReloadIfDue all
// re-read p.weapon on every call, and weaponOf() prefers the p.weapon
// OBJECT over p.weaponId - so swapping the sim WEAPONS object (never a
// normalised server-WEAPONS entry) plus ammo/reserve and clearing every
// latch/reload/shot-clock gate (mirroring sim respawnPlayer's reset)
// cleanly drives the new weapon in both shot paths. hp/pos/vel/classDef
// are deliberately untouched (chosen cls keeps movement/hp).
function applyGunWeapon(rec, stage) {
  if (!rec || !rec.state) return;
  const st = rec.state;
  const idx = Number.isFinite(stage) ? clamp(Math.round(stage), 0, GUN_STAGES.length - 1) : 0;
  const wid = GUN_STAGES[idx];
  const w = (SIM_WEAPONS && SIM_WEAPONS[wid]) || null;
  rec.gunStage = idx;
  if (!w) return; // shipped sim always provides the ladder; leave state untouched otherwise
  st.weapon = w;
  st.weaponId = w.id;
  st.ammoInMag = w.magSize;
  st.reserveAmmo = w.reserveAmmo;
  st.reloading = false; st.reloadEndsAt = 0;
  st.lastShotAt = -Infinity; st.bloomDeg = 0; st.recoilPitchDeg = 0;
  st._semiLatch = false; st._burstLatch = false; st._burstLeft = 0; st._burstNextAt = -Infinity;
  st.triggerHeld = false;
  rec.ammo = magOf(weaponOf(st));
  rec.reloadingUntilTick = 0; rec.nextFireAtTick = 0; rec.lastFireTick = -999;
}
function applyGunJoin(rec) {
  if (!rec || !rec.room || !isGun(rec.room)) return;
  applyGunWeapon(rec, 0); // stage 0 pistol at full mag + full reserve, regardless of chosen cls
}
function gunLadder(room) {
  return [...room.players.values()]
    .map((pl) => ({ id: pl.id, stage: gunStageOf(pl), weapon: GUN_STAGES[gunStageOf(pl)] || 'pistol', kills: pl.kills || 0 }))
    .sort((a, b) => (b.stage - a.stage) || (b.kills - a.kills) || (a.id - b.id));
}
function gunPayload(room) {
  if (!isGun(room) || !room.gun) return null;
  return {
    mode: 'gun',
    stages: [...GUN_STAGES],
    ladder: gunLadder(room),
    winStage: GUN_WIN_STAGE,
    winner: room.gun.winner,
  };
}
// The single gun progression funnel: called exactly once per death from
// inside each resolveShot kill guard (shooter != victim already known:
// both paths skip self-hits). Advances the killer one stage immediately
// (same tick as kill credit, which the caller has already applied),
// demotes the victim one stage (floor 0; the respawn re-apply carries it),
// then settles the win + exactly-once credit. A no-op outside gun rooms
// and after the win freeze (no further advance or demote).
function onGunKill(room, shooter, victim) {
  if (!isGun(room) || !room.gun || room.gun.winner) return;
  if (!shooter || !victim || shooter.id === victim.id) return;
  victim.gunStage = Math.max(0, gunStageOf(victim) - 1);
  applyGunWeapon(victim, victim.gunStage); // dead state is recreated at respawn; this keeps the death-wait snapshot consistent
  const oldStage = gunStageOf(shooter);
  const newStage = Math.min(GUN_STAGES.length - 1, oldStage + 1);
  if (newStage > oldStage) {
    applyGunWeapon(shooter, newStage);
    send(shooter, { t: 'event', kind: 'gun_advance', id: shooter.id, stage: newStage, weapon: GUN_STAGES[newStage] });
    if (newStage >= GUN_WIN_STAGE) {
      room.gun.winner = shooter.id;
      if (!room.gun.winnerCredited) { // exactly once, mirroring Domination/Hardpoint/CTF/Infection winnerCredited guards
        room.gun.winnerCredited = true;
        if (shooter.authKey) { creditCareer(shooter.authKey, 'wins'); addXp(shooter.authKey, 100); }
      }
      broadcastEvent(room, { kind: 'gun_win', winner: shooter.id, winStage: GUN_WIN_STAGE, stage: newStage, weapon: GUN_STAGES[newStage], ladder: gunLadder(room) });
    }
  }
}
// Safety-net demote for a death that reached hp<=0 without either kill
// path (both paths already demote via onGunKill and flip alive first, so
// this never double-demotes: it only runs while rec.alive is still true).
function onGunDeath(room, victim) {
  if (!isGun(room) || !room.gun || room.gun.winner || !victim) return;
  victim.gunStage = Math.max(0, gunStageOf(victim) - 1);
  applyGunWeapon(victim, victim.gunStage);
}
function scoreboardRow(pl) {
  return { id: pl.id, name: pl.name, cls: pl.cls, bot: pl.isBot, team: pl.team ?? null, inf: !!(pl.room && isInfected(pl.room) && pl.infected), gunStage: (pl.room && isGun(pl.room)) ? gunStageOf(pl) : 0, tint: sanitizeTint(pl.tint), kills: pl.kills, deaths: pl.deaths, hp: Math.max(0, Math.round(pl.state.hp)), alive: pl.alive };
}

// ------------------------------------------------------------------ rooms --
let nextId = 1;
const rooms = new Map(); // key `${map}:${mode}` -> room
const BOT_NAMES = ['Viper', 'Ghost', 'Nova', 'Pixel', 'Rogue', 'Echo', 'Jolt', 'Sable', 'Orion', 'Fable', 'Kite', 'Rune', 'Vanta', 'Onyx', 'Mira', 'Koda', 'Zev', 'Iris', 'Bodhi', 'Lux', 'Tarn', 'Wex', 'Nyx', 'Pax'];
const BOT_CLASSES = ['assault', 'smg', 'scout', 'breacher', 'support', 'duelist', 'warden', 'lancer'];
// MODES / TEAM_MODES are defined with the other consts at the top of the file.

function roomKey(map, mode) { return `${sanitizeWord(map, 'depot')}:${sanitizeWord(mode, 'ffa')}`; }

function getOrCreateRoom(mapId, modeId) {
  const key = roomKey(mapId, modeId);
  let room = rooms.get(key);
  if (!room) {
    const mapDef = getMapDef(mapId);
    room = {
      key, map: mapDef.id, mode: sanitizeWord(modeId, 'ffa'),
      mapDef, tick: 0, players: new Map(), // id -> player record
      teamSeed: hash31(key), // seeded tie-break state for team assignment
      startedAt: Date.now(),
    };
    initDom(room);
    initHp(room);
    initCtf(room);
    initInf(room);
    initGun(room);
    rooms.set(key, room);
  }
  return room;
}

function pickSpawn(room, avoidState = null, team = null) {
  const spawns = Array.isArray(room.mapDef.spawns) && room.mapDef.spawns.length
    ? room.mapDef.spawns : [{ x: 0, y: 0, z: 0, yaw: 0 }];
  let best = spawns[0], bestScore = -Infinity;
  for (const s of spawns) {
    let minEnemy = Infinity, minMate = Infinity;
    for (const pl of room.players.values()) {
      if (!pl.state.alive || pl === avoidState) continue;
      const st = pl.state;
      const d = (num(st.x, 0) - num(s.x, 0)) ** 2 + (num(st.z, 0) - num(s.z, 0)) ** 2;
      if (team && pl.team === team) { if (d < minMate) minMate = d; }
      else if (d < minEnemy) minEnemy = d; // FFA (team=null) lands here: historical far-from-everyone pick
    }
    // Team modes: far from enemies first, then near teammates (0.25 weight).
    // FFA keeps the exact historical score. A 0.01 seeded jitter breaks
    // exact ties without ever overriding a real distance difference.
    room.teamSeed = (Math.imul(room.teamSeed || 1, 1664525) + 1013904223) >>> 0;
    const jitter = ((room.teamSeed % 1000) / 1000) * 0.01;
    const score = (team ? Math.min(minEnemy, 900) + 0.25 * Math.min(minMate, 900) : Math.min(minEnemy, 900)) + jitter;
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

function createRec(room, { name, cls, ws, isBot, authKey = null, team = undefined, tint = undefined }) {
  const id = nextId++;
  const assignedTeam = teamModeOf(room) ? pickTeam(room, team) : null;
  const spawn = pickSpawn(room, null, assignedTeam);
  const rec = {
    id, name: sanitizeName(name), cls: sanitizeWord(cls, 'assault'),
    isBot: !!isBot, ws: ws || null, room,
    authKey: authKey || null, // normalized account key when signed in, else null (guest/bot)
    team: assignedTeam, // 'red'|'blue' in team modes, null in FFA (see pickTeam)
    infected: false, // infection mode side (false = survivor); seeded for the first human joiner below
    gunStage: 0, // gun-game ladder stage (stage weapon applied at join below; 0 outside gun rooms)
    tint: sanitizeTint(tint), // palette index 0..7; bots overwritten round-robin in ensureBots; never persisted per-account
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
  applyGunJoin(rec); // gun rooms: stage-0 pistol full, regardless of chosen cls (covers bots via the same funnel)
  rec.history.length = 0;
  room.players.set(id, rec);
  // Infection seed: exactly one infected, deterministically the first HUMAN
  // to join an infected room before the round is won. Later joiners (and
  // bots, which fill after humans) are survivors. No Math.random involved.
  if (isInfected(room) && !isBot && !room.infSeeded && !(room.inf && room.inf.winner)) {
    rec.infected = true;
    room.infSeeded = true;
  }
  if (isInfected(room) && !rec.infected) room.infHadSurvivor = true;
  return rec;
}

function removeRec(rec, reason = 'leave') {
  const room = rec.room;
  if (!room) return;
  dropCtfFlag(room, rec); // ctf: a carrier leaving drops the flag at their last position
  room.players.delete(rec.id);
  rec.ws = null;
  if (!room.players.size) rooms.delete(room.key);
  else broadcastEvent(room, { kind: 'leave', id: rec.id, name: rec.name, team: rec.team ?? null, reason });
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
    id: pl.id, name: pl.name, cls: pl.cls, bot: pl.isBot, team: pl.team ?? null, inf: !!(pl.room && isInfected(pl.room) && pl.infected), gunStage: (pl.room && isGun(pl.room)) ? gunStageOf(pl) : 0, tint: sanitizeTint(pl.tint),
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
    .map(scoreboardRow);
}

// ------------------------------------------------------------------- bots --
function botInput(room, rec) {
  const bot = rec.bot;
  const st = rec.state;
  const now = room.tick;
  const inp = { mx: 0, mz: 0, jump: false, crouch: false, sprint: false, yaw: st.yaw, pitch: 0, fire: false, ads: false, reload: false };
  const aliveEnemies = [...room.players.values()].filter(p => p.id !== rec.id && p.alive && num(p.state.hp, 0) > 0 && !isFriendlyFire(room, rec, p) && !infSameSide(room, rec, p)); // infection: opposite side only (survivors fall through to the historical behaviour below)
  let target = aliveEnemies.find(p => p.id === bot.targetId) || null;
  if (!target && aliveEnemies.length) {
    aliveEnemies.sort((a, b) => dist2(st, a.state) - dist2(st, b.state));
    target = aliveEnemies[0];
    bot.targetId = target.id;
  }
  if (target && isDomination(room)) {
    // Domination bots fight only a close visible enemy; otherwise they
    // retarget zones below (FFA/Teams bots keep the historical behaviour).
    const td = Math.hypot(num(target.state.x, 0) - num(st.x, 0), num(target.state.z, 0) - num(st.z, 0));
    if (td > 45 || !hasLOS(room, eyeOf(st), eyeOf(target.state))) { target = null; bot.targetId = null; }
  }
  if (target && isHardpoint(room)) {
    // Hardpoint bots mirror Domination: fight only a close visible enemy;
    // otherwise they steer to the ACTIVE hardpoint zone below.
    const td = Math.hypot(num(target.state.x, 0) - num(st.x, 0), num(target.state.z, 0) - num(st.z, 0));
    if (td > 45 || !hasLOS(room, eyeOf(st), eyeOf(target.state))) { target = null; bot.targetId = null; }
  }
  if (target && isCtf(room)) {
    // CTF bots mirror Domination/Hardpoint: fight only a close visible
    // enemy; otherwise the flag-priority steering below takes over.
    const td = Math.hypot(num(target.state.x, 0) - num(st.x, 0), num(target.state.z, 0) - num(st.z, 0));
    if (td > 45 || !hasLOS(room, eyeOf(st), eyeOf(target.state))) { target = null; bot.targetId = null; }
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
    if (isInfected(room) && rec.infected) { inp.fire = false; inp.ads = false; inp.mz = 1; inp.sprint = true; } // infected bots: no guns, close to melee/touch range (target loop above keeps steering at them)
    // Burst weapons (burstrifle) latch in the sim until the trigger is
    // released, mirroring semi: a bot holding fire forever would shoot one
    // burst per engagement. Pulse the trigger off for one tick after each
    // completed burst so the next burst can start (the sim rpm gate still
    // spaces burst starts from the last pellet fired).
    if (inp.fire && st.weapon && st.weapon.mode === 'burst' && st._burstLatch && !(st._burstLeft > 0)) inp.fire = false;
    inp.ads = d > 12;
    if (plAmmo(rec) <= 0) inp.reload = true;
    return inp;
  }
  // No visible/located enemy: roam waypoints (loop a shuffled-ish pick).
  // Domination: head for the nearest unowned/enemy zone instead, re-picked
  // every 3-5s (60-100 ticks) or once the current zone is friendly-held.
  if (isDomination(room) && room.dom) {
    const atZone = bot.wp && Math.abs(num(st.x, 0) - bot.wp.x) < 1.5 && Math.abs(num(st.z, 0) - bot.wp.z) < 1.5;
    const curZone = bot.domZoneId ? room.dom.zones.find((z) => z.id === bot.domZoneId) : null;
    if (!curZone || now >= (bot.domThinkAt || 0) || (atZone && curZone.owner === rec.team)) {
      let bestZone = null, bestD = Infinity;
      for (const z of room.dom.zones) {
        if (z.owner === rec.team) continue;
        const d = (z.x - num(st.x, 0)) ** 2 + (z.z - num(st.z, 0)) ** 2;
        if (d < bestD) { bestD = d; bestZone = z; }
      }
      if (bestZone) { bot.domZoneId = bestZone.id; bot.wp = { x: bestZone.x, y: bestZone.y, z: bestZone.z }; }
      bot.domThinkAt = now + 60 + Math.floor(Math.random() * 41); // 3-5s
    }
    if (bot.wp) {
      const dx = bot.wp.x - num(st.x, 0), dz = bot.wp.z - num(st.z, 0);
      const desiredYaw = Math.atan2(-dx, -dz);
      st.yaw += clamp(wrapAngle(desiredYaw - st.yaw), -0.12, 0.12);
      inp.yaw = st.yaw; inp.pitch = st.pitch;
      inp.mz = (Math.abs(dx) < 1.5 && Math.abs(dz) < 1.5) ? 0 : 1; inp.sprint = true;
      return inp;
    }
  }
  // Hardpoint: head for the ACTIVE zone waypoint, re-picked every 3-5s and
  // immediately on rotation (bot.hpSeenRotate lags room.hp.lastRotatedTick).
  if (isHardpoint(room) && room.hp) {
    const active = room.hp.zones[room.hp.activeIdx];
    if (active) {
      const rotated = bot.hpSeenRotate !== room.hp.lastRotatedTick;
      if (!bot.wp || bot.hpZoneId !== active.id || now >= (bot.hpThinkAt || 0) || rotated) {
        bot.hpZoneId = active.id;
        bot.hpSeenRotate = room.hp.lastRotatedTick;
        bot.wp = { x: active.x, y: active.y, z: active.z };
        bot.hpThinkAt = now + 60 + Math.floor(Math.random() * 41); // 3-5s
      }
      if (bot.wp) {
        const dx = bot.wp.x - num(st.x, 0), dz = bot.wp.z - num(st.z, 0);
        const desiredYaw = Math.atan2(-dx, -dz);
        st.yaw += clamp(wrapAngle(desiredYaw - st.yaw), -0.12, 0.12);
        inp.yaw = st.yaw; inp.pitch = st.pitch;
        inp.mz = (Math.abs(dx) < 1.5 && Math.abs(dz) < 1.5) ? 0 : 1; inp.sprint = true;
        return inp;
      }
    }
  }
  // Capture the Flag: priority on each 3-5s / flag-state-change retarget -
  // carrying -> own base; own flag carried by an enemy -> chase the carrier;
  // enemy flag dropped -> the drop point; enemy flag home -> the enemy base;
  // otherwise hold the own base vicinity.
  if (isCtf(room) && room.ctf && (rec.team === 'red' || rec.team === 'blue')) {
    const ctf = room.ctf;
    const enemyTeam = rec.team === 'red' ? 'blue' : 'red';
    const enemyFlag = ctf.flags[enemyTeam];
    const ownFlag = ctf.flags[rec.team];
    const carrying = enemyFlag.state === 'carried' && enemyFlag.carrierId === rec.id;
    const enemyCarrier = ownFlag.state === 'carried' && ownFlag.carrierId != null ? room.players.get(ownFlag.carrierId) : null;
    let goal = null;
    if (carrying) goal = ctf.bases[rec.team];
    else if (enemyCarrier) goal = { x: num(enemyCarrier.state.x, 0), y: num(enemyCarrier.state.y, 0), z: num(enemyCarrier.state.z, 0) };
    else if (enemyFlag.state === 'dropped') goal = enemyFlag;
    else if (enemyFlag.state === 'home') goal = ctf.bases[enemyTeam];
    else goal = ctf.bases[rec.team]; // enemy flag carried by a teammate: hold own base vicinity
    if (goal) {
      const key = `${rec.team}:${ctf.flags.red.state}/${ctf.flags.red.carrierId}|${ctf.flags.blue.state}/${ctf.flags.blue.carrierId}`;
      if (!bot.wp || bot.ctfKey !== key || now >= (bot.ctfThinkAt || 0)) {
        bot.wp = { x: goal.x, y: goal.y, z: goal.z };
        bot.ctfKey = key;
        bot.ctfThinkAt = now + 60 + Math.floor(Math.random() * 41); // 3-5s
      } else if (carrying || enemyCarrier || enemyFlag.state === 'dropped') {
        bot.wp = { x: goal.x, y: goal.y, z: goal.z }; // live goals stay fresh between retargets
      }
      const dx = bot.wp.x - num(st.x, 0), dz = bot.wp.z - num(st.z, 0);
      const desiredYaw = Math.atan2(-dx, -dz);
      st.yaw += clamp(wrapAngle(desiredYaw - st.yaw), -0.12, 0.12);
      inp.yaw = st.yaw; inp.pitch = st.pitch;
      inp.mz = (Math.abs(dx) < 1.5 && Math.abs(dz) < 1.5) ? 0 : 1; inp.sprint = true;
      return inp;
    }
  }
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
    const botRec = createRec(room, { name, cls, ws: null, isBot: true });
    botRec.tint = i % TINT_PALETTE.length; // deterministic round-robin bot tints (visual variety by bot slot)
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
  if (isInfected(room) && shooter.infected) return; // infection: infected have no guns — fire ignored, no pellets, no ammo spend (both paths)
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
    c.team = pl.team ?? null; // for the friendly-fire gate below (sim ignores it)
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
      if (isFriendlyFire(room, shooter, victim) || infSameSide(room, shooter, victim)) continue; // teams/infection: same-side pellet is inert — 0 damage, no hit event
      const dmg = Math.max(1, Math.round(num(pel.damage, 0)));
      victim.state.hp = Math.max(0, num(victim.state.hp, 100) - dmg);
      shooter.hits += 1;
      send(shooter, { t: 'event', kind: 'hit', victim: victim.id, victimName: victim.name, dmg, head: !!pel.headshot, dist: q2(pel.dist) });
      if (victim.state.hp <= 0 && victim.alive) {
        victim.alive = false;
        victim.deaths += 1;
        shooter.kills += 1;
        creditCareer(shooter.authKey, 'kills');
        if (shooter.id !== victim.id) addXp(shooter.authKey, 25);
        creditCareer(victim.authKey, 'deaths');
        victim.respawnAtTick = room.tick + RESPAWN_TICKS;
        dropCtfFlag(room, victim); // ctf: carrier death drops the flag at the death position
        broadcastEvent(room, {
          kind: 'kill', killer: shooter.id, killerName: shooter.name,
          victim: victim.id, victimName: victim.name,
          weapon: w.id, head: !!pel.headshot, dist: q2(pel.dist),
          killerKills: shooter.kills, victimDeaths: victim.deaths,
        });
        onGunKill(room, shooter, victim); // gun game: advance killer + demote victim (no-op outside gun / after freeze)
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
      if (isFriendlyFire(room, shooter, pl) || infSameSide(room, shooter, pl)) continue; // teams/infection: same-side players are not targets (FF off)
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
      if (shooter.id !== victim.id) addXp(shooter.authKey, 25);
      creditCareer(victim.authKey, 'deaths');
      victim.respawnAtTick = room.tick + RESPAWN_TICKS;
        dropCtfFlag(room, victim); // ctf: carrier death drops the flag at the death position
      broadcastEvent(room, {
        kind: 'kill', killer: shooter.id, killerName: shooter.name,
        victim: victim.id, victimName: victim.name,
        weapon: w.id, head: isHead, dist: q2(best.t),
        killerKills: shooter.kills, victimDeaths: victim.deaths,
      });
        onGunKill(room, shooter, victim); // gun game: advance killer + demote victim (no-op outside gun / after freeze)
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
      const spawn = pickSpawn(room, rec, rec.team);
      const kills = rec.kills, deaths = rec.deaths;
      dropCtfFlag(room, rec); // ctf: respawn reset safety net (kill paths already dropped it)
      rec.state = makeSimPlayer(rec.cls, spawn, rec.id, rec.name);
      if (isGun(room)) applyGunWeapon(rec, gunStageOf(rec)); // gun: respawn keeps the current (demoted/frozen) stage weapon at full mag + reserve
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
    if (rec.alive && rec.state.hp <= 0) { rec.alive = false; rec.respawnAtTick = tick + RESPAWN_TICKS; dropCtfFlag(room, rec); onGunDeath(room, rec); } // gun: safety-net demote only if no kill path ran (those flip alive first)
  }
  stepDomination(room);
  stepHardpoint(room);
  stepCtf(room);
  stepInfected(room);
  // Snapshot broadcast (scoreboard embedded every tick).
  const snap = { t: 'snap', tick, time: Date.now(), players: [...room.players.values()].map(snapshotPlayer), scoreboard: roomScoreboard(room), teams: roomTeamScore(room), dom: domPayload(room), hp: hpPayload(room), ctf: ctfPayload(room), inf: infPayload(room), gun: gunPayload(room) };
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
    return sendJson(res, 200, { ok: true, name: accounts[key].name, token: tokenFor(key, accounts[key]), career: publicCareer(career) });
  }
  const acct = accounts[key];
  if (!acct || !verifyPassword(acct, password)) return sendJson(res, 401, { ok: false, error: 'invalid_credentials' });
  return sendJson(res, 200, { ok: true, name: acct.name, token: tokenFor(key, acct), career: publicCareer(ensureCareer(key)) });
}

const httpServer = http.createServer((req, res) => {
  const url = req.url || '/';
  if (url === '/health' || url.startsWith('/health?')) {
    const body = JSON.stringify({ ok: true, service: VERSION, version: VERSION, rooms: rooms.size, players: totalPlayers(), tickHz: TICK_HZ, durable, durableLoaded, externalStore: !!EXTERNAL_URL, externalLoaded, durableStore: EXTERNAL_URL ? 'external' : 'local-file', uptimeMs: Math.round(process.uptime() * 1000), node: process.version });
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
      const modeId = normalizeModeId(msg.mode); // 'tdm'/'team' aliases -> 'teams'; 'hp' alias -> 'hardpoint'
      const room = getOrCreateRoom(mapId, modeId);
      if (teamModeOf(room) && room.players.size % 2 === 1 && room.players.size + 1 >= ROOM_CAP) {
        // Refuse a join that would land at the cap on an odd headcount and
        // break |red-blue| <= 1 (assignment alternates, so this is the only
        // unbalanced landing spot).
        safeSend(ws, { t: 'error', error: 'team_balance_full', map: room.map, mode: room.mode, cap: ROOM_CAP });
        return;
      }
      if (room.players.size >= ROOM_CAP) {
        safeSend(ws, { t: 'error', error: 'room_full', map: mapId, mode: modeId, cap: ROOM_CAP });
        return;
      }
      const rec = createRec(room, { name: msg.name, cls: msg.cls || msg.class || 'assault', ws, isBot: false, authKey, team: msg.team, tint: msg.tint });
      let career = null;
      if (authKey) {
        career = ensureCareer(authKey);
        career.matches = saneCount(career.matches) + 1;
        scheduleSave();
        career = publicCareer(career);
      }
      // Honour a spawn yaw hint from the sim spawn; drop any client position.
      clientRecs.set(ws, rec);
      ensureBots(room);
      const st = rec.state;
      safeSend(ws, {
        t: 'welcome', id: rec.id, map: room.map, mode: room.mode, cls: rec.cls, tint: rec.tint,
        team: rec.team ?? null, teams: roomTeamScore(room), dom: domPayload(room), ctf: ctfPayload(room), inf: infPayload(room) ?? null, gun: gunPayload(room),
        tickHz: TICK_HZ, tick: room.tick, cap: ROOM_CAP,
        spawn: { x: q2(st.x), y: q2(st.y), z: q2(st.z), yaw: q3(st.yaw) },
        weapon: weaponOf(st).id, hp: isHardpoint(room) ? hpPayload(room) : Math.round(st.hp), maxHp: Math.round(num(st.maxHp, 100)), // hardpoint: hp carries the mode payload per spec (health is in players[self].hp); other modes keep the historical numeric hp
        auth: authKey ? { signedIn: true, name: acct.name } : { signedIn: false },
        career,
        players: [...room.players.values()].map(snapshotPlayer),
        scoreboard: roomScoreboard(room),
        mapDef: { id: room.mapDef.id, name: room.mapDef.name || room.map, spawns: room.mapDef.spawns || [], waypoints: room.mapDef.waypoints || [], boxes: room.mapDef.boxes || [] },
      });
      if (isInfected(room) && rec.infected) broadcastEvent(room, { kind: 'infected_convert', victim: rec.id, by: rec.id, survivors: infCounts(room).survivors, infectedCount: infCounts(room).infected }, rec.id); // seed announced like a conversion (self excluded; welcome.inf carries own side)
      broadcastEvent(room, { kind: 'join', id: rec.id, name: rec.name, cls: rec.cls, team: rec.team ?? null, players: room.players.size }, rec.id);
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
        console.log(`[klunker] ${VERSION} listening on ws://${host}:${port} (tick ${TICK_HZ}Hz, cap ${ROOM_CAP}/room, bots fill to ${BOT_TARGET}, durable ${EXTERNAL_URL ? 'external(KLUNKER_STORE_URL)' : DB_PATH} loaded=${durableLoaded} externalLoaded=${externalLoaded})`);
        resolve({ port, host, server: httpServer, wss });
      });
    });
  })();
}

async function shutdown(signal) {
  console.log(`[klunker] ${signal} received — shutting down gracefully`);
  await flushStore(); // persist debounced state before exit (external PUT only after a successful load)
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
