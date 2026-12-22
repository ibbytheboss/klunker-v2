// Klunker.io UI — fresh vanilla ES module. No framework, no external assets.
const CLASSES = [
  { id: 'rifleman', name: 'RIFLEMAN', weapon: 'Assault Rifle', role: 'All-rounder for mid-range fights', stats: { DMG: 62, RNG: 70, ROF: 55, MOB: 60 } },
  { id: 'sniper', name: 'SNIPER', weapon: 'Bolt-Action', role: 'One-shot long-range picks', stats: { DMG: 98, RNG: 100, ROF: 18, MOB: 42 } },
  { id: 'smgrunner', name: 'SMG RUNNER', weapon: 'Compact SMG', role: 'Run-and-gun close rush', stats: { DMG: 45, RNG: 35, ROF: 90, MOB: 88 } },
  { id: 'breacher', name: 'BREACHER', weapon: 'Pump Shotgun', role: 'Door-clearing room sweeper', stats: { DMG: 92, RNG: 22, ROF: 28, MOB: 58 } },
  { id: 'sidearm', name: 'SIDEARM', weapon: 'Sidearm Pistol', role: 'Fast backup, never caught empty', stats: { DMG: 70, RNG: 45, ROF: 65, MOB: 95 } },
  { id: 'support', name: 'SUPPORT', weapon: 'Suppression LMG', role: 'Sustained fire that holds lanes and locks down space', stats: { DMG: 58, RNG: 72, ROF: 52, MOB: 50 } },
  { id: 'warden', name: 'WARDEN', weapon: 'Triad Burst Rifle', role: 'Three-round bursts win mid-range duels', stats: { DMG: 78, RNG: 76, ROF: 48, MOB: 64 } },
  { id: 'lancer', name: 'LANCER', weapon: 'RAILGUN', role: 'Glass cannon: 70-damage rail shots at any range', stats: { DMG: 88, RNG: 98, ROF: 18, MOB: 92 } },
];
// Canonical tint palette (index 0 = default look). Keep this array IDENTICAL in ui.js, app.js and server/server.mjs — server/tint-test.mjs proves the three copies match. Clients send only an index here, never raw RGB.
const TINT_PALETTE = [0x5a6b4a, 0xe05545, 0x3f8fe0, 0x51b06a, 0xe0a93f, 0x9a6ae0, 0x3fc9b8, 0xd96aa8];
const TINT_NAMES = ['Default', 'Ember', 'Azure', 'Verdant', 'Solar', 'Violet', 'Lagoon', 'Magenta'];
const DEFAULT_MAPS = [
  { id: 'neonside', name: 'NEONSIDE' },
  { id: 'duneworks', name: 'DUNEWORKS' },
  { id: 'foundry', name: 'FOUNDRY' },
];
const CSS = `
.kl-root{position:relative;width:100%;height:100%;overflow:hidden;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#eaf7ff;background:transparent}
.kl-root *{box-sizing:border-box}
.kl-hidden{display:none!important}
.kl-glass{background:rgba(10,14,22,.55);border:1px solid rgba(34,211,238,.28);border-radius:14px;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 8px 32px rgba(0,0,0,.45)}
.kl-lobby{position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:22px;background:radial-gradient(900px 500px at 20% 0%,rgba(34,211,238,.18),transparent 60%),radial-gradient(900px 500px at 85% 100%,rgba(255,0,255,.16),transparent 60%),rgba(4,6,12,.55)}
.kl-panel{width:min(1060px,96vw);margin:auto 0;padding:26px 28px 24px;text-align:center}
.kl-title{margin:0;font-size:58px;font-weight:900;letter-spacing:.14em;line-height:1;background:linear-gradient(92deg,#22d3ee 10%,#7dd3fc 45%,#f0f 95%);-webkit-background-clip:text;background-clip:text;color:transparent;text-shadow:0 0 32px rgba(34,211,238,.25)}
.kl-tag{margin:6px 0 18px;color:#9fc6d8;font-size:12px;letter-spacing:.34em;text-transform:uppercase}
.kl-name-row{display:flex;justify-content:center;margin-bottom:16px}
.kl-name{width:280px;padding:10px 14px;font-size:16px;font-weight:700;text-align:center;color:#fff;background:rgba(255,255,255,.07);border:1px solid rgba(34,211,238,.4);border-radius:10px;outline:none}
.kl-name:focus{border-color:#22d3ee;box-shadow:0 0 0 3px rgba(34,211,238,.25)}
.kl-auth-row{display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap;margin-top:10px}
.kl-pass{width:170px;padding:9px 12px;font-size:14px;font-weight:600;text-align:center;color:#fff;background:rgba(255,255,255,.07);border:1px solid rgba(34,211,238,.4);border-radius:10px;outline:none}
.kl-pass:focus{border-color:#22d3ee;box-shadow:0 0 0 3px rgba(34,211,238,.25)}
.kl-auth-btn{padding:9px 16px;font-size:12px;font-weight:800;letter-spacing:.08em;color:#cfeef8;cursor:pointer;background:rgba(255,255,255,.06);border:1px solid rgba(34,211,238,.3);border-radius:99px;transition:all .12s}
.kl-auth-btn:hover{border-color:#22d3ee;color:#fff}
.kl-auth-status{font-size:12px;font-weight:700;color:#8fd8ea;min-width:120px;text-align:left}
.kl-auth-status.kl-auth-err{color:#fda4af}
.kl-sec{margin:14px 0 8px;font-size:11px;font-weight:800;letter-spacing:.3em;color:#8fd8ea;text-transform:uppercase}
.kl-cards{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.kl-card{width:172px;padding:12px 12px 10px;text-align:left;cursor:pointer;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.14);border-radius:14px;transition:transform .12s,border-color .12s,box-shadow .12s;outline:none}
.kl-card:hover{transform:translateY(-2px);border-color:rgba(34,211,238,.6)}
.kl-card.kl-selected{border-color:#22d3ee;box-shadow:0 0 0 2px rgba(34,211,238,.5),0 0 22px rgba(34,211,238,.35);background:linear-gradient(160deg,rgba(34,211,238,.18),rgba(255,0,255,.10))}
.kl-card:focus-visible{box-shadow:0 0 0 2px #f0f}
.kl-card-name{font-size:16px;font-weight:900;letter-spacing:.06em}
.kl-card-weap{font-size:11px;font-weight:700;color:#f0f;text-transform:uppercase;letter-spacing:.08em}
.kl-card-role{margin:5px 0 8px;font-size:11px;line-height:1.35;color:#b9d6e2;min-height:29px}
.kl-stat{display:flex;align-items:center;gap:6px;margin:3px 0;font-size:9px;font-weight:800;color:#8fb8c9}
.kl-stat b{width:24px}
.kl-bar{flex:1;height:6px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden}
.kl-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#22d3ee,#f0f)}
.kl-stat span{width:22px;text-align:right;color:#eaf7ff}
.kl-chips,.kl-seg{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
.kl-swatches{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.kl-swatch{width:34px;height:34px;border-radius:50%;cursor:pointer;border:2px solid rgba(255,255,255,.25);transition:transform .12s,border-color .12s,box-shadow .12s;outline:none;padding:0}
.kl-swatch:hover{transform:scale(1.12)}
.kl-swatch.kl-selected{border-color:#fff;box-shadow:0 0 0 2px rgba(34,211,238,.7),0 0 18px rgba(34,211,238,.5)}
.kl-swatch:focus-visible{box-shadow:0 0 0 2px #f0f}
.kl-tdot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:7px;border:1px solid rgba(255,255,255,.5);vertical-align:-1px}
.kl-chip,.kl-seg-btn{padding:8px 16px;font-size:12px;font-weight:800;letter-spacing:.1em;color:#cfeef8;cursor:pointer;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.16);border-radius:99px;transition:all .12s}
.kl-chip.kl-selected,.kl-seg-btn.kl-selected{background:linear-gradient(90deg,#0891b2,#c026d3);border-color:transparent;color:#fff;box-shadow:0 0 16px rgba(34,211,238,.45)}
.kl-settings{display:flex;gap:22px;justify-content:center;flex-wrap:wrap;margin-top:4px}
.kl-set{display:flex;flex-direction:column;gap:5px;min-width:170px;text-align:left;font-size:11px;font-weight:800;letter-spacing:.12em;color:#8fd8ea;text-transform:uppercase}
.kl-set output{color:#fff;font-size:12px}
.kl-root input[type=range]{width:170px;accent-color:#22d3ee;cursor:pointer}
.kl-quality{padding:7px 10px;font-weight:800;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(34,211,238,.4);border-radius:10px;outline:none}
.kl-play{margin-top:20px;padding:15px 72px;font-size:22px;font-weight:900;letter-spacing:.22em;color:#fff;cursor:pointer;border:0;border-radius:14px;background:linear-gradient(92deg,#06b6d4,#d946ef);box-shadow:0 6px 28px rgba(217,70,239,.45);transition:transform .12s,box-shadow .12s}
.kl-play:hover{transform:scale(1.04);box-shadow:0 8px 36px rgba(34,211,238,.6)}
.kl-hud{position:absolute;inset:0;pointer-events:none}
.kl-bottom-left{position:absolute;left:20px;bottom:20px;width:250px;padding:12px 14px}
.kl-hp-row{display:flex;justify-content:space-between;align-items:baseline;font-size:11px;font-weight:800;letter-spacing:.2em;color:#8fd8ea}
.kl-hp-num{font-size:22px;color:#fff;letter-spacing:0}
.kl-hp-bar{height:12px;margin-top:7px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden;border:1px solid rgba(255,255,255,.14)}
.kl-hp-fill{height:100%;width:100%;border-radius:99px;background:linear-gradient(90deg,#22d3ee,#34d399);transition:width .15s}
.kl-hp-fill.kl-low{background:linear-gradient(90deg,#ef4444,#f97316)}
.kl-is-lowhp .kl-hp-bar{animation:kl-pulse .7s infinite}
@keyframes kl-pulse{50%{box-shadow:0 0 16px rgba(239,68,68,.9)}}
.kl-bottom-right{position:absolute;right:20px;bottom:20px;padding:10px 16px 12px;text-align:right}
.kl-weapon{font-size:12px;font-weight:800;letter-spacing:.18em;color:#f0abfc;text-transform:uppercase}
.kl-ammo{font-size:46px;font-weight:900;line-height:1.05;text-shadow:0 2px 12px rgba(0,0,0,.6)}
.kl-ammo small{font-size:19px;font-weight:700;color:#9fc6d8}
.kl-reload{font-size:11px;font-weight:900;letter-spacing:.3em;color:#fbbf24;animation:kl-blink .5s infinite}
@keyframes kl-blink{50%{opacity:.25}}
.kl-crosshair{position:absolute;left:50%;top:50%;width:0;height:0;--spread:14px}
.kl-ch{position:absolute;background:#fff;box-shadow:0 0 4px rgba(0,0,0,.9),0 0 2px #22d3ee}
.kl-ch-t{width:2px;height:10px;left:-1px;bottom:var(--spread)}
.kl-ch-b{width:2px;height:10px;left:-1px;top:var(--spread)}
.kl-ch-l{width:10px;height:2px;top:-1px;right:var(--spread)}
.kl-ch-r{width:10px;height:2px;top:-1px;left:var(--spread)}
.kl-ch-dot{width:3px;height:3px;border-radius:50%;left:-1.5px;top:-1.5px}
.kl-hitmarker{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;opacity:0;pointer-events:none}
.kl-hitmarker i{position:absolute;left:3px;top:12px;width:20px;height:2.5px;border-radius:2px;background:#fff;box-shadow:0 0 6px rgba(0,0,0,.7)}
.kl-hitmarker i:first-child{transform:rotate(45deg)}
.kl-hitmarker i:last-child{transform:rotate(-45deg)}
.kl-hitmarker.kl-show{opacity:1;animation:kl-hm .13s ease-out}
.kl-hitmarker.kl-hm-head i{background:#fbbf24}
.kl-hitmarker.kl-hm-kill i{background:#ef4444}
@keyframes kl-hm{0%{transform:scale(1.5)}100%{transform:scale(.95)}}
.kl-killfeed{position:absolute;top:16px;right:16px;display:flex;flex-direction:column;gap:6px;align-items:flex-end}
.kl-kf-line{display:flex;gap:8px;align-items:center;padding:7px 12px;font-size:12px;font-weight:800;background:rgba(10,14,22,.62);border:1px solid rgba(255,255,255,.14);border-radius:10px;backdrop-filter:blur(10px);animation:kl-slide .22s ease-out}
.kl-kf-line.kl-leaving{opacity:0;transition:opacity .3s}
@keyframes kl-slide{from{transform:translateX(40px);opacity:0}}
.kl-kf-k{color:#67e8f9}.kl-kf-k.kl-t1{color:#f0abfc}.kl-kf-v{color:#fda4af}.kl-kf-v.kl-t0{color:#67e8f9}.kl-kf-v.kl-t1{color:#f0abfc}
.kl-kf-w{color:#fbbf24;font-size:11px;letter-spacing:.05em}
.kl-minimap{position:absolute;top:16px;left:16px;padding:6px}
.kl-minimap canvas{display:block;border-radius:9px;background:#070b12}
.kl-vignette{position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,transparent 52%,rgba(220,20,40,.55) 100%)}
.kl-dom{position:absolute;top:16px;left:196px;padding:7px 10px;display:flex;gap:10px;align-items:center;font:700 12px system-ui;color:#cbd5e1}
.kl-dom b.r{color:#f87171}.kl-dom b.b{color:#38bdf8}.kl-dom.winner{outline:2px solid #fff}
.kl-scoreboard{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(520px,92vw);max-height:80vh;overflow:auto;padding:18px 20px;pointer-events:none}
.kl-sb-title{text-align:center;font-weight:900;letter-spacing:.28em;font-size:15px;margin-bottom:10px;color:#67e8f9}
.kl-sb-team{margin:10px 0 5px;font-size:11px;font-weight:900;letter-spacing:.24em;color:#f0abfc}
.kl-sb-team.kl-t0{color:#67e8f9}
.kl-sb-head,.kl-sb-row{display:grid;grid-template-columns:1fr 70px 70px 60px;gap:8px;padding:6px 10px;font-size:13px;border-radius:8px}
.kl-sb-head{font-size:10px;font-weight:800;letter-spacing:.18em;color:#8fb8c9}
.kl-sb-row:nth-child(even){background:rgba(255,255,255,.05)}
.kl-sb-row.kl-self{background:linear-gradient(90deg,rgba(34,211,238,.28),rgba(255,0,255,.20));font-weight:900;color:#fff}
.kl-sb-row span:nth-child(2),.kl-sb-row span:nth-child(3),.kl-sb-row span:nth-child(4),.kl-sb-head span:nth-child(2),.kl-sb-head span:nth-child(3),.kl-sb-head span:nth-child(4){text-align:right}
.kl-respawn{position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);text-align:center;padding:22px 44px}
.kl-respawn b{display:block;font-size:34px;font-weight:900;letter-spacing:.14em;background:linear-gradient(90deg,#22d3ee,#f0f);-webkit-background-clip:text;background-clip:text;color:transparent}
.kl-respawn span{font-size:15px;font-weight:800;color:#fecdd3;letter-spacing:.2em}
.kl-announce{position:absolute;left:50%;top:24%;transform:translateX(-50%);text-align:center;opacity:0;transition:opacity .2s;pointer-events:none}
.kl-announce.kl-show{opacity:1}
.kl-announce b{display:block;font-size:38px;font-weight:900;letter-spacing:.12em;color:#fff;text-shadow:0 0 18px rgba(34,211,238,.8),0 2px 8px rgba(0,0,0,.7)}
.kl-announce span{font-size:14px;font-weight:700;letter-spacing:.24em;color:#f0abfc;text-transform:uppercase}
.kl-is-dead .kl-fade-dead{opacity:0!important}
`;
let liveCount = 0;
function defaultConfig(options) {
  const maps = (options && Array.isArray(options.maps) && options.maps.length) ? options.maps : DEFAULT_MAPS;
  let savedToken = null; try { savedToken = (typeof localStorage !== 'undefined' ? localStorage.getItem('klunker.token') : null); } catch (_) {}
  return { playerName: 'Player', classId: 'rifleman', mapId: maps[0].id, mode: 'ffa', tint: 0, token: savedToken, settings: { sens: 1.0, fov: 100, volume: 80, quality: 'HIGH' } };
}
function makeStub(options) {
  const noop = () => {};
  return { showLobby: noop, showHUD: noop, hideHUD: noop, update: noop, onKillfeed: noop, showHitmarker: noop, setDamage: noop, setRespawn: noop, setScoreboard: noop, getConfig: () => defaultConfig(options), destroy: noop };
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function normTeam(t) { return (t === 1 || t === '1' || t === 'red') ? 1 : (t === 0 || t === '0' || t === 'blue') ? 0 : null; }

export function createUI(root, onPlay, options = {}) {
  if (typeof document === 'undefined' || !root) return makeStub(options);
  liveCount++;
  if (!document.getElementById('klunker-ui-style')) {
    const st = document.createElement('style');
    st.id = 'klunker-ui-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  root.classList.add('kl-root');
  const maps = (Array.isArray(options.maps) && options.maps.length) ? options.maps : DEFAULT_MAPS;
  let selectedClass = 'rifleman', selectedMap = maps[0].id, mode = 'ffa', selectedTint = 0;
  try { const ti = Number((typeof localStorage !== 'undefined' ? localStorage.getItem('klunker.tint') : null)); if (Number.isInteger(ti) && ti >= 0 && ti < TINT_PALETTE.length) selectedTint = ti; } catch (_) {}
  let destroyed = false, hudVisible = false, sbVisible = false;
  let lastPlayers = null, teamMode = null, lastCtf = null, lastCtfTeam = null, lastInf = null, myInf = false, lastGun = null, myGunStage = 0, selfName = '', dmg = 0, lowAlpha = 0, maxHealth = 100;
  let lastT = Date.now(), annTimer = null, annKey = '', hmTimer = null, respawnVal = null;

  const lobby = document.createElement('div');
  lobby.className = 'kl-lobby';
  lobby.innerHTML = `<div class="kl-panel kl-glass">
    <h1 class="kl-title">KLUNKER</h1><p class="kl-tag">Neon arena &middot; pick your fighter</p>
    <div class="kl-name-row"><input class="kl-name" maxlength="16" value="Player" aria-label="Player name" /></div>
    <div class="kl-auth-row"><input class="kl-pass" type="password" maxlength="72" placeholder="Password (optional)" aria-label="Password" autocomplete="current-password" /><button type="button" class="kl-auth-btn" data-auth="login">SIGN IN</button><button type="button" class="kl-auth-btn" data-auth="register">REGISTER</button><span class="kl-auth-status" aria-live="polite"></span></div>
    <div class="kl-sec">Class</div><div class="kl-cards" role="radiogroup" aria-label="Class"></div>
    <div class="kl-sec">Loadout Tint</div><div class="kl-swatches" role="radiogroup" aria-label="Soldier tint"></div>
    <div class="kl-sec">Map</div><div class="kl-chips" role="radiogroup" aria-label="Map"></div>
    <div class="kl-sec">Mode</div><div class="kl-seg" role="group" aria-label="Mode">
      <button type="button" class="kl-seg-btn kl-selected" data-mode="ffa" aria-pressed="true">FFA</button>
      <button type="button" class="kl-seg-btn" data-mode="teams" aria-pressed="false">TEAMS</button>
      <button type="button" class="kl-seg-btn" data-mode="domination" aria-pressed="false">DOMINATION</button>
      <button type="button" class="kl-seg-btn" data-mode="hardpoint" aria-pressed="false">HARDPOINT</button>
      <button type="button" class="kl-seg-btn" data-mode="ctf" aria-pressed="false">CAPTURE THE FLAG</button>
      <button type="button" class="kl-seg-btn" data-mode="infected" aria-pressed="false">INFECTION</button>
      <button type="button" class="kl-seg-btn" data-mode="gun" aria-pressed="false">GUN GAME</button></div>
    <div class="kl-sec">Settings</div><div class="kl-settings">
      <label class="kl-set">Sensitivity <span><output class="kl-sens-val">1.0</output></span><input type="range" class="kl-sens" min="0.1" max="5" step="0.1" value="1.0"></label>
      <label class="kl-set">FOV <span><output class="kl-fov-val">100</output></span><input type="range" class="kl-fov" min="60" max="120" step="1" value="100"></label>
      <label class="kl-set">Volume <span><output class="kl-vol-val">80</output></span><input type="range" class="kl-vol" min="0" max="100" step="1" value="80"></label>
      <label class="kl-set">Quality <select class="kl-quality"><option>LOW</option><option>MEDIUM</option><option selected>HIGH</option><option>ULTRA</option></select></label>
    </div>
    <button type="button" class="kl-play">PLAY</button></div>`;

  const hud = document.createElement('div');
  hud.className = 'kl-hud kl-hidden';
  hud.innerHTML = `
    <div class="kl-vignette"></div>
    <div class="kl-minimap kl-glass kl-fade-dead"><canvas width="168" height="168"></canvas></div>
    <div class="kl-dom kl-glass kl-fade-dead kl-hidden"></div>
    <div class="kl-killfeed kl-fade-dead"></div>
    <div class="kl-crosshair kl-fade-dead"><i class="kl-ch kl-ch-t"></i><i class="kl-ch kl-ch-b"></i><i class="kl-ch kl-ch-l"></i><i class="kl-ch kl-ch-r"></i><i class="kl-ch kl-ch-dot"></i></div>
    <div class="kl-hitmarker"><i></i><i></i></div>
    <div class="kl-announce"><b></b><span></span></div>
    <div class="kl-respawn kl-glass kl-hidden"><b>RESPAWNING IN <span class="kl-respawn-n">3</span></b><span>GET READY</span></div>
    <div class="kl-scoreboard kl-glass kl-hidden"></div>
    <div class="kl-bottom-left kl-glass kl-fade-dead"><div class="kl-hp-row"><span>HP</span><span class="kl-hp-num">100</span></div><div class="kl-hp-bar"><div class="kl-hp-fill"></div></div></div>
    <div class="kl-bottom-right kl-glass kl-fade-dead"><div class="kl-weapon">RIFLEMAN</div><div class="kl-ammo">30 <small>/ 120</small></div><div class="kl-reload kl-hidden">RELOADING</div></div>`;

  root.appendChild(lobby);
  root.appendChild(hud);
  const q = (s, r) => (r || root).querySelector(s);
  const nameInput = q('.kl-name', lobby);
  const cardsEl = q('.kl-cards', lobby);
  const chipsEl = q('.kl-chips', lobby);
  const tintEl = q('.kl-swatches', lobby);

  function renderCards() {
    cardsEl.innerHTML = CLASSES.map((c) => {
      const sel = c.id === selectedClass;
      const bars = Object.entries(c.stats).map(([k, v]) => `<div class="kl-stat"><b>${k}</b><div class="kl-bar"><i style="width:${v}%"></i></div><span>${v}</span></div>`).join('');
      return `<div class="kl-card${sel ? ' kl-selected' : ''}" role="radio" tabindex="0" aria-checked="${sel}" data-id="${c.id}"><div class="kl-card-name">${c.name}</div><div class="kl-card-weap">${esc(c.weapon)}</div><div class="kl-card-role">${esc(c.role)}</div>${bars}</div>`;
    }).join('');
    cardsEl.querySelectorAll('.kl-card').forEach((card) => {
      const pick = () => { selectedClass = card.dataset.id; renderCards(); };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
  }
  function renderChips() {
    chipsEl.innerHTML = maps.map((m) => { const sel = m.id === selectedMap; return `<button type="button" role="radio" aria-checked="${sel}" class="kl-chip${sel ? ' kl-selected' : ''}" data-id="${esc(m.id)}">${esc(m.name)}</button>`; }).join('');
    chipsEl.querySelectorAll('.kl-chip').forEach((chip) => chip.addEventListener('click', () => { selectedMap = chip.dataset.id; renderChips(); }));
  }
  function tintHex(t) { const i = (typeof t === 'number' && Number.isInteger(t) && t >= 0 && t < TINT_PALETTE.length) ? t : 0; return '#' + TINT_PALETTE[i].toString(16).padStart(6, '0'); }
  function renderTint() {
    if (!tintEl) return;
    tintEl.innerHTML = TINT_PALETTE.map((c, i) => {
      const sel = i === selectedTint;
      const nm = esc(TINT_NAMES[i] || ('Tint ' + i));
      return `<button type="button" role="radio" aria-checked="${sel}" aria-label="${nm}" title="${nm}" class="kl-swatch${sel ? ' kl-selected' : ''}" data-tint="${i}" style="background:${tintHex(i)}"></button>`;
    }).join('');
    tintEl.querySelectorAll('.kl-swatch').forEach((sw) => sw.addEventListener('click', () => {
      selectedTint = Number(sw.dataset.tint) || 0;
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('klunker.tint', String(selectedTint)); } catch (_) {}
      renderTint();
    }));
  }
  renderCards(); renderChips(); renderTint();

  const sensEl = q('.kl-sens', lobby), fovEl = q('.kl-fov', lobby), volEl = q('.kl-vol', lobby), qualEl = q('.kl-quality', lobby);
  sensEl.addEventListener('input', () => q('.kl-sens-val', lobby).textContent = Number(sensEl.value).toFixed(1));
  fovEl.addEventListener('input', () => q('.kl-fov-val', lobby).textContent = fovEl.value);
  volEl.addEventListener('input', () => q('.kl-vol-val', lobby).textContent = volEl.value);
  lobby.querySelectorAll('.kl-seg-btn').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.mode;
    lobby.querySelectorAll('.kl-seg-btn').forEach((x) => { const on = x === b; x.classList.toggle('kl-selected', on); x.setAttribute('aria-pressed', String(on)); });
  }));

  function getConfig() {
    let tok = null; try { tok = (typeof localStorage !== 'undefined' ? localStorage.getItem('klunker.token') : null); } catch (_) {}
    return {
      playerName: ((nameInput && nameInput.value || '').trim() || 'Player').slice(0, 16),
      classId: selectedClass, mapId: selectedMap, mode, tint: selectedTint, token: tok,
      settings: { sens: Number(sensEl.value), fov: Number(fovEl.value), volume: Number(volEl.value), quality: qualEl.value },
    };
  }
  function showLobby() { if (destroyed) return; lobby.classList.remove('kl-hidden'); hud.classList.add('kl-hidden'); hudVisible = false; }
  function showHUD() { if (destroyed) return; lobby.classList.add('kl-hidden'); hud.classList.remove('kl-hidden'); hudVisible = true; setWeaponLabel(); }
  function hideHUD() { hud.classList.add('kl-hidden'); hudVisible = false; }
  function setWeaponLabel(name) {
    const c = CLASSES.find((x) => x.id === selectedClass);
    q('.kl-weapon').textContent = name || (c ? `${c.name} \u00B7 ${c.weapon.toUpperCase()}` : 'RIFLEMAN');
  }
  q('.kl-play', lobby).addEventListener('click', () => { if (typeof onPlay === 'function') onPlay(getConfig()); showHUD(); });
  const passInput = q('.kl-pass', lobby), authStatus = q('.kl-auth-status', lobby);
  function setAuthStatus(text, isErr) { if (authStatus) { authStatus.textContent = text || ''; authStatus.classList.toggle('kl-auth-err', !!isErr); } }
  lobby.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', async () => {
    const action = b.dataset.auth;
    const nm = ((nameInput && nameInput.value || '').trim() || 'Player').slice(0, 24);
    const pw = passInput ? passInput.value : '';
    if (!pw) { setAuthStatus('Enter a password first', true); return; }
    if (typeof options.onAuth !== 'function') { setAuthStatus('Accounts unavailable', true); return; }
    setAuthStatus('Working…', false);
    try {
      const r = await options.onAuth(action, nm, pw);
      if (r && r.token) { const lv = r.career && Number.isFinite(r.career.level) ? r.career.level : (r.career && typeof r.career.xp === 'number' && Number.isFinite(r.career.xp) ? 1 + Math.floor(Math.max(0, r.career.xp) / 100) : null); setAuthStatus('Signed in as ' + nm + (lv !== null ? ' \u00B7 Level ' + lv : ''), false); if (passInput) passInput.value = ''; }
      else setAuthStatus((r && (r.error || r.message)) || 'Sign-in failed', true);
    } catch (e) { setAuthStatus('Sign-in failed', true); }
  }));
  try { const t0 = (typeof localStorage !== 'undefined' ? localStorage.getItem('klunker.token') : null); const n0 = (typeof localStorage !== 'undefined' ? localStorage.getItem('klunker.name') : null); if (t0 && n0) setAuthStatus('Signed in as ' + n0, false); } catch (_) {}

  const vignette = q('.kl-vignette'), hpFill = q('.kl-hp-fill'), hpNum = q('.kl-hp-num'), hpBox = q('.kl-bottom-left');
  const ammoEl = q('.kl-ammo'), reloadEl = q('.kl-reload'), crosshair = q('.kl-crosshair'), hitmarker = q('.kl-hitmarker');
  const feedEl = q('.kl-killfeed'), sbEl = q('.kl-scoreboard'), respawnEl = q('.kl-respawn'), respawnN = q('.kl-respawn-n');
  const annEl = q('.kl-announce'), canvas = q('.kl-minimap canvas'), domEl = q('.kl-dom');
  const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;

  function renderVignette() { if (vignette) vignette.style.opacity = String(clamp(Math.max(dmg, lowAlpha), 0, 1)); }
  function setDamage(amount) { dmg = clamp(Number(amount) || 0, 0, 1); renderVignette(); }
  function setRespawn(seconds) {
    respawnVal = seconds;
    if (seconds == null || seconds === false) { if (respawnEl) respawnEl.classList.add('kl-hidden'); return; }
    if (respawnN) respawnN.textContent = String(Math.max(0, Math.ceil(Number(seconds) || 0)));
    if (respawnEl) respawnEl.classList.remove('kl-hidden');
  }
  function showHitmarker(kind) {
    if (!hitmarker || destroyed) return;
    hitmarker.className = 'kl-hitmarker kl-show ' + (kind === 'headshot' ? 'kl-hm-head' : kind === 'kill' ? 'kl-hm-kill' : 'kl-hm-hit');
    clearTimeout(hmTimer);
    hmTimer = setTimeout(() => hitmarker.classList.remove('kl-show'), 130);
  }
  function onKillfeed(entry) {
    if (!entry || destroyed) return;
    const kt = normTeam(entry.killerTeam), vt = normTeam(entry.victimTeam);
    const line = document.createElement('div');
    line.className = 'kl-kf-line';
    const weap = entry.weapon ? ` \u25C6 ${esc(String(entry.weapon).toUpperCase())}${entry.headshot ? ' \u25C6' : ''}` : (entry.headshot ? ' \u25C6' : '');
    line.innerHTML = `<span class="kl-kf-k${kt === 1 ? ' kl-t1' : ''}">${esc(entry.killer)}</span><span class="kl-kf-w">${weap}</span><span class="kl-kf-v${vt === 0 ? ' kl-t0' : vt === 1 ? ' kl-t1' : ''}">${esc(entry.victim)}</span>`;
    feedEl.appendChild(line);
    while (feedEl.children.length > 5) feedEl.removeChild(feedEl.firstChild);
    setTimeout(() => line.classList.add('kl-leaving'), 3600);
    setTimeout(() => { if (line.parentNode) line.parentNode.removeChild(line); }, 4000);
  }
  function isTDM() {
    if (teamMode === 'tdm' || teamMode === 'team' || teamMode === 'teams' || teamMode === 'domination' || teamMode === 'hardpoint' || teamMode === 'hp' || teamMode === 'ctf' || teamMode === 'capture' || teamMode === 'infected' || teamMode === 'infection') return true;
    if (!lastPlayers) return false;
    const teams = new Set(lastPlayers.map((p) => normTeam(p && p.team)).filter((t) => t != null));
    return teams.size > 1;
  }
  function sbRow(p) {
    const self = p.isSelf || (selfName && p.name === selfName);
    return `<div class="kl-sb-row${self ? ' kl-self' : ''}"><span><i class="kl-tdot" style="background:${tintHex(p.tint)}"></i>${esc(p.name)}</span><span>${p.score != null ? p.score : (p.kills != null ? p.kills : 0)}</span><span>${p.deaths != null ? p.deaths : 0}</span><span>${p.ping != null ? Math.round(p.ping) : ''}</span></div>`;
  }
  function renderScoreboard() {
    if (!sbEl) return;
    sbEl.classList.toggle('kl-hidden', !sbVisible);
    if (!sbVisible) return;
    const players = Array.isArray(lastPlayers) ? lastPlayers.slice() : [];
    const head = `<div class="kl-sb-head"><span>PLAYER</span><span>KILLS</span><span>DEATHS</span><span>PING</span></div>`;
    if (isTDM()) {
      const t0 = players.filter((p) => normTeam(p.team) !== 1).sort((a, b) => (b.score || 0) - (a.score || 0));
      const t1 = players.filter((p) => normTeam(p.team) === 1).sort((a, b) => (b.score || 0) - (a.score || 0));
      sbEl.innerHTML = `<div class="kl-sb-title">SCOREBOARD</div><div class="kl-sb-team kl-t0">BLUE</div>${head}${t0.map(sbRow).join('')}<div class="kl-sb-team">RED</div>${head}${t1.map(sbRow).join('')}`;
    } else {
      players.sort((a, b) => (b.score || 0) - (a.score || 0));
      sbEl.innerHTML = `<div class="kl-sb-title">SCOREBOARD</div>${head}${players.map(sbRow).join('')}`;
    }
  }
  function setScoreboard(players, visible) {
    if (Array.isArray(players)) lastPlayers = players;
    sbVisible = visible === undefined ? !sbVisible : !!visible;
    renderScoreboard();
  }
  function drawMinimap(mm) {
    if (!ctx || !mm || !mm.bounds) return;
    const { minX, maxX, minZ, maxZ } = mm.bounds, W = 168, H = 168;
    const rx = (maxX - minX) || 1, rz = (maxZ - minZ) || 1;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#070b12'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(34,211,238,.5)'; ctx.lineWidth = 1; ctx.strokeRect(4, 4, W - 8, H - 8);
    ctx.strokeStyle = 'rgba(255,255,255,.06)';
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo((W / 4) * i, 0); ctx.lineTo((W / 4) * i, H); ctx.moveTo(0, (H / 4) * i); ctx.lineTo(W, (H / 4) * i); ctx.stroke(); }
    (mm.zones || []).filter((z) => ('active' in z ? !!z.active : true)).forEach((z) => { // hardpoint: ONLY the active zone circle+progress is drawn; domination zones (no active flag) all draw
      const x = clamp(((z.x - minX) / rx) * W, 0, W), y = clamp(((z.z - minZ) / rz) * H, 0, H);
      const rr = Math.max(4, ((z.r || 6) / rx) * W);
      ctx.strokeStyle = z.owner === 'red' ? '#f87171' : z.owner === 'blue' ? '#38bdf8' : 'rgba(226,232,240,.75)';
      ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, rr, 0, 6.283); ctx.stroke();
      if (z.captureTeam) { ctx.beginPath(); ctx.arc(x, y, rr, -1.571, -1.571 + 6.283 * clamp(Number(z.progress) || 0, 0, 1)); ctx.stroke(); }
      ctx.fillStyle = ctx.strokeStyle; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center'; ctx.fillText(z.id || '', x, y + 3);
    });
    (mm.bases ? ['red', 'blue'].map((t) => ({ team: t, ...mm.bases[t] })) : []).forEach((b) => {
      const x = clamp(((b.x - minX) / rx) * W, 0, W), y = clamp(((b.z - minZ) / rz) * H, 0, H);
      const rr = Math.max(4, ((b.r || 6) / rx) * W);
      ctx.strokeStyle = b.team === 'red' ? '#f87171' : '#38bdf8'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 6.283); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center'; ctx.fillText(b.team === 'red' ? 'R' : 'B', x, y + 3);
    });
    (mm.flags ? ['red', 'blue'].map((t) => ({ team: t, ...mm.flags[t] })) : []).forEach((f) => {
      let fx = f.x, fz = f.z;
      if (f.state === 'carried' && f.carrierId != null && Array.isArray(mm.dots)) {
        const carrier = mm.dots.find((d) => d.id === f.carrierId);
        if (carrier) { fx = carrier.x; fz = carrier.z; }
      }
      const x = clamp(((fx - minX) / rx) * W, 0, W), y = clamp(((fz - minZ) / rz) * H, 0, H);
      ctx.save(); ctx.translate(x, y); ctx.rotate(0.785); // diamond flag dot
      ctx.fillStyle = f.state === 'carried' ? '#fbbf24' : (f.team === 'red' ? '#ef4444' : '#0ea5e9');
      ctx.fillRect(-3, -3, 6, 6); ctx.restore();
    });
    (mm.dots || []).forEach((d) => {
      const x = clamp(((d.x - minX) / rx) * W, 0, W), y = clamp(((d.z - minZ) / rz) * H, 0, H);
      const t = normTeam(d.team);
      const col = d.inf ? '#e879f9' : d.self ? '#ffffff' : t === 0 ? '#22d3ee' : t === 1 ? '#f0f' : (d.tint != null ? tintHex(d.tint) : '#fbbf24'); // infection: infected dots magenta (self white ring kept); team modes keep team colour; FFA dots show the player's tint
      if (d.self && d.yaw != null) {
        ctx.fillStyle = 'rgba(255,255,255,.22)';
        ctx.beginPath(); ctx.moveTo(x, y);
        ctx.arc(x, y, 26, Number(d.yaw) - 0.5, Number(d.yaw) + 0.5); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, d.self ? 4 : 3.2, 0, 6.283); ctx.fill();
      if (d.self) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 6.283); ctx.stroke(); }
    });
  }
  function showAnnouncement(a) {
    if (!a) return;
    const text = typeof a === 'string' ? a : (a.text || '');
    const sub = typeof a === 'string' ? '' : (a.sub || '');
    if (!text) return;
    const key = text + '|' + sub;
    if (key === annKey && annEl.classList.contains('kl-show')) return;
    annKey = key;
    annEl.querySelector('b').textContent = text;
    annEl.querySelector('span').textContent = sub;
    annEl.classList.add('kl-show');
    clearTimeout(annTimer);
    annTimer = setTimeout(() => { annEl.classList.remove('kl-show'); annKey = ''; }, 2600);
  }
  function renderDom(dom) {
    if (!domEl) return;
    if (!dom) { domEl.classList.add('kl-hidden'); domEl.innerHTML = ''; return; }
    const sc = dom.scores || { red: 0, blue: 0 };
    const zs = (dom.zones || []).map((z) => `${esc(z.id)}:${z.owner === 'red' ? 'R' : z.owner === 'blue' ? 'B' : '-'}`).join(' ');
    domEl.innerHTML = `<b class="r">RED ${Math.floor(Number(sc.red) || 0)}</b><span>${zs}</span><b class="b">BLUE ${Math.floor(Number(sc.blue) || 0)}</b>` + (dom.winner ? `<span>WINNER ${esc(String(dom.winner).toUpperCase())}</span>` : '');
    domEl.classList.toggle('kl-hidden', false);
    domEl.classList.toggle('winner', !!dom.winner);
  }
  function renderCtf(ctf, myTeamHint) {
    if (!domEl) return;
    if (!ctf) { domEl.classList.add('kl-hidden'); domEl.innerHTML = ''; return; }
    const sc = ctf.scores || { red: 0, blue: 0 };
    const mt = myTeamHint || lastCtfTeam || null;
    const fmtFlag = (team, label) => { const f = (ctf.flags || {})[team]; if (!f) return `${label}: -`; const who = f.carrierId != null ? ` by ${f.carrierId}` : ''; return `${label} ${f.state}${who}`; };
    const flagLine = mt ? `${fmtFlag(mt, 'YOUR FLAG')} \u00B7 ${fmtFlag(mt === 'red' ? 'blue' : 'red', 'ENEMY FLAG')}` : `${fmtFlag('red', 'RED FLAG')} \u00B7 ${fmtFlag('blue', 'BLUE FLAG')}`;
    domEl.innerHTML = `<b class="r">RED ${Math.floor(Number(sc.red) || 0)}</b><span>CTF ${esc(flagLine)}</span><b class="b">BLUE ${Math.floor(Number(sc.blue) || 0)}</b>` + (ctf.winner ? `<span>WINNER ${esc(String(ctf.winner).toUpperCase())}</span>` : '');
    domEl.classList.toggle('kl-hidden', false);
    domEl.classList.toggle('winner', !!ctf.winner);
  }
  function renderInf(inf) {
    if (!domEl) return;
    if (!inf) { domEl.classList.add('kl-hidden'); domEl.innerHTML = ''; return; }
    const sc = inf.scores || { survivors: inf.survivors ?? 0, infected: inf.infectedCount ?? 0 };
    const mine = myInf || (Array.isArray(inf.infectedIds) && selfName && Array.isArray(lastPlayers) && lastPlayers.some((p) => p.isSelf && p.inf));
    const state = inf.winner ? `WINNER ${esc(String(inf.winner).toUpperCase())}` : (mine ? 'YOU ARE INFECTED' : 'SURVIVE');
    const rot = inf.winner ? '' : ` ${Math.ceil(Number(inf.roundEndsInSec) || 0)}s`;
    domEl.innerHTML = `<b class="r">INFECTED ${Math.floor(Number(sc.infected) || 0)}</b><span>INFECTION ${esc(state)}${rot}</span><b class="b">SURVIVORS ${Math.floor(Number(sc.survivors) || 0)}</b>`;
    domEl.classList.toggle('kl-hidden', false);
    domEl.classList.toggle('winner', !!inf.winner);
  }
function renderGun(gun) {
    if (!domEl) return;
    if (!gun) { domEl.classList.add('kl-hidden'); domEl.innerHTML = ''; return; }
    const stages = Array.isArray(gun.stages) && gun.stages.length ? gun.stages : ['pistol', 'burstrifle', 'rifle', 'smg', 'shotgun', 'lmg', 'sniper'];
    const winStage = typeof gun.winStage === 'number' ? gun.winStage : (stages.length - 1);
    let myStage = typeof myGunStage === 'number' ? myGunStage : 0;
    let myName = selfName || '';
    if (Array.isArray(lastPlayers)) { const meRow = lastPlayers.find((x) => x.isSelf); if (meRow) { if (typeof meRow.gunStage === 'number') myStage = meRow.gunStage; if (meRow.name) myName = meRow.name; } }
    const ladder = (Array.isArray(gun.ladder) ? gun.ladder : []).slice(0, 3);
    const fmtLadder = (e) => {
      if (!e) return '-';
      let nm = e.name || '';
      if (!nm && Array.isArray(lastPlayers)) { const row = lastPlayers.find((x) => x.id === e.id); if (row) nm = row.name || ''; }
      const label = nm || ('#' + e.id);
      return `<span>${esc(label)} S${e.stage} \u00B7 ${e.kills || 0}K</span>`;
    };
    const leaders = ladder.length ? ladder.map(fmtLadder).join(' ') : '-';
    const curW = stages[myStage] || stages[0] || 'pistol';
    const nextW = myStage < winStage && stages[myStage + 1] ? stages[myStage + 1] : null;
    let mid;
    if (gun.winner != null) {
      let wn = '';
      if (Array.isArray(lastPlayers)) { const wrow = lastPlayers.find((x) => x.id === gun.winner); if (wrow) wn = wrow.name || ''; }
      mid = `WINNER ${esc(wn || ('#' + gun.winner))}`;
    } else {
      mid = `STAGE ${myStage}/${winStage} \u00B7 ${esc(String(curW).toUpperCase())}` + (nextW ? ` \u00B7 NEXT ${esc(String(nextW).toUpperCase())}` : '');
    }
    domEl.innerHTML = `<b class="r">GUN GAME</b><span>${esc(mid)}</span><b class="b">${leaders}</b>`;
    domEl.classList.toggle('kl-hidden', false);
    domEl.classList.toggle('winner', gun.winner != null);
  }
  function renderHp(hp) {
    if (!domEl) return;
    if (!hp) { domEl.classList.add('kl-hidden'); domEl.innerHTML = ''; return; }
    const sc = hp.scores || { red: 0, blue: 0 };
    const active = (hp.zones || []).find((z) => z.id === hp.activeId) || (hp.zones || []).find((z) => z.active) || null;
    const zs = active ? `${esc(active.id)}:${active.owner === 'red' ? 'R' : active.owner === 'blue' ? 'B' : '-'}${active.captureTeam ? ' ' + Math.round((Number(active.progress) || 0) * 100) + '%' : ''}` : '-';
    const rot = hp.winner ? '' : ` ${Math.ceil(Number(hp.rotateInSec) || 0)}s`;
    domEl.innerHTML = `<b class="r">RED ${Math.floor(Number(sc.red) || 0)}</b><span>HP ${zs}${rot}</span><b class="b">BLUE ${Math.floor(Number(sc.blue) || 0)}</b>` + (hp.winner ? `<span>WINNER ${esc(String(hp.winner).toUpperCase())}</span>` : '');
    domEl.classList.toggle('kl-hidden', false);
    domEl.classList.toggle('winner', !!hp.winner);
  }
  function update(state) {
    if (!state || typeof state !== 'object' || destroyed) return;
    const now = Date.now(), dt = clamp((now - lastT) / 1000, 0, 0.1); lastT = now;
    if (dmg > 0) { dmg = Math.max(0, dmg - dt * 1.3); }
    if ('maxHealth' in state && state.maxHealth > 0) maxHealth = state.maxHealth;
    if ('health' in state && state.health != null) {
      const hp = clamp(Number(state.health) || 0, 0, maxHealth), pct = maxHealth ? (hp / maxHealth) * 100 : 0;
      hpFill.style.width = pct + '%';
      hpFill.classList.toggle('kl-low', pct < 35);
      hpBox.classList.toggle('kl-is-lowhp', pct < 30);
      hpNum.textContent = String(Math.ceil(hp));
      lowAlpha = hp < 35 ? ((35 - hp) / 35) * 0.55 : 0;
    }
    if ('ammo' in state || 'reserve' in state) {
      const cur = state.ammo != null ? state.ammo : (ammoEl.dataset.cur || 0);
      const res = state.reserve != null ? state.reserve : (ammoEl.dataset.res || 0);
      ammoEl.dataset.cur = cur; ammoEl.dataset.res = res;
      ammoEl.innerHTML = `${esc(cur)} <small>/ ${esc(res)}</small>`;
    }
    if ('reloading' in state) reloadEl.classList.toggle('kl-hidden', !state.reloading);
    if ('weaponName' in state && state.weaponName) q('.kl-weapon').textContent = state.weaponName;
    if ('spread' in state && state.spread != null) crosshair.style.setProperty('--spread', (6 + clamp(Number(state.spread) || 0, 0, 1) * 28) + 'px');
    if ('alive' in state) hud.classList.toggle('kl-is-dead', state.alive === false);
    if ('respawnIn' in state) setRespawn(state.respawnIn);
    if ('teamMode' in state) teamMode = state.teamMode;
    if ('selfName' in state) selfName = state.selfName || '';
    if ('players' in state && Array.isArray(state.players)) { lastPlayers = state.players; if (sbVisible) renderScoreboard(); }
    if ('myInf' in state) myInf = !!state.myInf;
    if ('myGunStage' in state) myGunStage = (typeof state.myGunStage === 'number' && Number.isFinite(state.myGunStage)) ? Math.max(0, Math.min(6, Math.round(state.myGunStage))) : (lastGun ? myGunStage : 0);
    if ('gun' in state && state.gun) { lastGun = state.gun; renderGun(lastGun); }
    else if ('gun' in state) { lastGun = null; }
    if ('inf' in state && state.inf) { lastInf = state.inf; renderInf(lastInf); }
    else if ('inf' in state) { lastInf = null; }
    if ('ctf' in state && state.ctf) { lastCtf = state.ctf; if ('myTeam' in state) lastCtfTeam = state.myTeam || lastCtfTeam; else if (Array.isArray(state.players)) { const meRow = state.players.find((x) => x.isSelf); if (meRow) lastCtfTeam = normTeam(meRow.team) === 1 ? 'red' : normTeam(meRow.team) === 0 ? 'blue' : lastCtfTeam; } renderCtf(lastCtf); }
    else if ('hp' in state && state.hp) renderHp(state.hp);
    else if (lastInf) renderInf(lastInf);
    else if (lastGun) renderGun(lastGun); // gun head already rendered above; re-render keeps the slot (lastGun is null outside gun rooms)
    else if ('dom' in state) renderDom(state.dom);
    else if ('hp' in state) renderHp(state.hp);
    else if ('ctf' in state) renderCtf(state.ctf);
    if ('minimap' in state && state.minimap) drawMinimap(state.minimap);
    if ('announcement' in state && state.announcement) showAnnouncement(state.announcement);
    renderVignette();
  }
  function onKeyDown(e) { if (e.key === 'Tab') { e.preventDefault(); if (hudVisible) setScoreboard(lastPlayers, true); } }
  function onKeyUp(e) { if (e.key === 'Tab') { e.preventDefault(); if (sbVisible) setScoreboard(lastPlayers, false); } }
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);

  function destroy() {
    if (destroyed) return; destroyed = true;
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keyup', onKeyUp);
    clearTimeout(annTimer); clearTimeout(hmTimer);
    if (lobby.parentNode) lobby.parentNode.removeChild(lobby);
    if (hud.parentNode) hud.parentNode.removeChild(hud);
    liveCount--;
    if (liveCount <= 0) { const st = document.getElementById('klunker-ui-style'); if (st && st.parentNode) st.parentNode.removeChild(st); }
  }
  showLobby();
  return { showLobby, showHUD, hideHUD, update, onKillfeed, showHitmarker, setDamage, setRespawn, setScoreboard, getConfig, destroy };
}
