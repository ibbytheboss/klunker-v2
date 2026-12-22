# Klunker v2 — v1.16 MAPS EXPANSION VII handoff (builder slice, parent merges)

Parent brief: add exactly 3 maps after the shipped 21, in order **canyonworks, lockyard, windspire** (id `windspire`, display name `WINDSPIRE` per parent correction 2026-12-22). Work only in this iter folder; no repo edit, push or deploy. VERSION stays **1.15.0** here; parent bumps to 1.16.0 at integration.

## MUST-MERGE (frozen bytes; post-merge hashes = these hashes)

| file | bytes | sha256 |
|---|---:|---|
| maps.js | 139929 | 0009adc76db79ddd0ea2802895d3d72b5fd47945c48eb7721529dd7c955ef81b |
| server/maps.json | 185032 | 50f4325bdc2221e7d42b2c5f19be0549514eb779179082a87c90bf632955cb9e |
| README.md | (this file) | recompute at freeze; parent replaces repo README with it |

Merge order: `server/maps.json` before/with `maps.js`, then README. Maps files carry no version strings, so post-merge hashes equal the frozen hashes above. Parent bump at integration: VERSION in `server/server.mjs`, `server/package.json`, `server/store-test.mjs`, `server/burst-test.mjs` D11, `server/railgun-test.mjs` D10 → **1.16.0**.

## The three maps

| map | boxes | waypoints | links | spawns | character |
|---|---:|---:|---:|---:|---|
| canyonworks | 83 | 40 | 40 | 8 | Desert canyon gully: west mesa (top 2) + east mesa (top 3) with square-on stairs, north plateau (top 1), mid-canyon bridge deck (top 2.5) with 5-tread stairs both ends and rock piers, rockfall slabs/boulders. Bounds x[-36,36] z[-31,31]. |
| lockyard | 91 | 40 | 42 | 8 | Canal lock yard: central canal strip with side walls + towpaths, two deck bridges (top 1) with square-on 2-tread end stairs, raised W/E lock chambers (top 2, water inset) with perpendicular stairs, N/S sluice gate frames, two gatehouses (top 3) with stairs, barrels. Bounds x[-35,35] z[-29,29]. |
| windspire | 73 | 39 | 39 | 8 | Hilltop wind spires: NW terrace (top 1.5) + SE terrace (top 2) with perpendicular stairs, central stone spire platform (top 3) with 6-tread square-on stairs + same-top slab, NE tower deck (top 4) with 8-tread stairs meeting its south edge, stone walls, hay bales, rocks. Bounds x[-33,33] z[-30,30]. |

Order in MAPS (and maps.json) is exactly the shipped 21 followed by canyonworks, lockyard, windspire. Spawn yaw uses the shipped `spawns()` helper (`yaw=atan2(-x,-z)` toward centre); boxes are min-corner `{x,y,z,w,h,d,color,emissive?}`; waypoints use `graph(nodes,links)` with an explicit symmetric edge list, tread-centre nodes generated from flight metadata.

## Preservation proofs (recomputed by builder; reviewer should recompute)

- **Staged verify before editing:** iter folder was missing in sandbox; rebuilt from sha256-verified live `ibbytheboss/klunker-v2` main tarball. All 16 staged files matched the brief's hashes/sizes exactly (maps.js 121975B 78b1be87…, maps.json 162213B db3648f8…, server.mjs 112405B 4137f959…, package.json 945B b31a9abe… version 1.15.0, app.js 31745B 45df571d…, ui.js 43681B b2570e7a…, sim.js/bots.js pairs, kgl.js 52227B 3d8697fe…, audio.js, index.html, railgun/gun/infected/store/burst tests). Node v22.14.0 installed to /tmp/nodebin.
- **maps.js:** only line 1 header (`twenty-one…18 shipped + 3 expansion VI` → `twenty-four…21 shipped + 3 expansion VII`), the MAPS export line (appended the 3 builders), and 3 inserted builders before the export changed. Shipped builders, helpers `bx/perimeter/stairs/graph/spawns` and the validator are byte-identical. **Reconstruction proof:** removing the inserted block (starting at the blank line before `buildCanyonworks`) and restoring header/export reproduces the 121975B baseline byte-exactly (builder-verified `recon==baseline True`).
- **server/maps.json:** textual append only. New file = baseline[:-3] (strip `]}` + newline) + `,` + inner of `JSON.stringify(newMaps)` (outer brackets stripped) + `]}` + newline. Shipped prefix byte-identical (`new[:len(baseline)-3]==baseline[:-3]`); whole file equals `{"maps":<JSON.stringify(MAPS)>}\n` exactly (builder-verified).
- **Deep-equal:** first 21 maps deep-equal baseline in both files; all 24 deep-equal between maps.js MAPS and server/maps.json (builder-verified via JSON.stringify equality per map).
- **Unchanged-verified (byte-identical to staged):** app.js, ui.js, sim.js, server/sim.js, bots.js, server/bots.js, kgl.js, audio.js, index.html, server/server.mjs (VERSION still `klunker-v2-server/1.15.0`), server/package.json (version 1.15.0), and every existing test (railgun, gun, infected, burst, ctf, hardpoint, progression, tint, weapon, domination, team, store, auth). No node_modules/package-lock in iter (tests ran in /tmp scratch).

## Box-overlap & palette audit (against pristine 21-map baseline, disjoint sets)

Tuple = `(x,y,z,w,h,d,color,emissive?)`.

- **Full-tuple overlap new-vs-prior: 0. New-vs-new: 0.**
- **Geometry-only (same geometry, different color/emissive) new-vs-prior: 5**, all lockyard ground/perimeter shared with harborline (same 70x58 bounds): `[-35,-1,-29,70,1,58]`, `[-35,0,-29,70,5,1]`, `[-35,0,28,70,5,1]`, `[-35,0,-29,1,5,58]`, `[34,0,-29,1,5,58]` — lockyard colors 0x5f7263/0x3d4a42 vs harborline's. Canyonworks 0, windspire 0. **New-vs-new geometry-only: 0.**
- **Palette sharing with prior (293 prior colours): canyonworks 0/15, lockyard 0/17, windspire 0/16** (fresh values; windspire DECK/ROCK/LAMP adjusted to 0xa67c52/0x909684/0xffdc8a to reach 0).

## Validation & audits (builder runs on frozen bytes)

- `node --check maps.js` OK. `validateMaps` **24/24, 64/64 spawn pairs every map**, no errors/warnings. Per-map: canyonworks 83b/40wp/40l, lockyard 91b/40wp/42l, windspire 73b/39wp/39l, 8 spawns each.
- **Chord-support** (floor top within 0.6 of chord point, highest-top sampling): **0 unsupported** at 0.2u and 0.1u on all three (canyon 0/1716 & 0/3369; lockyard 0/1950 & 0/3832; windspire 0/2022 & 0/3992).
- **Step-walk** (terrain-follow both directions, step-up ≤0.65, drop ≤1.0): **0 fails** at 0.2u and 0.1u (canyon 0/40, lockyard 0/42, windspire 0/39 links).
- **Strict:** inside-box (literal, on-top = support) **0**; exact-top unsupported **0**; non-finite **0** on all three. Single-nearest-waypoint BFS (3D and XZ) **64/64** on all three.
- **Capsule clearance (disclosed, builder-measured):** tread-adjacent waypoints sit 0.28–0.42u from the neighbouring higher tread (canyon 14 flags, lockyard 4, windspire 6) — the same centreline pattern as shipped tread nodes; sim capsule resolution may nudge a bot spawned exactly on those treads. Flagged honestly; centreline audits above are clean. No bot-drive claim is made.

## Whitelist grep (no app/ui/server edit needed)

`grep canyonworks|lockyard|windspire app.js ui.js server/server.mjs` → **0 hits** (expected). Data-driven paths: `app.js:75 MAPS.find(...)||MAPS[0]`, `app.js:77 LIFT … ||1.2` default, `app.js:254 maps:MAPS.map({id,name})` into createUI, `ui.js` uses `options.maps` when passed (DEFAULT_MAPS is fallback-only), `server.mjs:707` loads `maps.json` dynamically by id. No whitelist needs the new ids; nothing outside maps.js/maps.json was edited.

## Test suites (scratch copy with frozen maps + ws installed in scratch only; exact counts, first runs)

railgun **39/39**, gun **32/32**, infected **47/47**, burst **38/38**, ctf **52/52**, hardpoint **43/43**, progression **29/29**, tint **49/49**, weapon **24/24**, domination **39/39**, teams (team-test.mjs) **37/37**, store **32/32**, auth **24/24**. No flakes, no reruns needed; no test edited. Iter hashes re-verified unchanged after runs (same table above).

## Disclosed flaws / limits

- Lockyard shares its ground+perimeter geometry with harborline (5 geometry-only boxes above) because both use the same 70x58 bounds; colours differ and full-tuple overlap is 0. All other geometry is original, not cloned.
- Capsule-clearance flags on tread nodes (above) — centreline-clean but within capsule radius of adjacent treads, as on shipped maps; eyeball in live play.
- No live/browser proof in this slice (builder-only, per brief): parent proves deployed hits + browser joins at integration. No FPS/superiority claim.

## Parent integration checklist

1. Copy `server/maps.json` then `maps.js` (frozen hashes above), then this README.
2. Bump VERSION/package/store-test/burst-D11/railgun-D10 to 1.16.0.
3. Rerun suites, verify GitHub/Pages/Render convergence, prove tester hits + browser joins on canyonworks/lockyard/windspire.
