# KLUNKER.IO v2 — a fully better Krunker (fresh build)

Brand-new from-scratch build. No code, maps or art carried over from any
previous run.

## Play
- **Live (after deploy):** https://ibbytheboss.github.io/klunker-v2/
- Pick a class + map, hit PLAY, click to lock the pointer.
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
  soldiers with 5 distinct weapons, quality tiers + DPR caps.
- **Sim** (`sim.js`) — one deterministic controller shared by client
  prediction, the authoritative server and bots: Quake/CPM movement
  (accel + friction + air control, bunny-hop, sprint-crouch slide,
  slide-jump, crouch-jump) at fixed 1/120 substeps; 5 classes; hitscan
  weapons with falloff/bloom/recoil/ADS/headshot x2; 300 ms lag-comp rewind.
- **World** — 3 fresh maps (Neonside, DuneWorks, Foundry), each validated
  spawn↔spawn reachable; glassy lobby/HUD with minimap, killfeed,
  scoreboard; fully procedural WebAudio gun/melee/UI sound (no assets).
- **Server** (`server/`) — authoritative Node/`ws` server, rooms by
  map+mode, 20 Hz tick, input-only clients (positions never trusted),
  server-resolved hitscan with lag rewind, bots to 8, cap 24/room,
  `/health`, graceful SIGTERM. Bench: `cd server && npm i && node bench.mjs`.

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
superiority: Krunker still wins on accounts/progression/skins, class +
map/mode breadth, and player population, and a same-laptop 60+ FPS +
gunfeel comparison against Krunker is still owed before anyone calls
this "literally better" overall. Deploying the client is GitHub Pages on
this repo; the free-tier server can take ~50 s to wake after idle
(the client overlaps that wait with lobby + offline bots).
