# Klunker v2 — deploy guide (server + client wiring)

Deliverables in this folder: `server.mjs` (authoritative ws server), `sim.js`
(replaceable stub — overwrite with the real sim before shipping, see §5),
`package.json`, `render.yaml`, `Dockerfile` + `fly.toml`, `bench.mjs`,
`.gitignore`. Client statics are served by this server from `../client` when
present, but the normal topology is **GitHub Pages (client) + Render/Fly
(server)** — the client talks to the server over `wss://`.

Suggested repo: **`klunker-v2`** under `ibbytheboss`, layout:

```
klunker-v2/
  client/            <- static game (Pages)
  server/            <- this folder (Render/Fly root directory)
    server.mjs  sim.js  maps.json?  package.json  render.yaml  Dockerfile
```

## 1. Create the GitHub repo

Web UI: github.com → New repository → name `klunker-v2`, owner `ibbytheboss`,
Public, Initialize with a README, Create.

Or CLI (if `gh` is installed and authed):

```bash
gh repo create ibbytheboss/klunker-v2 --public --clone
cd klunker-v2
mkdir -p client server
# copy this folder's files into server/ ; copy the client build into client/
git add -A && git commit -m "klunker v2: client + authoritative ws server"
git push -u origin main
```

## 2. Server → Render (recommended, free tier works)

1. dashboard.render.com → sign in with GitHub (their session is already
   signed in as the owner in the shared browser).
2. **New → Web Service** → select `ibbytheboss/klunker-v2`. (Or **New →
   Blueprint** and point it at this repo to consume `server/render.yaml`.)
3. Settings:
   - **Name:** `klunker-v2-server` → public URL
     `https://klunker-v2-server.onrender.com` (+ `/health`).
   - **Root Directory:** `server`  (`.` if the repo root *is* this folder)
   - **Runtime:** Node
   - **Build Command:** `npm install --omit=dev`
   - **Start Command:** `node server.mjs`
   - **Health Check Path:** `/health`
   - **Plan:** Free
4. Environment variables: `NODE_ENV=production`, optionally
   `BOT_FILL_TARGET` (bots a room fills up to; default `8`, cap `24`).
   **Do not set `PORT`** — Render injects it; `server.mjs` reads `PORT`
   (default `8780`).
5. Create Web Service. First deploy takes a few minutes. Verify:
   `curl https://klunker-v2-server.onrender.com/health`
   → `{"ok":true,...,"rooms":0,"players":0,...}`.
   Render auto-redeploys on every push to `main` touching `server/`.

> Free instances spin down when idle: the first join after idle can take
> ~30–60 s to wake. The client should poll `/health` on page load (overlaps
> lobby/download) and show a "waking server…" status — see §4 note.

### Alternative: Fly.io

```bash
cd server
fly launch --no-deploy --app klunker-v2-server   # reuses Dockerfile + fly.toml
fly deploy
fly ssh console -C "node server.mjs"  # smoke: starts the server inside the app machine (Ctrl-C to exit)
curl https://klunker-v2-server.fly.dev/health
```

`fly.toml` sets `internal_port = 8780` (server default when `PORT` unset) and
`min_machines_running = 0`. If you ever set a custom `PORT` secret, update
`internal_port` to match.

## 3. Client → GitHub Pages

1. Repo → **Settings → Pages → Build and deployment → Deploy from a branch**
   → Branch `main`, Folder `/client` (use `/docs` publishing only if the
   client lives there).
2. Wait for the Pages build/Action to go green, then open
   `https://ibbytheboss.github.io/klunker-v2/`.
3. Pages can 404 for a minute after enabling and rapid pushes cancel
   intermediate builds — poll until the newest head succeeds and the live
   asset hash matches what you pushed. Verify in a real browser (view
   source / `?selftest=1` if the client has one), not only `curl`: CDN
   caching can serve a stale `app.js` while `curl` already sees the new one.

## 4. Client ↔ server URL wiring (exact contract)

The client resolves the server URL in this order — `?server=` wins, then the
page-global, then the production default:

```js
const qs = new URLSearchParams(location.search);
const WS_URL =
  qs.get('server') ||
  window.KLUNKER_WS ||
  'wss://klunker-v2-server.onrender.com';
const ws = new WebSocket(WS_URL); // same port serves HTTP + WS upgrade (any path, e.g. /ws)
```

- Local dev: open the client with `?server=ws://127.0.0.1:8780`, or set
  `window.KLUNKER_WS = 'ws://127.0.0.1:8780'` before the client script loads.
- If the Render service name was taken and the subdomain differs, update the
  default above (and the `/health` poll URL) to the real `*.onrender.com` host.
- Wake-warming (recommended, overlaps spin-down with asset download):
  `fetch('https://klunker-v2-server.onrender.com/health').catch(()=>{})`
  immediately on page load, and show a counting "Waking authoritative
  server…" status while the socket connects. This overlaps the wake, it does
  not eliminate spin-down.
- Protocol (unchanged): client sends `{t:'join',name,cls,map,mode}` then
  `{t:'input',seq,mx,mz,jump,crouch,sprint,yaw,pitch,fire,ads,reload,dt}`
  (clients may add `tick` for lag-rewind; positions are never accepted).
  Server sends `{t:'welcome',id,map,...}`, `{t:'snap',tick,players:[...]}`
  at 20 Hz, and `{t:'event',kind:'kill'|'hit'|'spawn',...}`.

## 5. Plugging in the real sim + maps (before first deploy)

1. `server/sim.js` already contains the integrated real sim module (copied
   from the sim build; exports `{ createPlayer, stepPlayer, WEAPONS, tryShoot }`).
   `server.mjs` adapts its shipped signatures (spawn-first creation,
   pos/vel state, collider-array stepping, pellet-event shooting — see the
   SIM SHIM header in `server.mjs`) and stays authoritative for HP, kills
   and respawns. To update the sim later, overwrite `server/sim.js` with the
   newer module and re-run the bench.
2. Drop a `maps.json` beside `server.mjs` when the world owner ships real
   geometry: `{"maps":[{ "id":"depot", "name":"Depot", "spawns":[{x,y,z,yaw}],
   "waypoints":[{x,y,z}], "boxes":[{x,y,z,w,h,d}] }]}` — `x,y,z` is the box
   **min corner**, Y-up, metres. Without it the server runs one built-in
   placeholder map and still keys rooms by requested `map`+`mode`.
3. Run the bench locally before pushing (next section) — it must PASS.

## 6. Local run + verification

```bash
cd server
npm install --omit=dev     # installs pinned ws
npm start                  # node server.mjs, ws://0.0.0.0:8780
# in another terminal:
curl http://127.0.0.1:8780/health
node bench.mjs                     # 6 clients, spawn-check, ~15 s
node bench.mjs --bots 40 --seconds 12   # load mode: ~48 players across rooms
node bench.mjs --url ws://127.0.0.1:8780  # bench an already-running server
```

Expected `/health`: `{"ok":true,"service":"klunker-v2-server/1.0.0",...,
"rooms":<n>,"players":<n>,"tickHz":20,...}`. `SIGTERM`/`SIGINT` shut the
server down cleanly (event broadcast, sockets closed, port released) — the
bench proves this by SIGTERM-ing the spawned server at the end of every run.

## 7. Troubleshooting

- `join` returns `room_full`: room hit the 24-player cap — pick another
  map/mode; the cap is per `map:mode` room.
- Client connects but never moves: check the page sends `t:'input'` (intent
  only). Position fields in input are ignored by design; movement comes from
  `mx/mz/yaw` through the server sim.
- First join hangs ~60 s after idle: free-tier spin-down wake (§2 note).
- `404` on `/health`: wrong service or a client-only deploy — `/health` is
  served by `server.mjs` on the Render/Fly host, not by Pages.
- Render deploy fails on `npm install`: confirm `package.json` pins `ws`
  and Build Command is exactly `npm install --omit=dev` with Root Directory
  pointing at this folder.
