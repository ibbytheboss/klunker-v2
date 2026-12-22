# Klunker v2 v1.17 MAPS EXPANSION VIII — builder handoff (iter slice, not yet merged)

Built only in `/home/user/files/klunker-v2-iter-v117/`. No repo edit, no push, no deploy.
`VERSION` in `server/server.mjs` and `version` in `server/package.json` left at **1.16.0**;
parent bumps to **1.17.0** at integration (see MUST-MERGE below).

The iter folder and Node were missing in this sandbox, so the slice was rebuilt from
sha256-verified live `ibbytheboss/klunker-v2` main (codeload tarball) and Node v22.14.0
installed from nodejs.org into `/tmp/nodebin`. Every staged v1.16.0 file matched its
brief hash exactly before any edit (table below); no mismatch to disclose.

## Frozen deliverables

| file | bytes | sha256 |
|---|---:|---|
| `maps.js` | 160740 | `8fe9a0de860a9c1723006cd0475898e8ce1be14be8f78dc757a5a1770bcdb82f` |
| `server/maps.json` | 207903 | `b03be84a7970381cafc32f6d1d85d6ed72ca3e99b3e2367d8651121105f1f4b0` |
| `README.md` (this file) | see post-freeze hash in parent handoff | — |

Maps files carry no version strings; post-merge expected hashes equal the frozen hashes above.

## New maps (in order after the shipped 24)

Display name = `id.upper()` per shipped pattern.

| # | id | name | boxes | waypoints | links | spawns | bounds (x × z) | overall x / z |
|---|---|---|---:|---:|---:|---:|---|---|
| 25 | `siloworks` | SILOWORKS | 85 | 40 | 43 | 8 | 78×66 | [-39,39] / [-33,33] |
| 26 | `marshgate` | MARSHGATE | 79 | 40 | 39 | 8 | 76×62 | [-38,38] / [-31,31] |
| 27 | `basalt` | BASALT | 81 | 40 | 42 | 8 | 82×64 | [-41,41] / [-32,32] |

Shipped 24 bounds enumerated first from baseline `server/maps.json`:
80×80, 84×68, 60×52, 72×64, 80×56, 68×60, 72×60, 76×60, 72×60, 76×64, 72×60, 68×60, 70×62, 74×58, 66×64, 72×64, 72×60, 68×62, 70×60, 70×58, 64×66, 72×62, 70×58, 66×60.
The three new sizes (78×66, 76×62, 82×64) are distinct from all 24 prior sizes and from each other, so no ground/perimeter geometry is reused.

Theme/layout character (original geometry, not cloned shipped maps):

- **siloworks** — grain silo yard: NW + SE tall silo towers (top 8) and NE low silo (top 5) with caps/emissive bands, central N–S auger gallery (top 3) reached by a south stair and bridged east to a loading-bay platform (top 3) with its own south stair, SW loading dock (top 1), central hopper, grain piles, bin row, south wall segments with gaps.
- **marshgate** — marsh sluice-gate delta: N–S central channel (top 0.12) with sluice walls and foam edges, twin gate platforms (top 1) crossed by deck bridges (top 1.5) with perpendicular end stairs, NW gatehouse platform (top 2) by a south stair, SE boardwalk deck (top 2) reached by a west stair, reed beds and tow slabs.
- **basalt** — dark basalt flow field: NW hex-column cluster (top 2) and SE column rise (top 1.5) with perpendicular stairs, central raised flow lobe (top 3) between stepped gully strips with ember seams, NE flow lobe (top 1.5), west ridge (top 1), central stone causeway with pillars.

Builders follow the shipped pattern exactly: `bx`/`perimeter`/`stairs`/`graph`/`spawns`
helpers, min-corner boxes `{x,y,z,w,h,d,color,emissive?}`, spawns `{x,y,z,yaw}` via
`spawns()` with `yaw=atan2(-x,-z)` toward centre, waypoints `{x,y,z,links}` via
`graph(nodes,links)`, per-tread / tread-centre stair nodes, square-on landings.

## Preservation proofs (recomputed against pristine baseline, not the deliverable)

Baseline = v1.16.0 `maps.js` 139929B `0009adc76db79ddd0ea2802895d3d72b5fd47945c48eb7721529dd7c955ef81b`,
`server/maps.json` 185032B `50f4325bdc2221e7d42b2c5f19be0549514eb779179082a87c90bf632955cb9e`.

- **maps.js reconstruction (byte-exact):** removing only the inserted builder block
  (blank line before the SILOWORKS comment block through the end of `buildBasalt()`,
  immediately before the MAPS export line) and restoring baseline line 1 header and
  the baseline MAPS export line reproduces the 139929B baseline byte-exactly
  (sha256 `0009adc7…955ef81b`, match True). Shipped builders, helpers and validator
  are otherwise byte-identical; only header line, MAPS export line, and inserted
  builders before the export changed.
- **server/maps.json prefix:** `new[:len(baseline)-3] == baseline[:-3]` is True
  (baseline tail `]}\n`, 3-byte strip). Whole file equals
  `{"maps":<JSON.stringify(MAPS)>}\n` exactly (207903B). Construction was
  `baseline[:-3] + "," + inner(JSON.stringify(newMaps)) + "]}\n"`.
- **Deep-equal:** first 24 maps deep-equal baseline in same order (True);
  all 27 maps deep-equal between `maps.js` MAPS and `server/maps.json` (True).

## Box-overlap and palette audit (vs pristine 24-map baseline)

Tuple = explicit `(x,y,z,w,h,d,color,emissive?)`; geometry-only = `(x,y,z,w,h,d)`.

- Full-tuple overlap new-vs-prior: **0** for each new map; new-vs-new: **0** (all pairs).
- Geometry-only coincidences new-vs-prior: **0 boxes** per new map (siloworks 0,
  marshgate 0, basalt 0); new-vs-new geometry: **0**. No pieces to list.
  (During design one marshgate crate initially coincided geometrically with an
  emberyard crate `(-8,0,-26,2,1.2,2)`; its depth was changed to 2.05 before freezing,
  leaving zero — disclosed here for honesty, not present in frozen bytes.)
- Palette sharing vs prior (distinct colour values / emissive values):
  siloworks 22 colours / 2 emissive, **0 shared**; marshgate 15 / 2, **0 shared**;
  basalt 14 / 2, **0 shared**. Fresh values chosen after enumerating all 298 prior
  colours + 43 prior emissives (basalt ground/ember were changed from colliding
  `0x3a3f45`/`0xff7a3c` to fresh `0x343942`/`0xff8a46` before freezing).
  New-vs-new palette sharing was not required to be zero by the brief and is not claimed.

## Validation and audits (builder-run; reviewer must recompute independently)

- `node --check maps.js`: PASS.
- `validateMaps`: **27/27 ok**, 64/64 spawn pairs on every map.
  New maps: siloworks 85b/40wp/43l, marshgate 79b/40wp/39l, basalt 81b/40wp/42l, each 8 spawns, connected, no errors/warnings.
- Chord-support audit (validator 0.6 support, sampled along each link chord):
  **0 unsupported links at 0.2u and 0.1u** on all three new maps.
- Step-walk audit (terrain-follow both directions, step-up ≤0.65, drop ≤1.0,
  endpoint exact height, overhead-slab headroom check), at 0.2u and 0.1u:
  **0 fails both directions** on all three new maps.
- Strict audits: inside-box **0** (points exactly on a tread/platform top count as
  support, not penetration; EPS 1e-9 strict interior test), exact-top unsupported **0**,
  finite numbers only (**0** NaN/null/non-finite anywhere in boxes/waypoints/spawns/yaw),
  links only where walkable/climbable by the step-walk above, spawns/waypoints not
  inside boxes, single-nearest-waypoint BFS **64/64** under both 3D-nearest and
  XZ+|dy|≤3 semantics on each new map.
- Capsule-proximity disclosure (radius 0.42, height 1.8; XZ distance to nearest
  non-support box overlapping capsule height; support = top exactly at point height):
  siloworks **10** flagged points (gallery/bay stair tread-centre nodes, min
  0.310–0.360u), marshgate **3** (gatehouse-stair tread nodes, 0.410u),
  basalt **10** (stair/east-step/lobe-stair tread nodes, 0.260–0.400u).
  These are tread-adjacent centreline nodes of the same kind shipped maps carry;
  centreline audits above are clean. No bot-drive claim is made; live-play eyeball
  of those stairs after merge is the honest residual (see Disclosed flaws).

## Data-driven wiring (no app/ui/server edit needed)

Grep for `siloworks|marshgate|basalt` in `app.js`, `ui.js`, `server/server.mjs`
(also `sim.js`/`bots.js`/`kgl.js`): **0 hits**. Evidence the maps load without edits:

- `app.js`: `import { MAPS } from './maps.js'`; `loadMap` uses
  `MAPS.find(m=>m.id===id)||MAPS[0]` fallback; `LIFT` table defaults unknown ids to 1.2
  (`||1.2`); lobby chips from `MAPS.map(m=>({id:m.id,name:m.name}))` passed to `createUI`.
- `ui.js`: `createUI` uses the passed `options.maps` when non-empty
  (`maps.length ? options.maps : DEFAULT_MAPS`); map chips/selection derive from that array.
- `server/server.mjs`: loads `maps.json` beside it dynamically
  (`fs.readFileSync(path.join(HERE,'maps.json'))`, `MAPS.set(...)` per entry,
  `[klunker] loaded N map(s) from maps.json` — scratch runs logged 27);
  `getMapDef` falls back to depot placeholder for unknown ids without gating known ones.

No whitelist requiring the new ids was found, so per the brief nothing outside
`maps.js` + `server/maps.json` + this README was edited. Server scratch boot logs
confirming “loaded 27 map(s)” are in the suite logs (e.g. store-test).

## Unchanged-verified files (byte-identical to staged v1.16.0 baseline)

| file | bytes | sha256 |
|---|---:|---|
| `server/server.mjs` | 112405 | `7d444f352dd24475ffe3953d7ecb70043d824e0f543342f723c92794cfef8c9a` |
| `server/package.json` | 945 | `2ec391fe7d842d1bed2be81860bc9e49e842668c13a43577c951541a15560ee7` |
| `server/railgun-test.mjs` | 43398 | `9880f68a996e7cadbb1615193d932b0406282d39793fffa319154488c0c6f397` |
| `server/gun-test.mjs` | 42461 | `4b2581d78a6addd5c2e4eeeddc796c23b19e8a915a5dc936f982704a32ea85d1` |
| `app.js` | 31745 | `45df571d22439c48812e00a2d0b72ad11d35a316fdc9bf6822d2e52c17956dc7` |
| `ui.js` | 43681 | `b2570e7a9dbf08c3a2ca13e9e10aa49487b29357beae6988200949c83a08020c` |
| `sim.js` + `server/sim.js` | 42879 | `162c277e41687c840cc868b0b389751d590e82fa818313d9c00c6bf795307213` |
| `bots.js` + `server/bots.js` | 31067 | `76d5799353098cf1684984a3416b6066d9fe1a255e61eee8f577bac2b0806ec1` |
| `kgl.js` | 52227 | `3d8697fe815c93986035c239941d66ba34fbc6064dfe3269e9077aba5512c884` |
| `audio.js` | 10711 | `cc8c6a417e0d35ec5fce6339bee8428d5608a6ca78f9a56a3d207560686aa98f` |
| `server/infected-test.mjs` | 47802 | `98b97ac06e7f0e95b99d42289d66c9a69bea85e9b464af86ad03ddfa81645e20` |
| `server/store-test.mjs` | 15835 | `3231c2a93a3a53dc80e43b506a3049fb820145766d29e65ca8d5fc7b3d685c38` |
| `server/burst-test.mjs` | 24445 | `7c6edd15ab9255bb6d04801f85b874c967e2d63ae1605ccc5ecefb3492655345` |
| `index.html` | 661 | `2bff74c1ba6167977867687e67c234a04e0a539f439794c31f938e9bf796c9bb` |

No edits to `app.js`, `ui.js`, `server/server.mjs`, `sim.js`, `bots.js`, `kgl.js`,
`audio.js`, `index.html`, `package.json`, VERSION, or any existing test.
`node_modules`/`package-lock.json` exist only in the scratch test copy (`/tmp`),
never in this iter folder (verified absent at freeze).

## Test suites (all thirteen, frozen bytes, scratch copy with full server/ set + ws installed only there)

Suites were run in a scratch copy (`/tmp/scratch-v117`) carrying the frozen
`maps.js`/`server/maps.json` plus `server/sim.js`+`server/bots.js` beside
`server/server.mjs`; iter hashes re-verified unchanged after all runs.
All passed at exact counts on first runs; no flake reruns were needed and no
code/tests were changed for timing.

| suite (file) | result |
|---|---|
| railgun (`server/railgun-test.mjs`) | **39 passed, 0 failed** |
| gun (`server/gun-test.mjs`) | **32 passed, 0 failed** |
| infected (`server/infected-test.mjs`) | **47 passed, 0 failed** |
| burst (`server/burst-test.mjs`) | **38 passed, 0 failed** |
| ctf (`server/ctf-test.mjs`) | **52 passed, 0 failed** |
| hardpoint (`server/hardpoint-test.mjs`) | **43 passed, 0 failed** |
| progression (`server/progression-test.mjs`) | **29 passed, 0 failed** |
| tint (`server/tint-test.mjs`) | **49 passed, 0 failed** |
| weapon (`server/weapon-test.mjs`) | **24 passed, 0 failed** |
| domination (`server/domination-test.mjs`) | **39 passed, 0 failed** |
| teams (`server/team-test.mjs`, singular) | **37 passed, 0 failed** |
| store (`server/store-test.mjs`) | **32 passed (STORE-TEST PASS)** |
| auth (`server/auth-test.mjs`) | **24 passed (AUTH-TEST PASS)** |

Note: burst D11 and railgun D10 assert 1.16.0 in this slice (correct pre-bump);
parent updates them at integration (below). No existing test was edited.

## Disclosed flaws / honest limits

- Capsule-proximity counts above (silo 10, marsh 3, basalt 10 tread-adjacent nodes
  within 0.42u of a neighbouring tread/box). Centreline validator/chord/step-walk
  audits are clean, but no in-engine bot drive or human playtest was run in this
  slice; a bot/human capsule may brush a tread edge on those stairs in live play.
  Shipped maps carry the same class of flag, so this is disclosed, not hidden.
- The SE column-rise east descent in basalt uses three explicit step boxes plus a
  same-top seam slab (17.9→24.0 at top 1.5) so the rise-top lane walks square-on;
  it reads as formed basalt steps by design, not as a `stairs()` flight.
- Marshgate lane nodes at tow-slab height (0.12) sit on dedicated tow slabs added
  under them; the channel water itself is decorative around the lanes by design.
- No browser visual pass, deployed tester hit, or live join proof in this slice —
  those are parent integration steps (merge maps.json before maps.js, bump, push,
  prove online). Nothing here claims FPS, live playability beyond the audits above,
  or superiority over any other game.

## MUST-MERGE list (exact)

Parent copies only these repo-relative files from this iter folder, in this order:

1. `server/maps.json` — 207903B, sha256 `b03be84a7970381cafc32f6d1d85d6ed72ca3e99b3e2367d8651121105f1f4b0`
2. `maps.js` — 160740B, sha256 `8fe9a0de860a9c1723006cd0475898e8ce1be14be8f78dc757a5a1770bcdb82f`
   (parent pushes via the paste method; the editor fill times out past ~120KB)
3. `README.md` — replace repo README with this handoff at integration.

Parent bump at integration (not in this slice): `VERSION` in `server/server.mjs`,
`server/package.json` version, `server/store-test.mjs` version asserts,
`server/burst-test.mjs` D11, and `server/railgun-test.mjs` D10 → **1.17.0**.
Then rerun suites as needed and live-prove each new map.

Freeze check: iter `maps.js`/`server/maps.json` sha256/bytes above were re-verified
unchanged after the builder's own test runs; the independent reviewer is instructed
to recompute prefix/validator/audits itself against the pristine baseline rather
than trust this log.
