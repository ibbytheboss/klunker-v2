# Klunker v2 v1.14 MAPS EXPANSION V handoff (builder)

Parent: replace the repo README with this file at integration. Merge `server/maps.json` before/with `maps.js`, then bump VERSION/package/store/burst-D11/railgun-D10 to 1.14.0 (see Integration). No repo edit, push, or deploy was made by the builder; all work is in this iter folder only. VERSION in `server/server.mjs` and `server/package.json` stays at 1.13.0 here.

New maps, in order after the shipped 15 (neonside, duneworks, foundry, frosthollow, overpass, canalworks, breakwater, skydeck, redmesa, quarry, solar, grain, bastion, tidemark, highfield):

1. `ashenvale` (ASHENVALE) - ash-flat gully with ruined structures and a raised ridge: sunken trench (top 0.12) west of centre, ruined tower (top 5) NW with east-face stair, ruined chimney (top 4) SE with west-face stair, raised east ridge (top 3) with west-face, north-end and south-end stairs. Bounds x[-36,36], z[-32,32].
2. `crossdock` (CROSSDOCK) - perpendicular loading lanes and container crossroads: four dock platforms (top 1.5) facing the centre crossroads from W/E/N/S, each with a square-on 3-tread stair, a raised loading perch (top 3) NE with a south stair, container stacks lining the ring lanes. Bounds x[-36,36], z[-30,30].
3. `pinecrest` (PINECREST) - wooded hilltop terraces with cabins, fences and elevation: NW terrace (top 1.5) and SW terrace (top 1) with east-face stairs and face stairs down to the west lane, summit (top 3) north-centre with a south-face stair, two cabins with roof stairs, pine trees, fences and rocks. Bounds x[-34,34], z[-31,31].

## Frozen deliverables (MUST-MERGE)

| File | Bytes | sha256 |
|---|---|---|
| `maps.js` | 105388 | `8772f82de28b56643b56833035697c1d57f5bf5adaa843f3bf2cbb3b55f4f687` |
| `server/maps.json` | 141127 | `7a0be6ec904dd3e0a7209536d63b1421babf58249a08cd740a2c31aadb16a0df` |

Post-merge hashes equal these frozen hashes; the maps files carry no version strings. Copy only these three files (`maps.js`, `server/maps.json`, this `README.md`) — scratch `node_modules`/`package-lock` exist only in the builder's `/tmp` test copy and are not in this folder.

## Unchanged-verified (byte-identical to staged v1.13.0 / live main)

Staged baseline was rebuilt from live `ibbytheboss/klunker-v2` main (iter folder was absent in the builder sandbox) and every file below verified by sha256+bytes before editing, then re-verified after the test runs:

| File | Bytes | sha256 |
|---|---|---|
| `server/server.mjs` | 112405 | `2e94680824fadea688bc6e70b8435a6ec536e3138ad0acc87f2a7395165296c2` |
| `server/package.json` | 945 | `4202963b4a0853bbc3d21057b65cb53c71bb402634dab90042242f586efed977` (`"version": "1.13.0"`) |
| `server/railgun-test.mjs` | 43398 | `306ce4347a953056c49acba52f169869a92bb9d6e10ababc8203cf5b53ca69ec` |
| `server/gun-test.mjs` | 42461 | `4b2581d78a6addd5c2e4eeeddc796c23b19e8a915a5dc936f982704a32ea85d1` |
| `app.js` | 31745 | `45df571d22439c48812e00a2d0b72ad11d35a316fdc9bf6822d2e52c17956dc7` |
| `ui.js` | 43681 | `b2570e7a9dbf08c3a2ca13e9e10aa49487b29357beae6988200949c83a08020c` |
| `sim.js` and `server/sim.js` | 42879 each | `162c277e41687c840cc868b0b389751d590e82fa818313d9c00c6bf795307213` |
| `bots.js` and `server/bots.js` | 31067 each | `76d5799353098cf1684984a3416b6066d9fe1a255e61eee8f577bac2b0806ec1` |
| `kgl.js` | 52227 | `3d8697fe815c239941d66ba34fbc6064dfe3269e9077aba5512c884` |
| `audio.js` | 10711 | `cc8c6a417e0d35ec5fce6339bee8428d5608a6ca78f9a56a3d207560686aa98f` |
| `server/infected-test.mjs` | 47802 | `98b97ac06e7f0e95b99d42289d66c9a69bea85e9b464af86ad03ddfa81645e20` |
| `index.html` | 661 | `2bff74c1ba6167977867687e67c234a04e0a539f439794c31f938e9bf796c9bb` (identical to live main fetch) |

Baseline maps inputs: `maps.js` 87878B `5ff82daef1cd16e0f18c02bb9dcb21b9c0813c05beb49429edb52e4255c42b60`; `server/maps.json` 119818B `e2ed09116908b379e391c63afcfc612028f5f3569cb56aa9418be30e0f5c6ecb`. No existing test was edited; no other file was edited.

## Preservation proofs

- `maps.js`: only line 1 (header), the `export const MAPS [...]` line, and the three inserted builders (`buildAshenvale`, `buildCrossdock`, `buildPinecrest`, 374 lines incl. wrapping blanks) before the export changed. Shipped builders, `bx`/`perimeter`/`stairs`/`graph`/`spawns` helpers and the validator are byte-identical. Proof: removing the inserted block and restoring the baseline header/export reproduces the 87878B baseline byte-exactly (lines before the insertion point and after the export line are identical to baseline). First 15 `MAPS` entries deep-equal baseline in shipped order.
- `server/maps.json`: textual append only. Baseline tail is `]}\n` (3 bytes). New file = baseline minus `]}\n` + `,` + `JSON.stringify` of only the 3 new maps + `]}\n`. Proved: whole file equals `{"maps":<JSON.stringify(MAPS)>}\n` exactly, and `new[:len(baseline)-3] == baseline[:-3]` (shipped prefix byte-identical). First 15 parsed entries deep-equal baseline; all 18 parsed entries deep-equal `maps.js` `MAPS` (js-vs-json).

## Per-map stats and box-overlap audit

| Map | Boxes | Waypoints | Links | Spawns |
|---|---|---|---|---|
| ashenvale | 80 | 38 | 47 | 8 |
| crossdock | 73 | 35 | 39 | 8 |
| pinecrest | 76 | 36 | 39 | 8 |

Box tuple = `(x,y,z,w,h,d,color,emissive?)`.

- Full-tuple overlap new-vs-prior-15: **0**. New-vs-new (all 3 pairs): **0** full, **0** geometry-only. Within-map duplicate full tuples: 0 each.
- Geometry-only coincidences new-vs-prior-15: **14** (same geometry, different colour/emissive), disclosed exactly: ashenvale ground slab `[-36,-1,-32,72,1,64]` vs frosthollow; crossdock ground slab `[-36,-1,-30,72,1,60]` vs redmesa/solar; crossdock perimeter `[-36,0,-30,72,5,1]`, `[-36,0,29,72,5,1]`, `[-36,0,-30,1,5,60]`, `[35,0,-30,1,5,60]` vs solar; crossdock lamp poles/heads `[-34,0,-28,0.25,3,0.25]`, `[-34.15,3,-28.15,0.55,0.25,0.55]`, `[34,0,-28,0.25,3,0.25]`, `[33.85,3,-28.15,0.55,0.25,0.55]`, `[34,0,28,0.25,3,0.25]`, `[33.85,3,27.85,0.55,0.25,0.55]`, `[-34,0,28,0.25,3,0.25]`, `[-34.15,3,27.85,0.55,0.25,0.55]` vs solar (two also vs skydeck). These are generic slab/perimeter/lamp pieces recoloured.
- Palette sharing with prior 15: **0 colours** on each new map (ashenvale 11 colours, crossdock 10, pinecrest 15; five initially-colliding colours were swapped for fresh values before freezing: ridge `0x776652`, crossdock lamp `0xffbf69`, pinecrest sign `0xffa63e`, fence `0x77583c`, lamp `0xffe08a`).

## Validation and audits (geometry fixed, checks never weakened)

- `node --check maps.js` passes. Existing `validateMaps`: **18/18**, every map 64/64 spawn pairs, connected. New maps: ashenvale 80b/38wp/47l, crossdock 73b/35wp/39l, pinecrest 76b/36wp/39l.
- Chord-support audit (flat-link air-gap sampling every 0.2u): **0 gap samples** on all three new maps. Roof/deck seams that first failed (ashenvale tower, chimney and ridge-west landings) were fixed with landing slabs square-on at the top tread, mirroring the Overpass lesson.
- Step-walk audit (terrain-follow, every link both directions, samples every 0.2u, step-up <= 0.65, drop <= 1.0, headroom checked): **0 failures** on all three new maps. All rises are 0.5 per tread; tread nodes sit on tread centres.
- Strict audits: inside-box **0** (strict containment; points exactly on a tread top count as support), exact-top unsupported **0**, finite numbers only (**0** NaN/null) across boxes, waypoints and spawns (incl. yaw). Spawns/waypoints not inside boxes. Single-nearest-waypoint BFS (both 3D-nearest and XZ+height-gated): **64/64** on each new map.

## Whitelist-grep evidence (no app/ui/server edit needed)

- No occurrence of `ashenvale`, `crossdock`, or `pinecrest` in `app.js`, `ui.js`, `server/server.mjs`, or `index.html`.
- `app.js:74-77`: `loadMap(id)` uses `MAPS.find(m=>m.id===id)||MAPS[0]`; `LIFT` table defaults unknown ids to 1.2. `app.js:254`: lobby receives `MAPS.map(m=>({id:m.id,name:m.name}))`.
- `ui.js:152,220`: chips render from the `options.maps` array passed to `createUI`; `DEFAULT_MAPS` (ui.js:15) is fallback-only.
- `server/server.mjs:705-721`: server builds its map table dynamically from `maps.json` (`MAPS.set(m.id, m)`) with a depot fallback for unknown ids; no id whitelist. Maps are data-driven, so no whitelist needs the new ids and none was edited.

## Test counts (all 13 suites, frozen bytes, scratch copy with `ws` installed only in scratch)

Run in `/tmp/test114` (copy of this iter folder) with Node v22.14.0; iter re-hashed after runs and unchanged.

| Suite | Expected | Result |
|---|---|---|
| railgun | 39 | 39 passed, 0 failed |
| gun | 32 | 32 passed, 0 failed |
| infected | 47 | 47 passed, 0 failed |
| burst | 38 | 38 passed, 0 failed |
| ctf | 52 | 52 passed, 0 failed |
| hardpoint | 43 | 43 passed, 0 failed |
| progression | 29 | 29 passed, 0 failed |
| tint | 49 | 49 passed, 0 failed |
| weapon | 24 | 24 passed, 0 failed |
| domination | 39 | 39 passed, 0 failed (see flaw note) |
| teams (`team-test.mjs`) | 37 | 37 passed, 0 failed |
| store | 32 | 32 passed, 0 failed |
| auth | 24 | 24 passed, 0 failed |

## Disclosed flaws and notes (honest)

- Domination first batched run failed only F2 (friendly shots fired, ammo/LOS timing) at 38/39; rerun alone twice on identical bytes passed 39/39 both times (F2 ammo 30->29 and 30->28, clearShots=2). Treated as a lone timing flake and reported with both results; no code was changed for it.
- Geometry-only box coincidences (14, listed above) are generic ground/perimeter/lamp pieces with fresh colours; full-tuple overlap is zero and palettes are fully disjoint.
- No live/browser proof, push, or deploy is claimed by this slice; that is the parent's integration step (tester-owned hits and browser joins).

## Integration (parent)

1. Copy `server/maps.json` (141127B `7a0be6ec...`) to the repo first/with `maps.js` (105388B `8772f82d...`), then this README.
2. Bump to 1.14.0: `VERSION` in `server/server.mjs`, `server/package.json` version, `store-test.mjs` version asserts, burst-test D11, railgun-test D10 (all currently assert 1.13.0 in the frozen iter bytes above).
3. Rerun suites on integrated bytes and prove each new map online (browser `__klunkerV2.map.id` plus a tester-owned hit), as with prior expansions.
