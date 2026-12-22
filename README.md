# KLUNKER.IO v2 — a fully better Krunker (fresh build)

Brand-new from-scratch build. No code, maps or art carried over from any
previous run.

## Play
- **Live:** https://ibbytheboss.github.io/klunker-v2/
- Pick a class + map, choose **FFA**, **TEAMS** (red vs blue, balanced
  teams, friendly fire off server-side) or **DOMINATION** (capture zones
  A/B/C, first team to 100), hit PLAY, click to lock the pointer.
  WASD move · Space jump (bunny-hop!) · Shift sprint · Ctrl/C crouch +
  slide · mouse aim/fire · right mouse ADS · R reload · Tab scoreboard.
- Authoritative online play with server bots filling the room. If the
  free server is asleep/unreachable the client falls back to instant
  offline bots so you are never stuck in a dead lobby.

## What's in the box
- **KGL** (`kgl.js`) — a whole graphics library designed + implemented for
  this game: zero-dependency WebGL2, merged/instanced static geometry
  (5–6 draw calls for a full scene), hemisphere + wrapped sunset lighting,
  ACES tonemap, horizon fog, baked AO, procedural lit windows, pooled
  tracers/particles with zero allocation in the render hot loop, box-rig
  soldiers with 6 distinct weapons, quality tiers + DPR caps.
- **Sim** (`sim.js`) — one deterministic controller shared by client
  prediction, the authoritative server and bots: Quake/CPM movement
  (accel + friction + air control, bunny-hop, sprint-crouch slide,
  slide-jump, crouch-jump) at fixed 1/120 substeps; 8 classes (incl. Warden, a three-round burst rifle: one press fires exactly 3 pellets 83ms apart and latches until the trigger is released; Lancer, an 85 HP glass cannon with a 70-damage semi-auto Railgun; Support/LMG is now lobby-pickable too); hitscan
  weapons with falloff/bloom/recoil/ADS/headshot x2; 300 ms lag-comp rewind.
- **World** — 15 fresh maps (Neonside, DuneWorks, Foundry, Frosthollow,
  Overpass, Canalworks, Breakwater, Skydeck, Redmesa, Quarry, Solar, Grain, Bastion, Tidemark, Highfield), each validated spawn↔spawn reachable (64/64
  spawn pairs, connected waypoint graphs, stepped-stair climbs); glassy lobby/HUD with minimap, killfeed,
  scoreboard; fully procedural WebAudio gun/melee/UI sound (no assets); 8 player loadout tints chosen in the lobby (server-sanitized palette index, carried on every snap/scoreboard row).
- **Server** (`server/`) — authoritative Node/`ws` server, rooms by
  map+mode, 20 Hz tick, input-only clients (positions never trusted),
  server-resolved hitscan with lag rewind, bots to 8, cap 24/room,
  `/health`, graceful SIGTERM. Seven modes: **FFA** free-for-all,
  **TEAMS** (server-balanced red/blue including bots, friendly fire off
  on both shot paths, team on every roster/snap/scoreboard row), and
  **DOMINATION** (teams + 3 waypoint-snapped zones A/B/C, sole capture
  in 1.5 s, contested regresses, 1 pt/sec per owned zone, first to 100
  wins then scoring freezes; bots retarget zones).
  **HARDPOINT** (teams + one active zone of three, rotating every 30 s;
  sole capture in 1.5 s, 1 pt/sec to the active zone owner, first to 100
  wins then scoring/rotation freeze).
  **CAPTURE THE FLAG** (teams + one flag per base; carry the enemy flag
  home while your own flag is home to score, first to 3 wins; carrier
  death drops the flag, touching your dropped flag returns it).
  **INFECTION** (survivors vs infected: the first player to join starts
  infected with no guns and converts survivors by touching them; survivors
  win by outliving the 180s round timer, infected win by converting
  everyone).
  **GUN GAME** (free-for-all ladder: everyone starts on the pistol and
  advances one weapon per kill up the burstrifle, rifle, smg, shotgun,
  lmg and sniper; dying drops you one stage; first to reach the sniper
  wins).
  Bench: `cd server && npm i && node bench.mjs`.
  Tests: `node auth-test.mjs`, `node team-test.mjs`, `node store-test.mjs`,
  `node domination-test.mjs`, `node weapon-test.mjs`, `node tint-test.mjs`, `node progression-test.mjs`, `node hardpoint-test.mjs`, `node ctf-test.mjs`, `node burst-test.mjs`, `node infected-test.mjs`, `node gun-test.mjs`, `node railgun-test.mjs`.
- **Accounts** — optional `POST /register` + `POST /login` in the lobby
  (salted scrypt hashes only, deterministic HMAC session tokens that
  survive server restarts). Guests still play instantly with no
  account. Signed-in callsigns are protected (a registered name can
  only join with its token) and kills/deaths/matches accrue to a
  server-side career. Signed-in players on the winning team also accrue one win when a Domination match reaches 100. Kills award 25 XP and a Domination win 100 XP; Level is derived server-side as 1 + XP/100 (100 XP per level) and shown in the lobby after sign-in. Store: `{careers, accounts}` JSON at
  `KLUNKER_DB_PATH` (default `./career.json`), loaded before listen so
  a failed load never overwrites existing state; `/health` reports
  `durable` + `durableLoaded`. Test: `node auth-test.mjs` (24 checks
  incl. restart persistence). v1.2.0 also adds an **env-gated external
  store**: set `KLUNKER_STORE_URL` (optional `KLUNKER_STORE_TOKEN`) to a
  hosted JSON KV (GET returns `{careers,accounts}` or empty, PUT replaces)
  and the server loads it before listening (3 retries), merges
  (careers by max, accounts union) before every PUT, and never PUTs
  until a GET in the same save round succeeded; `/health` then reports
  `externalStore`/`externalLoaded`/`durableStore`. Test:
  `node store-test.mjs` (32 checks, mock KV). Note: until that env var
  is set on a real hosted KV, live storage is still the local file on
  Render's free ephemeral filesystem — restart-durable, not yet
  redeploy-durable. Do not call accounts fully durable until a
  register → restart → re-login round-trip passes on the deployed
  service with the external store on.

## Run locally
```
cd server && npm install --omit=dev && node server.mjs   # ws://127.0.0.1:8780
# then open http://127.0.0.1:8780/ (server serves the client) or any static
# server over the repo root, and PLAY.
```

## Honest status vs. the "literally better than Krunker" bar
This is a strong v1 that already beats Krunker on: instant load (no
account wall), rendering sexiness per byte (6 draw calls, sunset/ACES/AO),
and movement depth (bhop/slide). It does **not** yet claim overall
superiority: basic accounts + career and FFA/TEAMS/DOMINATION modes now
exist, but
Krunker still wins on progression/skins depth, class + map/mode breadth,
and player population, live storage is not yet switched onto a
persistent external store (code + tests ready, env activation owed), and a
same-laptop 60+ FPS +
gunfeel comparison against Krunker is still owed before anyone calls
this "literally better" overall. Deploying the client is GitHub Pages on
this repo; the free-tier server can take ~50 s to wake after idle
(the client overlaps that wait with lobby + offline bots).
