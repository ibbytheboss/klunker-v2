// KLUNKER.IO v2 — KGL renderer + shared deterministic sim + authoritative WS
// multiplayer (client prediction + snapshot reconciliation, interpolated
// remotes, server-owned HP/ammo/kills). Offline bots-fill is the instant
// fallback whenever the server is unreachable.
import { KGL } from './kgl.js';
import { MAPS } from './maps.js';
import { createUI } from './ui.js';
import { createAudio } from './audio.js';
import { createPlayer, respawnPlayer, stepPlayer, tryShoot, applyHitEvents, eyePos, getAimDir, raycastWorld, sensFactor, WEAPONS as SIM_WEAPONS } from './sim.js';
import { createBot, botTick } from './bots.js';

const UI2SIM = { rifleman:'assault', sniper:'scout', smgrunner:'smg', breacher:'breacher', sidearm:'duelist', support:'support', warden:'warden', lancer:'lancer', railgun:'lancer' };
const BOT_NAMES = ['Vex','Nova','Onyx','Rogue','Hex','Sable','Quill','Drift','Koda','Rune','Ash','Pulse'];
const BOT_COLORS = [0xe05545,0x3f8fe0,0x51b06a,0xe0a93f,0x9a6ae0,0x3fc9b8,0xd96aa8,0x7d8aa0];
// Canonical tint palette (index 0 = default look). Keep this array IDENTICAL in ui.js, app.js and server/server.mjs — server/tint-test.mjs proves the three copies match. Clients send only an index here, never raw RGB.
const TINT_PALETTE = [0x5a6b4a, 0xe05545, 0x3f8fe0, 0x51b06a, 0xe0a93f, 0x9a6ae0, 0x3fc9b8, 0xd96aa8];
const sanitizeTint=(v)=>(typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<TINT_PALETTE.length)?v:0;
const tintColor=(t)=>TINT_PALETTE[sanitizeTint(t)];
const WEAPON_VIEW = { sniper:'sniper', rifle:'rifle', smg:'smg', shotgun:'shotgun', lmg:'rifle', pistol:'pistol' };
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const $=id=>document.getElementById(id);
const wrapPI=(a)=>{ while(a>Math.PI)a-=2*Math.PI; while(a<-Math.PI)a+=2*Math.PI; return a; };
const lerp=(a,b,t)=>a+(b-a)*t;
const angLerp=(a,b,t)=>{ let d=wrapPI(b-a); return a+d*t; };

const canvas=$('c');
const kgl=new KGL(canvas);
const audio=createAudio();
let ui=null;
let map=null, colliders=[], kglBoxes=null, boxesRef=null, bounds=null;
let me=null, bots=[], players=[];
let stats=new Map();
let keys={}; let yaw=0, pitch=0, mouseDown=false;
let simT=0, playing=false, respawnAt=0, stepAcc=0, vol=80;
let tracers=[], particles=[];
let footAcc=0, wasGrounded=false, lastJump=false;
const QS=new URLSearchParams(location.search);

// ---- online state ----
let online=false, ws=null, myId=null, myTeam=null, myTint=0, seq=0, lastSnapTick=0, lastSnapAt=0, lastDom=null, lastHp=null, lastCtf=null, lastInf=null, myInf=false, lastGun=null, myGunStage=0;
let remotes=new Map(); // id -> {name,cls,bot,weapon,hp,maxHp,alive,crouch,reloading,kills,deaths,samples:[{t,x,y,z,yaw,pitch}]}
let ammoDisplay=null, deathAt=0, lastVisualShot=-9, reloadEdge=false, cfgRef=null;
let visBurstLeft=0, visBurstNextAt=-9, visBurstLatch=false; // online burst tracer cadence (burst weapons only)
let wsReady=false, welcomed=false;
let career=null, authName=null;

function authBaseUrl(){
  const u=serverUrl(); try{ const x=new URL(u); const proto=x.protocol==='wss:'?'https:':x.protocol==='ws:'?'http:':x.protocol; return proto+'//'+x.host; }catch(_){ return ''; }
}
async function klunkerAuth(action,name,password){
  const base=authBaseUrl(); if(!base) return {error:'server unavailable'};
  let r; try{ r=await fetch(base+'/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,password})}); }catch(e){ return {error:'network error'}; }
  let j={}; try{ j=await r.json(); }catch(_){}
  const token=j.token||j.accessToken||j.session||(j.auth&&j.auth.token)||null;
  if(!r.ok||!token) return {error:String(j.error||j.message||('HTTP '+r.status))};
  try{ localStorage.setItem('klunker.token',token); localStorage.setItem('klunker.name',name); }catch(_){}
  authName=name; if(j.career) career=j.career;
  return {token,career:j.career||null};
}
function serverUrl(){
  const q=QS.get('server'); if(q) return q;
  if(window.KLUNKER_WS) return window.KLUNKER_WS;
  const proto=location.protocol==='https:'?'wss:':'ws:';
  if(/(^|\.)github\.io$/.test(location.hostname)) return 'wss://klunker-v2-server.onrender.com';
  return proto+'//'+location.host+'/';
}
function colorFor(id,name){
  let h=0; const s=String(name||id); for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))>>>0;
  return BOT_COLORS[h%8];
}
function kin(p){ return { id:p.id, name:p.name, kills:(stats.get(p.id)||{}).kills||0, deaths:(stats.get(p.id)||{}).deaths||0, score:(stats.get(p.id)||{}).kills||0, ping:0, team:p.team, tint:sanitizeTint(p.tint), isSelf:p.id==='me' }; }
function bump(id,field){ const s=stats.get(id)||{kills:0,deaths:0}; s[field]++; stats.set(id,s); }

function loadMap(id){
  map=MAPS.find(m=>m.id===id)||MAPS[0];
  colliders=map.boxes;
  const LIFT={'neonside':4.2,'foundry':2.0,'duneworks':1.0}[map.id]||1.2;
  const liftC=(c)=>{ if(c==null) return c; const ch=(v)=>{ const x=v/255; return Math.round(255*Math.pow(Math.min(1,x*LIFT),0.72)); }; const r=ch((c>>16)&255),g=ch((c>>8)&255),b=ch(c&255); return ((r<<16)|(g<<8)|b)>>>0; };
  kglBoxes=map.boxes.map(b=>({x:b.x+b.w/2,y:b.y+b.h/2,z:b.z+b.d/2,w:b.w,h:b.h,d:b.d,color:liftC(b.color),emissive:b.emissive}));
  boxesRef={map:map.id}; tracers=[];particles=[];
  let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9;
  for(const b of colliders){minX=Math.min(minX,b.x);maxX=Math.max(maxX,b.x+b.w);minZ=Math.min(minZ,b.z);maxZ=Math.max(maxZ,b.z+b.d);}
  bounds={minX,maxX,minZ,maxZ};
}
function pickSpawn(player){
  let best=map.spawns[0],bestD=-1;
  for(const s of map.spawns){ let d=1e9; for(const p of players){ if(p.id===player.id||!p.alive)continue; const dd=(p.pos.x-s.x)**2+(p.pos.z-s.z)**2; if(dd<d)d=dd; }
    if(d>bestD){bestD=d;best=s;} }
  return best;
}
function onPlaySettings(s){
  if(!s) return;
  vol=s.volume??80; audio.setVolume(vol/100);
  const q=(s.quality||'HIGH').toLowerCase(); kgl.setQuality(q==='med'||q==='medium'?'med':q==='low'?'low':'high');
}
function lockPointer(){
  if(!canvas.requestPointerLock) return;
  try{ const p=canvas.requestPointerLock(); if(p&&p.catch)p.catch(()=>{}); }catch(_){}
}
function faceCentre(p){ return Math.atan2(p.x,p.z); } // sim-convention yaw facing origin

function startOffline(cfg,note){
  online=false; bots=[]; players=[]; remotes.clear();
  const simCls=UI2SIM[cfg.classId]||'assault';
  me=createPlayer(map.spawns[0],simCls,{id:'me',name:cfg.playerName||'Player'});
  players.push(me);
  const spots=map.spawns.slice().sort(()=>0.5-Math.random());
  for(let i=0;i<8;i++){
    const cls=['assault','scout','smg','breacher','support','duelist','warden','lancer'][i%8];
    const sp=spots[(i+1)%spots.length]||map.spawns[i%map.spawns.length];
    const bot=createBot({id:'b'+i,name:BOT_NAMES[i%12],cls,spawn:sp,waypoints:map.waypoints,difficulty:i%3?'normal':'easy',seed:1234+i*77});
    bot.color=BOT_COLORS[i%8]; bot.tint=i%TINT_PALETTE.length; bot.player.tint=bot.tint; // offline bots: deterministic round-robin tints
    bots.push(bot); players.push(bot.player); stats.set(bot.player.id,{kills:0,deaths:0});
  }
  stats.set('me',{kills:0,deaths:0});
  respawnPlayer(me,pickSpawn(me)); me.yaw=faceCentre(me.pos); yaw=me.yaw; pitch=0;
  if(ui&&note) ui.update({announcement:{text:'OFFLINE BOTS',sub:note}});
}

function start(cfg){
  cfgRef=cfg;
  loadMap(cfg.mapId);
  simT=0; respawnAt=0; seq=0; myId=null; myTeam=null; myTint=sanitizeTint(cfg.tint); lastDom=null; lastHp=null; lastCtf=null; lastInf=null; myInf=false; lastGun=null; myGunStage=0; welcomed=false; wsReady=false; remotes.clear(); stats=new Map();
  playing=true;
  onPlaySettings(cfg.settings);
  if(ui) ui.showHUD();
  audio.resume(); lockPointer();
  if(QS.get('offline')==='1'){ startOffline(cfg,'local bots fill'); return; }
  // optimistic local player so the world renders instantly while joining
  const simCls=UI2SIM[cfg.classId]||'assault';
  me=createPlayer(map.spawns[0],simCls,{id:'me',name:cfg.playerName||'Player'});
  respawnPlayer(me,map.spawns[0]); me.yaw=faceCentre(me.pos); yaw=me.yaw; pitch=0;
  players=[me]; bots=[];
  connectOnline(cfg);
}
function connectOnline(cfg){
  const simCls=UI2SIM[cfg.classId]||'assault';
  const fallback=setTimeout(()=>{ if(!welcomed&&playing){ try{ws&&ws.close();}catch(_){} startOffline(cfg,'server unreachable'); } },4000);
  try{ ws=new WebSocket(serverUrl()); }catch(e){ clearTimeout(fallback); startOffline(cfg,'server unavailable'); return; }
  ws.onopen=()=>{ wsReady=true; let tok=cfg.token||null; try{ tok=tok||localStorage.getItem('klunker.token'); }catch(_){} const joinMsg={t:'join',name:cfg.playerName||'Player',cls:simCls,map:cfg.mapId,mode:cfg.mode||'ffa',tint:sanitizeTint(cfg.tint)}; if(tok) joinMsg.token=tok; ws.send(JSON.stringify(joinMsg)); };
  ws.onmessage=(ev)=>{
    let m; try{m=JSON.parse(ev.data);}catch(_){return;}
    if(m.t==='welcome'){
      welcomed=true; clearTimeout(fallback); online=true; myId=m.id; myTeam=m.team??null; myTint=sanitizeTint(m.tint); lastDom=m.dom??null; lastHp=m.hp??null; lastCtf=m.ctf??null; lastInf=m.inf??null; myInf=!!(lastInf&&Array.isArray(lastInf.infectedIds)&&lastInf.infectedIds.includes(myId)); lastGun=m.gun??null; { const gr=lastGun&&Array.isArray(lastGun.ladder)?lastGun.ladder.find(x=>x.id===myId):null; myGunStage=gr&&typeof gr.stage==='number'?gr.stage:0; } if(me){ me.team=myTeam; me.tint=myTint; me.inf=myInf; me.gunStage=myGunStage; }
      if(m.spawn){ me.pos={x:m.spawn.x,y:m.spawn.y,z:m.spawn.z}; me.vel={x:0,y:0,z:0}; }
      if(typeof m.spawn?.yaw==='number'){ yaw=m.spawn.yaw+Math.PI; me.yaw=yaw; }
      if(m.career) career=m.career; if(m.auth&&m.auth.name) authName=m.auth.name;
      pitch=0; const welcomeHp=(typeof m.hp==='number')?m.hp:((Array.isArray(m.players)?m.players.find(p=>p.id===m.id):null)||{}).hp; me.hp=(typeof welcomeHp==='number')?welcomeHp:me.hp; me.maxHp=m.maxHp??me.maxHp; ammoDisplay=welcomeHp!=null?ammoDisplay:SIM_WEAPONS[me.weaponId]?.magSize; // hardpoint welcome hp is the mode payload object; health comes from players[self]
      lastSnapTick=m.tick||0;
      if(Array.isArray(m.players)) for(const rp of m.players) upsertRemote(rp,true);
      if(ui) ui.update({announcement:{text:map.name,sub:'authoritative online'}});
    } else if(m.t==='snap'){ onSnap(m); }
    else if(m.t==='event'){ onEvent(m); }
    else if(m.t==='error'||m.t==='authError'){
      const err=String(m.error||m.code||'');
      if(!welcomed&&/auth|token|password|register|login|unauthor/i.test(err)){
        clearTimeout(fallback); online=false; try{ws.close();}catch(_){}
        if(/invalid|bad|expired/i.test(err)){ try{localStorage.removeItem('klunker.token');}catch(_){} }
        if(ui){ ui.showLobby(); ui.update({announcement:{text:'SIGN IN REQUIRED',sub:err}}); }
      }
      else if(m.error==='room_full'&&!welcomed){ clearTimeout(fallback); startOffline(cfg,'room full — bots fill'); }
    }
  };
  ws.onclose=()=>{ if(online&&playing){ online=false; ui&&ui.update({announcement:{text:'DISCONNECTED',sub:'rejoin from lobby'}}); } };
  ws.onerror=()=>{ if(!welcomed){ clearTimeout(fallback); startOffline(cfg,'server unreachable'); } };
}
function upsertRemote(rp,seed){
  if(rp.id===myId) return;
  let r=remotes.get(rp.id);
  if(!r){ r={id:rp.id,name:rp.name,cls:rp.cls,bot:rp.bot,team:null,samples:[]}; remotes.set(rp.id,r); }
  r.name=rp.name; r.cls=rp.cls; r.bot=rp.bot; r.team=rp.team??null; r.inf=!!rp.inf; r.gunStage=(typeof rp.gunStage==='number')?rp.gunStage:0; r.tint=sanitizeTint(rp.tint); r.weapon=rp.weapon; r.hp=rp.hp; r.maxHp=rp.maxHp;
  r.alive=rp.alive; r.crouch=rp.crouch; r.reloading=rp.reloading; r.kills=rp.kills; r.deaths=rp.deaths;
  r.samples.push({t:performance.now(),x:rp.x,y:rp.y,z:rp.z,yaw:rp.yaw,pitch:rp.pitch});
  if(r.samples.length>24) r.samples.splice(0,r.samples.length-24);
  stats.set(rp.id,{kills:rp.kills||0,deaths:rp.deaths||0});
}
function onSnap(m){
  lastDom=('dom' in m)?(m.dom??null):lastDom;
  lastHp=('hp' in m)?(m.hp??null):lastHp;
  lastCtf=('ctf' in m)?(m.ctf??null):lastCtf;
  lastInf=('inf' in m)?(m.inf??null):lastInf;
  lastGun=('gun' in m)?(m.gun??null):lastGun;
  lastSnapTick=m.tick||lastSnapTick; lastSnapAt=performance.now();
  const list=Array.isArray(m.players)?m.players:[];
  for(const rp of list){
    if(rp.id===myId){
      // self reconciliation: teleport on big divergence, ease on small
      const dx=rp.x-me.pos.x, dy=rp.y-me.pos.y, dz=rp.z-me.pos.z;
      const d=Math.hypot(dx,dy,dz);
      if(d>2.0){ me.pos={x:rp.x,y:rp.y,z:rp.z}; me.vel={x:0,y:0,z:0}; }
      else if(d>0.25){ me.pos.x+=dx*0.35; me.pos.y+=dy*0.35; me.pos.z+=dz*0.35; }
      const wasAlive=me.alive;
      myTeam=rp.team??myTeam; me.team=myTeam; myInf=!!rp.inf; me.inf=myInf; myGunStage=(typeof rp.gunStage==='number')?rp.gunStage:myGunStage; me.gunStage=myGunStage; myTint=sanitizeTint(rp.tint); me.tint=myTint; me.hp=rp.hp; me.maxHp=rp.maxHp||me.maxHp; me.alive=!!rp.alive; me.reloading=!!rp.reloading;
      me.crouched=!!rp.crouch;
      if(rp.weapon&&SIM_WEAPONS[rp.weapon]&&me.weaponId!==rp.weapon){ me.weapon=SIM_WEAPONS[rp.weapon]; me.weaponId=rp.weapon; me.ammoInMag=(typeof rp.ammo==='number')?rp.ammo:SIM_WEAPONS[rp.weapon].magSize; me.reserveAmmo=SIM_WEAPONS[rp.weapon].reserveAmmo; me.reloading=false; me.reloadEndsAt=0; me._semiLatch=false; me._burstLatch=false; me._burstLeft=0; me._burstNextAt=-9; } // gun game: server stage weapon governs (class weapon only until first gun snap); no-op in other modes where weapon never changes
      ammoDisplay=rp.ammo;
      if(wasAlive&&!me.alive){ deathAt=simT; ui.setDamage(1); }
      if(!wasAlive&&me.alive){ ui.setRespawn(null); audio.playSpawn(); }
      stats.set('me',{kills:rp.kills||0,deaths:rp.deaths||0});
    } else upsertRemote(rp);
  }
  // prune remotes gone from room
  const ids=new Set(list.map(p=>p.id));
  for(const id of [...remotes.keys()]) if(!ids.has(id)) remotes.delete(id);
}
function onEvent(m){
  if(m.kind==='hit'){
    ui.showHitmarker(m.head?'headshot':'hit'); m.head?audio.playHeadshot():audio.playHit();
  } else if(m.kind==='kill'){
    ui.onKillfeed({killer:m.killerName,victim:m.victimName,weapon:m.weapon,headshot:!!m.head});
    if(m.killer===myId){ ui.showHitmarker('kill'); audio.playKill(); }
    if(m.victim===myId){ deathAt=simT; ui.setDamage(1); }
  } else if(m.kind==='domination_win'){
    if(career && myTeam && myTeam===m.winner){ career.wins=(career.wins||0)+1; if(typeof career.xp==='number'&&Number.isFinite(career.xp)){ career.xp=Math.max(0,Math.floor(career.xp))+100; career.level=1+Math.floor(career.xp/100); } } // mirror server credit (server /login stays authoritative)
    lastDom=lastDom||{mode:'domination',zones:[],scores:m.scores||{red:0,blue:0},winner:m.winner};
    if(ui) ui.update({announcement:{text:(m.winner||'').toUpperCase()+' WINS',sub:'domination '+Math.floor((m.scores||{}).red||0)+' - '+Math.floor((m.scores||{}).blue||0)}});
  } else if(m.kind==='ctf_capture'){
    if(ui) ui.update({announcement:{text:(m.team||'').toUpperCase()+' CAPTURED THE FLAG',sub:'ctf '+Math.floor((m.scores||{}).red||0)+' - '+Math.floor((m.scores||{}).blue||0)}});
  } else if(m.kind==='ctf_win'){
    if(career && myTeam && myTeam===m.winner){ career.wins=(career.wins||0)+1; if(typeof career.xp==='number'&&Number.isFinite(career.xp)){ career.xp=Math.max(0,Math.floor(career.xp))+100; career.level=1+Math.floor(career.xp/100); } } // mirror server credit (server /login stays authoritative)
    lastCtf=lastCtf||{mode:'ctf',bases:{},flags:{},scores:m.scores||{red:0,blue:0},winner:m.winner};
    if(ui) ui.update({announcement:{text:(m.winner||'').toUpperCase()+' WINS',sub:'ctf '+Math.floor((m.scores||{}).red||0)+' - '+Math.floor((m.scores||{}).blue||0)}});
  } else if(m.kind==='hardpoint_win'){
    if(career && myTeam && myTeam===m.winner){ career.wins=(career.wins||0)+1; if(typeof career.xp==='number'&&Number.isFinite(career.xp)){ career.xp=Math.max(0,Math.floor(career.xp))+100; career.level=1+Math.floor(career.xp/100); } } // mirror server credit (server /login stays authoritative)
    lastHp=lastHp||{mode:'hardpoint',zones:[],activeId:m.activeId??null,scores:m.scores||{red:0,blue:0},winner:m.winner,rotateInSec:0};
    if(ui) ui.update({announcement:{text:(m.winner||'').toUpperCase()+' WINS',sub:'hardpoint '+Math.floor((m.scores||{}).red||0)+' - '+Math.floor((m.scores||{}).blue||0)}});
  } else if(m.kind==='infected_convert'){
    const nm=(m.victim===myId)?'YOU ARE INFECTED':((remotes.get(m.victim)||{}).name||('Player '+m.victim))+' INFECTED';
    if(ui) ui.update({announcement:{text:nm,sub:(m.survivors??'?')+' survivors \u00B7 '+(m.infectedCount??'?')+' infected'}}); // announce-only; snap carries the new side
  } else if(m.kind==='infected_win'){
    const mineInf=!!(lastInf&&Array.isArray(lastInf.infectedIds)&&lastInf.infectedIds.includes(myId))||myInf;
    const mySide=mineInf?'infected':'survivors';
    if(career && mySide===m.winner){ career.wins=(career.wins||0)+1; if(typeof career.xp==='number'&&Number.isFinite(career.xp)){ career.xp=Math.max(0,Math.floor(career.xp))+100; career.level=1+Math.floor(career.xp/100); } } // mirror server credit only when my side won (server /login stays authoritative)
    lastInf=lastInf||{mode:'infected',infectedIds:[],infectedCount:(m.scores||{}).infected||0,survivors:(m.scores||{}).survivors||0,roundEndsInSec:0,winner:m.winner,scores:m.scores||{survivors:0,infected:0}};
    if(ui) ui.update({announcement:{text:(m.winner==='infected'?'INFECTED':'SURVIVORS')+' WIN',sub:'infection '+(m.scores||{}).survivors+' survivors - '+(m.scores||{}).infected+' infected'}});
  } else if(m.kind==='gun_advance'){ // announce-only; snap/lastGun carries the new stage
    const nm=(m.id===myId)?'YOU':((remotes.get(m.id)||{}).name||('Player '+m.id));
    if(ui) ui.update({announcement:{text:nm.toUpperCase()+' ADVANCED',sub:'stage '+(m.stage??'?')+' \u00B7 '+(m.weapon||'')}});
  } else if(m.kind==='gun_win'){
    if(career && myId && m.winner===myId){ career.wins=(career.wins||0)+1; if(typeof career.xp==='number'&&Number.isFinite(career.xp)){ career.xp=Math.max(0,Math.floor(career.xp))+100; career.level=1+Math.floor(career.xp/100); } } // mirror server credit only when I won (server /login stays authoritative)
    lastGun=lastGun||{mode:'gun',stages:['pistol','burstrifle','rifle','smg','shotgun','lmg','sniper'],ladder:m.ladder||[],winStage:m.winStage??6,winner:m.winner};
    if(lastGun&&m.winner!=null) lastGun.winner=m.winner;
    const wn=m.winner===myId?'YOU':((remotes.get(m.winner)||{}).name||('Player '+m.winner));
    if(ui) ui.update({announcement:{text:wn.toUpperCase()+' WINS',sub:'gun game'}});
  } else if(m.kind==='spawn'){
    if(m.id===myId&&typeof m.x==='number'){ me.pos={x:m.x,y:m.y,z:m.z}; me.vel={x:0,y:0,z:0}; me.alive=true; ui.setRespawn(null); }
  }
}
function sendInput(inp){
  if(!online||!ws||ws.readyState!==1) return;
  ws.send(JSON.stringify({t:'input',seq:seq++,mx:inp.mx,mz:inp.mz,jump:inp.jump,crouch:inp.crouch,sprint:inp.sprint,yaw:inp.yaw,pitch:inp.pitch,fire:inp.fire,ads:inp.ads,reload:!!inp.reload,dt:1/60,tick:lastSnapTick}));
}

ui=createUI($('ui'),cfg=>{ start(cfg); },{maps:MAPS.map(m=>({id:m.id,name:m.name})),onAuth:klunkerAuth});
window.__klunkerV2={get ready(){return !!me&&playing;},get online(){return online;},get myId(){return myId;},get me(){return me;},get map(){return map;},get remotes(){return remotes.size;},get serverTick(){return lastSnapTick;},get dom(){return lastDom;},get hp(){return lastHp;},get ctf(){return lastCtf;},get inf(){return lastInf;},get myInf(){return myInf;},get gun(){return lastGun;},get myGunStage(){return myGunStage;},get career(){return career;},get authName(){return authName;},get myTint(){return myTint;}};

document.addEventListener('keydown',e=>{ keys[e.code]=true; if(e.code==='KeyR') reloadEdge=true; });
document.addEventListener('keyup',e=>{ keys[e.code]=false; });
document.addEventListener('mousemove',e=>{
  if(document.pointerLockElement!==canvas||!playing||!me) return;
  const st=ui.getConfig().settings; const sens=0.0022*(st.sens||1)*sensFactor(me);
  yaw-=e.movementX*sens; pitch-=e.movementY*sens; pitch=clamp(pitch,-1.45,1.45);
});
document.addEventListener('mousedown',e=>{ if(e.button===2) keys.MouseRight=true; else if(e.target===canvas){ mouseDown=true; if(playing&&document.pointerLockElement!==canvas) lockPointer(); }});
document.addEventListener('mouseup',e=>{ if(e.button===2) keys.MouseRight=false; else mouseDown=false; });
document.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('click',()=>{ if(playing&&document.pointerLockElement!==canvas) lockPointer(); });

function localInput(){
  const mx=((keys.KeyD||keys.ArrowRight)?1:0)-((keys.KeyA||keys.ArrowLeft)?1:0);
  const mz=((keys.KeyW||keys.ArrowUp)?1:0)-((keys.KeyS||keys.ArrowDown)?1:0);
  const infNow=online&&!!myInf; // infected: guns disabled locally too (server ignores fire regardless)
  return { mx, mz, jump:!!keys.Space, crouch:!!(keys.ControlLeft||keys.KeyC), sprint:!!(keys.ShiftLeft||keys.ShiftRight), yaw, pitch, fire:!infNow&&mouseDown&&!!me&&me.alive, ads:!infNow&&!!keys.MouseRight&&!!me&&me.alive, now:simT, reload:reloadEdge };
}
function muzzleFx(shooterPos,dir,color){
  const mx=shooterPos.x+dir.x*0.9,my=shooterPos.y+dir.y*0.9-0.12,mz=shooterPos.z+dir.z*0.9;
  particles.push({x:mx,y:my,z:mz,vx:0,vy:0,vz:0,life:0.05,maxLife:0.05,color:0xffc966,size:0.35});
  for(let i=0;i<3;i++) particles.push({x:mx,y:my,z:mz,vx:(Math.random()-0.5)*1.5,vy:0.5,vz:(Math.random()-0.5)*1.5,life:0.3,maxLife:0.3,color:0xffb36b,size:0.08});
}
function impactFx(pt,hitPlayer){
  const n=hitPlayer?4:2;
  for(let i=0;i<n;i++) particles.push({x:pt.x,y:pt.y,z:pt.z,vx:(Math.random()-0.5)*2,vy:Math.random()*1.5,vz:(Math.random()-0.5)*2,life:0.35,maxLife:0.35,color:hitPlayer?0xff5a4a:0xffe2b0,size:0.08});
}
function remoteInterp(r,now){
  const s=r.samples; if(!s.length) return null;
  const target=now-100;
  if(s.length===1||target<=s[0].t){ const a=s[0]; return {x:a.x,y:a.y,z:a.z,yaw:a.yaw,pitch:a.pitch}; }
  let i=s.length-1; while(i>0&&s[i].t>target)i--;
  const a=s[i], b=s[Math.min(i+1,s.length-1)];
  if(b===a||b.t<=a.t) return {x:b.x,y:b.y,z:b.z,yaw:b.yaw,pitch:b.pitch};
  const t=clamp((target-a.t)/(b.t-a.t),0,1);
  return {x:lerp(a.x,b.x,t),y:lerp(a.y,b.y,t),z:lerp(a.z,b.z,t),yaw:angLerp(a.yaw,b.yaw,t),pitch:lerp(a.pitch,b.pitch,t)};
}

function spawnShotFxOffline(shooter,events){
  const eye=eyePos(shooter);
  for(const ev of events){
    if(ev.type!=='shot') continue;
    const dir=getAimDir(shooter); muzzleFx(eye,dir,0xffc966);
    for(const pel of (ev.pellets||[])){
      if(!pel.point) continue;
      tracers.push({ax:eye.x,ay:eye.y-0.1,az:eye.z,bx:pel.point.x,by:pel.point.y,bz:pel.point.z,life:1,color:shooter.id==='me'?0x7fe8ff:0xffb36b});
      impactFx(pel.point,!!pel.targetId);
    }
  }
}
function handleEventsOffline(events,shooter){
  if(!events) return;
  spawnShotFxOffline(shooter,events);
  let hitMe=false, hitMine=false, picked=false;
  for(const ev of events){ if(ev.type==='shot'){ for(const pel of ev.pellets||[]){ if(pel.targetId==='me')hitMe=true; if(shooter.id==='me'&&pel.targetId){hitMine=true; if(pel.headshot)picked=true;} } } }
  const deaths=applyHitEvents(players,events);
  for(const d of deaths){
    bump(d.killerId,'kills'); bump(d.victimId,'deaths');
    const kp=players.find(p=>p.id===d.killerId), vp=players.find(p=>p.id===d.victimId);
    ui.onKillfeed({killer:kp?kp.name:d.killerId,victim:vp?vp.name:d.victimId,weapon:d.weaponId,headshot:d.headshot});
    if(d.killerId==='me'){ ui.showHitmarker('kill'); audio.playKill(); }
    if(d.victimId==='me'){ respawnAt=simT+3; ui.setDamage(1); }
    const v=players.find(p=>p.id===d.victimId);
    if(v&&v.id!=='me'){ respawnPlayer(v,pickSpawn(v)); if(v.id.startsWith('b')){ const b=bots.find(x=>x.id===v.id); if(b){b.path=[];b.targetId=null;} } }
  }
  if(hitMine&&shooter.id==='me') ui.showHitmarker(picked?'headshot':'hit');
  if(hitMe){ ui.setDamage(0.7); audio.playHurt(); }
}

function stepSounds(dt,inp){
  const sp=Math.hypot(me.vel.x,me.vel.z);
  if(me.grounded){ footAcc+=sp*dt; if(footAcc>2.6&&sp>1){audio.playFootstep();footAcc=0;} }
  if(me.grounded&&!wasGrounded&&lastJump) audio.playLand(sp>9);
  if(!wasGrounded&&me.grounded) lastJump=false;
  if(inp.jump&&me.grounded) lastJump=true;
  wasGrounded=me.grounded;
}

function stepGame(dt){
  simT+=dt;
  if(!me) return;
  if(online){
    if(me.alive){
      const inp=localInput();
      if(reloadEdge){ inp.reload=true; }
      stepPlayer(me,inp,dt,colliders); // prediction only (no tryShoot online)
      sendInput(inp);
      // cosmetic tracer at weapon cadence, resolved against walls only
      const w=SIM_WEAPONS[me.weaponId]; const cyc=w?60/w.rpm:0.1;
      let visFire=false;
      if(w&&w.mode==='burst'){
        // Burst weapons fire burstCount pellets per press in the sim; mirror
        // that cadence here (online prediction never calls tryShoot) so the
        // tracer/audio do not machine-gun while the trigger is held.
        if(!inp.fire){ visBurstLatch=false; visBurstLeft=0; visBurstNextAt=-9; }
        else if(visBurstLeft>0&&simT>=visBurstNextAt) visFire=true;
        else if(visBurstLeft<=0&&!visBurstLatch&&simT-lastVisualShot>=cyc){ visFire=true; visBurstLeft=w.burstCount||3; }
        if(visFire){
          visBurstLeft-=1; visBurstNextAt=simT+(w.burstIntervalSec||0.083); lastVisualShot=simT;
          if(visBurstLeft<=0) visBurstLatch=true;
        }
      } else if(inp.fire&&simT-lastVisualShot>=cyc){
        visFire=true; lastVisualShot=simT;
      }
      if(visFire&&!myInf){
        const eye=eyePos(me), dir=getAimDir(me);
        const wall=raycastWorld(eye,dir,colliders,w?w.maxRange:120);
        const pt=wall?wall.point:{x:eye.x+dir.x*(w?w.maxRange:120),y:eye.y+dir.y*(w?w.maxRange:120),z:eye.z+dir.z*(w?w.maxRange:120)};
        tracers.push({ax:eye.x,ay:eye.y-0.1,az:eye.z,bx:pt.x,by:pt.y,bz:pt.z,life:1,color:0x7fe8ff});
        muzzleFx(eye,dir,0xffc966); impactFx(pt,false);
        audio.playShot(me.weaponId);
      }
      if(inp.reload) audio.playReload(me.weaponId);
      stepSounds(dt,inp);
    }
    reloadEdge=false;
  } else {
    if(me.alive){
      const inp=localInput();
      stepPlayer(me,inp,dt,colliders);
      if(inp.fire){ const ev=tryShoot(me,colliders,players,simT); if(ev&&ev[0]&&ev[0].type==='shot'){ audio.playShot(me.weaponId); handleEventsOffline(ev,me); } else if(ev&&ev[0]&&ev[0].type==='rejected'&&ev[0].reason==='empty'){ audio.playReload(me.weaponId); } }
      stepSounds(dt,inp);
    } else if(playing&&bots.length){
      if(simT>=respawnAt){ respawnPlayer(me,pickSpawn(me)); me.yaw=faceCentre(me.pos); yaw=me.yaw; pitch=0; audio.playSpawn(); }
    }
    reloadEdge=false;
    for(const bot of bots){
      const bp=bot.player; if(!bp.alive) continue;
      const inp=botTick(bot,players,colliders,dt,map);
      stepPlayer(bp,inp,dt,colliders);
      if(bot.fire){ const ev=tryShoot(bp,colliders,players,simT); if(ev&&ev[0]&&ev[0].type==='shot'){ handleEventsOffline(ev,bp); const d=Math.hypot(bp.pos.x-me.pos.x,bp.pos.z-me.pos.z); if(d<40) audio.playShot(bp.weaponId); } }
    }
  }
  for(let i=tracers.length-1;i>=0;i--){ tracers[i].life-=dt*6; if(tracers[i].life<=0) tracers.splice(i,1); }
  for(let i=particles.length-1;i>=0;i--){ const p=particles[i]; p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt; p.vy-=3*dt; p.life-=dt; if(p.life<=0) particles.splice(i,1); }
}

function frame(){
  const eye=me?eyePos(me):{x:0,y:2,z:10};
  const st=ui.getConfig().settings;
  const targetFov=(st.fov||100)*(me&&me.ads?0.62:1);
  const fovRad=targetFov*Math.PI/180;
  const bob=me&&me.grounded?Math.sin((me.bobPhase||0))*0.03:0;
  const ps=[];
  if(online){
    const now=performance.now();
    for(const r of remotes.values()){
      if(!r.alive) continue;
      const q=remoteInterp(r,now); if(!q) continue;
      ps.push({x:q.x,y:q.y,z:q.z,yaw:q.yaw,pitch:q.pitch,color:r.inf?0xd946ef:tintColor(r.tint),weapon:WEAPON_VIEW[r.weapon]||'rifle',crouch:!!r.crouch,alive:true,reload:r.reloading?0.5:0}); // infection: infected bodies magenta // KGL paints the whole soldier body from this one per-player color — tint index just selects it
    }
  } else {
    for(const p of players){
      if(p.id==='me') continue;
      const bot=bots.find(b=>b.id===p.id);
      ps.push({x:p.pos.x,y:p.pos.y,z:p.pos.z,yaw:p.yaw,pitch:p.pitch||0,color:tintColor(p.tint),weapon:WEAPON_VIEW[p.weaponId]||'rifle',crouch:!!p.crouched,alive:p.alive,reload:p.reloading?0.5:0});
    }
  }
  kgl.render({camera:{x:eye.x,y:eye.y+bob,z:eye.z,yaw,pitch,fov:fovRad},boxes:kglBoxes,boxesRef,tracers,particles,players:ps,sky:{sunYaw:-0.7}});
  if(playing&&me){
    const spread=me.ads?0.12:clamp((me.bloomDeg||0)/2+Math.hypot(me.vel.x,me.vel.z)/28,0,1);
    let scoreRows, dots;
    if(online){
      scoreRows=[{name:me.name,kills:(stats.get('me')||{}).kills||0,deaths:(stats.get('me')||{}).deaths||0,score:(stats.get('me')||{}).kills||0,ping:0,team:myTeam,inf:myInf,gunStage:myGunStage,tint:myTint,isSelf:true}];
      for(const r of remotes.values()) scoreRows.push({name:r.name,kills:r.kills||0,deaths:r.deaths||0,score:r.kills||0,ping:0,team:r.team??null,inf:!!r.inf,gunStage:(typeof r.gunStage==='number')?r.gunStage:0,tint:sanitizeTint(r.tint),isSelf:false});
      scoreRows.sort((a,b)=>b.kills-a.kills);
      dots=remotes.size?[...remotes.values()].filter(r=>r.alive).map(r=>{ const q=remoteInterp(r,performance.now()); return q?{id:r.id,x:q.x,z:q.z,team:r.team??null,inf:!!r.inf,tint:sanitizeTint(r.tint),self:false,yaw:q.yaw}:null; }).filter(Boolean):[];
      dots.push({id:myId,x:me.pos.x,z:me.pos.z,team:myTeam,inf:myInf,tint:myTint,self:true,yaw});
    } else {
      scoreRows=players.map(kin).sort((a,b)=>b.kills-a.kills);
      dots=players.filter(p=>p.alive).map(p=>({id:p.id,x:p.pos.x,z:p.pos.z,team:p.team,tint:sanitizeTint(p.tint),self:p.id==='me',yaw:p.id==='me'?yaw:p.yaw}));
    }
    const w=SIM_WEAPONS[me.weaponId];
    ui.update({health:Math.ceil(me.hp),maxHealth:me.maxHp,ammo:online?(ammoDisplay??me.ammoInMag):me.ammoInMag,reserve:w?w.reserveAmmo:0,reloading:me.reloading,weaponName:(me.weapon?me.weapon.name:me.weaponId),spread,alive:me.alive,respawnIn:me.alive?null:Math.max(0,3-(simT-deathAt)),
      players:scoreRows,selfName:me.name,myTeam,teamMode:lastGun?'gun':(lastInf?'infected':(lastCtf?'ctf':(lastHp?'hardpoint':(lastDom?'domination':(myTeam?'teams':null))))),dom:lastDom,hp:lastHp,ctf:lastCtf,inf:lastInf,myInf,gun:lastGun,myGunStage,minimap:{bounds,dots,zones:lastHp?lastHp.zones:(lastDom?lastDom.zones:null),bases:lastCtf?lastCtf.bases:null,flags:lastCtf?lastCtf.flags:null}});
    if(me.alive) ui.setRespawn(null);
  }
}
let last=performance.now(), frameN=0;
function loop(now){
  requestAnimationFrame(loop);
  let dt=(now-last)/1000; last=now; dt=clamp(dt,0,0.05);
  if(playing&&me){
    stepAcc+=dt; const h=1/60; let guard=0;
    while(stepAcc>=h&&guard++<5){ stepGame(h); stepAcc-=h; }
  }
  frame();
  if(!window.__klunkerReady) window.__klunkerReady=true;
  if(QS.get('test')&&me&&(frameN++%30===0)){
    let el=document.getElementById('testout');
    if(!el){ el=document.createElement('div'); el.id='testout'; document.body.appendChild(el); }
    el.textContent='TESTOUT '+JSON.stringify({online,myId,tick:lastSnapTick,remotes:remotes.size,x:+me.pos.x.toFixed(2),y:+me.pos.y.toFixed(2),z:+me.pos.z.toFixed(2),hp:me.hp,alive:me.alive,ammo:ammoDisplay});
  }
}
loadMap('neonside');
kgl.setQuality('high');
requestAnimationFrame(loop);
if(QS.get('autoplay')){
  setTimeout(()=>{ start({playerName:'Auto',classId:'rifleman',mapId:QS.get('map')||'neonside',mode:QS.get('mode')||'ffa',settings:{sens:1,fov:100,volume:0,quality:'HIGH'}}); if(QS.get('walk')) keys.KeyW=true; },300);
}
