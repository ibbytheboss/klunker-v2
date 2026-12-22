# Klunker v2 v1.15 MAPS EXPANSION VI — builder handoff (iter slice, do not ship as-is)

Scope: built only in `/home/user/files/klunker-v2-iter-v115/`. No repo edit, no push, no deploy.
VERSION left at 1.14.0 in `server/server.mjs` and `server/package.json` (parent bumps to 1.15.0 at integration).
This README replaces the staged v1.14 builder handoff entirely. Parent replaces the repo README at integration.

Staging note: the iter folder and Node were missing in this sandbox. Rebuilt from sha256-verified live main
(`ibbytheboss/klunker-v2` main tarball) and Node v22.14.0 installed to `/tmp/nodebin` (`PATH=/tmp/nodebin/bin:$PATH`).
Every staged file was hashed inside iter before editing. Two brief-hash disclosures below.

## Frozen deliverables

| file | bytes | sha256 |
|---|---:|---|
| `maps.js` | 121975 | `78b1be8735404b607369b0524c43b3b2a15169b10e6d9e0c5548ec8e5e48cd21` |
| `server/maps.json` | 162213 | `db3648f8c6f2d0161a99160ea95d0b738ae4cef7dfc11fdcf09fe2ab89dd2641` |

Maps files carry no version strings, so expected post-merge hashes equal the frozen hashes above.

## New maps (appended after the shipped 18, in this order)

1. **emberyard (EMBERYARD)** — smelter yard: NW furnace block (top 6) with a 12-tread south stair and roof stack, twin raised crucible platforms (top 2) west/east of centre with square-on stairs, a walled N-S slag channel and an E-W slag channel in the south, deco furnace stacks SE/SW/NE, ingot cover. Bounds x [-35,35], z [-30,30].
2. **harborline (HARBORLINE)** — quay and warehouses: full-width water lane across the north third with twin bridges and foam edge strips, raised quay deck strip, four crane pillars with arms over the water, warehouses SW (top 4) and SE (top 4) with square-on stairs, container stacks. Bounds x [-35,35], z [-29,29].
3. **sequoia (SEQUOIA)** — giant-trunk grove: NW terrace (top 1.5), SE terrace (top 2), low E terrace (top 1), NE canopy platform (top 3) and SW canopy platform (top 2) on trunk legs with stairs, seven giant trunks with canopies, fallen logs, rocks/ferns. Bounds x [-32,32], z [-33,33].

Pattern followed exactly from shipped builders (ashenvale/crossdock/pinecrest): helpers `bx/perimeter/stairs/graph/spawns`, min-corner boxes `{x,y,z,w,h,d,color,emissive?}`, spawns `{x,y,z,yaw}` via `spawns()` (`yaw = atan2(-x,-z)` toward centre), waypoints `{x,y,z,links}` via `graph(nodes, links)`, per-tread stair nodes on flight centrelines, square-on landings at stair tops.

Per-map stats:

| map | boxes | waypoints | links | spawns | spawn pairs |
|---|---:|---:|---:|---:|---:|
| emberyard | 71 | 40 | 47 | 8 | 64/64 |
| harborline | 71 | 39 | 44 | 8 | 64/64 |
| sequoia | 80 | 40 | 41 | 8 | 64/64 |

## Preservation proofs (recomputed on frozen bytes)

- `maps.js` diff vs v1.14 baseline (105388B): 2 hunks only — line 1 header and the `MAPS` export line, plus inserted builders before the export. Helpers, all 18 shipped builders and the validator are byte-identical.
- Reconstruction proof: removing the inserted block (from its `// ----` separator through the blank line before `export const MAPS`) and restoring baseline header + export reproduces the 105388B baseline byte-exactly (`8772f82de28b56643b56833035697c1d57f5bf5adaa843f3bf2cbb3b55f4f687`).
- First 18 entries deep-equal baseline in both `maps.js` MAPS and `server/maps.json`, same order: neonside, duneworks, foundry, frosthollow, overpass, canalworks, breakwater, skydeck, redmesa, quarry, solar, grain, bastion, tidemark, highfield, ashenvale, crossdock, pinecrest.
- All 21 maps deep-equal between `maps.js` MAPS and `server/maps.json`.
- `server/maps.json` textual append: `new[:len(baseline)-3] == baseline[:-3]` (baseline 141127B → new 162213B), built as `baseline[:-3]` + `,` + inner JSON of only the 3 new maps (outer brackets stripped) + `]}` + newline. Whole file equals `{"maps":<JSON.stringify(MAPS)>}\n` exactly (verified in Node).
- JavaScript geometry equals the audited generator geometry exactly (max numeric diff 0 on all three maps).

## Box-overlap and palette audits (canonical fields x,y,z,w,h,d,color,emissive)

- Full box-tuple overlap: **0 new-vs-prior (all 18) and 0 new-vs-new** for every new map.
- Geometry-only coincidences (same x,y,z,w,h,d, different color/emissive): **0** new-vs-prior, **0** new-vs-new, **0** within-map. (An early emberyard draft shared bastion corner-lamp geometry; lamps were shifted to (±33.5,±28.5) before freezing.)
- Palette sharing with prior maps: **0 shared colours and 0 shared emissives per new map** (fresh values, checked against the full prior 218-colour / 32-emissive sets). New-vs-new palette sharing also 0/0 for every pair. Palette sizes: emberyard 12 colours + 2 emissives, harborline 12 + 3, sequoia 12 + 2.

## Validation and audits (fix geometry, never weakened checks)

- `node --check maps.js` passes. Shipped `validateMaps`: **21/21 ok**, every map 64/64 spawn pairs, fully connected.
- Strict audits on the 3 new maps: strict inside-box **0**, exact-top unsupported **0** (every spawn/waypoint sits exactly on a box top), non-finite **0**, single-nearest-waypoint spawn BFS **64/64** per map.
- Chord-support audit (linear chord, validator tolerance 0.6 with 0.25 expansion, sampled every 0.1u): **0 failures** on all three new maps (emberyard 47 links, harborline 44, sequoia 41).
- Step-walk audit (terrain-following at 0.2u samples, step-up ≤0.65, drop ≤1.0, headroom, exact endpoint floors, both directions): **0 failures** on all three new maps. Calibration with identical methods on shipped maps: linear-chord failures on neonside/duneworks/frosthollow/overpass/tidemark/highfield/canalworks and step-walk directed failures on neonside/overpass, so the new maps are stricter than the shipped floor, not weaker.

Validator/geometry finds fixed during the build (no check was weakened): emberyard south ingot extended the union bounds past the perimeter wall; sequoia south waypoint sat in a trunk footprint; harborline bridge step boxes put nodes strictly inside boxes; sequoia east terrace was entered through its wall (added a west-face stair with tread nodes and rerouted links square-on); emberyard P2 cluster and sequoia east cluster were reconnected after chord reroutes.

## Whitelist grep evidence (no app/ui/server edit needed)

- `grep -n "emberyard\|harborline\|sequoia" app.js ui.js server/server.mjs` → **0 hits** (expected; ids are new).
- Data-driven paths confirmed: `app.js:75 map=MAPS.find(m=>m.id===id)||MAPS[0]`; `app.js:77 LIFT` defaults unknown ids to 1.2; `app.js:254 createUI(...,{maps:MAPS.map(m=>({id:m.id,name:m.name}))})` so lobby chips render from MAPS; `server/server.mjs:707` loads `maps.json` beside the server dynamically by id.
- No whitelist requiring the new ids was found, so no edit was made to those files (brief rule honoured).

## Unchanged files (byte-identical to staged v1.14.0, verified after test runs)

`server/server.mjs` 112405B `907579b9…c556`; `server/package.json` 945B `a8be7b95…db88f` (version 1.14.0); `server/railgun-test.mjs` 43398B `6ad58680…6ec`; `server/gun-test.mjs` 42461B `4b2581d78a6addd5c2e4eeeddc796c23b19e8a915a5dc936f982704a32ea85d1`; `app.js` 31745B `45df571d…dc7`; `ui.js` 43681B `b2570e7a…08020c`; `sim.js` + `server/sim.js` 42879B `162c277e…213`; `bots.js` + `server/bots.js` 31067B `76d57993…ec1`; `kgl.js` 52227B `3d8697fe815c93986035c239941d66ba34fbc6064dfe3269e9077aba5512c884`; `audio.js` 10711B `cc8c6a41…98f`; `server/infected-test.mjs` 47802B `98b97ac0…45e20`; `server/store-test.mjs` 15835B `24e74cdd…faef8` (asserts 1.14.0); `server/burst-test.mjs` 24445B `e555c09f…9783` (D11 asserts 1.14.0); `index.html` 661B `2bff74c1…c9bb`; plus ctf/hardpoint/progression/tint/weapon/domination/team/auth tests, all hash-verified unchanged. No `node_modules` or `package-lock` in iter (tests ran in `/tmp/klunker-test-v115` scratch with `npm install --omit=dev` there only).

Brief-hash disclosures: gun-test matches the parent-record corrected hash above (the brief's first-printed variant differs; sha256sum on live main governs). `kgl.js` live hash ends `…4812c884` (brief printed `…4812c884` variant `3d8697fe…cac6a`/`…c884` confusion — recomputed live bytes: `3d8697fe815c93986035c239941d66ba34fbc6064dfe3269e9077aba5512c884`, 52227B, used as-is, untouched).

## Test counts (all thirteen suites, frozen bytes, scratch copy)

railgun 39/39, gun 32/32, infected 47/47, burst 38/38, ctf 52/52, hardpoint 43/43, progression 29/29, tint 49/49, weapon 24/24, domination 39/39, teams 37/37 (`server/team-test.mjs` singular), store 32/32, auth 24/24. No flakes or reruns needed; every suite exited 0 at its exact expected count. Frozen `maps.js`/`server/maps.json` hashes were re-verified unchanged after the runs.

## Disclosed flaws / limits

- No live or browser proof in this slice by design (iter only, no deploy): playability rests on the shipped validator plus the stricter audits above. Parent still owes the usual post-merge live/browser proof per map.
- Harborline's water lane is a shallow walkable slab (top 0.12) by design — bots/players cross it at ground level; there is no swimming/fall mechanic in the shipped sim for it to violate.
- Sequoia canopy platforms are floating decks on leg boxes, matching shipped scaffold/perch patterns; headroom under them was included in the step-walk audit (0 failures).

## MUST-MERGE list (parent integration)

Copy exactly these frozen bytes (expected post-merge hashes = frozen hashes; no version strings in either file):

1. `server/maps.json` — 162213B, sha256 `db3648f8c6f2d0161a99160ea95d0b738ae4cef7dfc11fdcf09fe2ab89dd2641` (merge first)
2. `maps.js` — 121975B, sha256 `78b1be8735404b607369b0524c43b3b2a15169b10e6d9e0c5548ec8e5e48cd21`
3. `README.md` — this handoff (replace repo README at integration)

Parent bump at integration (not done here): VERSION in `server/server.mjs`, `server/package.json`, `server/store-test.mjs` asserts, `server/burst-test.mjs` D11 and `server/railgun-test.mjs` D10 → **1.15.0**.
