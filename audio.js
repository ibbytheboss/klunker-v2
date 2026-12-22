// Klunker.io procedural audio. Vanilla WebAudio, no assets, no external URLs.

export function createAudio() {
  let ctx = null, master = null, noiseBuffer = null;
  let muted = false, volume = 0.8;

  const detuneCycle = [0.97, 1.0, 1.03, 0.985, 1.015, 0.99, 1.02, 0.98];
  let shotCounter = 0;
  const nextDetune = () => detuneCycle[(shotCounter++) % detuneCycle.length];

  function ensureContext() {
    try {
      if (ctx) return ctx;
      if (typeof window === 'undefined') return null;
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 18; comp.ratio.value = 8;
      comp.attack.value = 0.003; comp.release.value = 0.18;
      comp.connect(ctx.destination);
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(comp);
      return ctx;
    } catch { ctx = null; master = null; return null; }
  }

  function applyVolume() {
    try {
      if (ctx && master) master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.01);
    } catch {}
  }

  function resumeContext() {
    try {
      const ac = ensureContext();
      if (!ac) return null;
      if (ac.state === 'suspended') {
        const p = ac.resume();
        if (p && p.catch) p.catch(() => {});
      }
      return ac;
    } catch { return null; }
  }

  function getNoiseBuffer() {
    try {
      if (noiseBuffer || !ctx) return noiseBuffer;
      const len = Math.floor(ctx.sampleRate);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      return noiseBuffer;
    } catch { return null; }
  }

  function envelope(node, t, peak, dur) {
    const p = Math.max(0.0001, peak), d = Math.max(0.01, dur);
    node.gain.setValueAtTime(0.0001, t);
    node.gain.exponentialRampToValueAtTime(p, t + 0.002);
    node.gain.exponentialRampToValueAtTime(0.0001, t + d);
  }

  function noiseBurst(o = {}) {
    try {
      if (!resumeContext() || !master) return;
      const { dur = 0.1, filterType = 'bandpass', freqFrom = 1000, freqTo = null,
        Q = 0.8, gain = 0.2, when = 0, detune = 1, dest = null } = o;
      const buf = getNoiseBuffer(); if (!buf) return;
      const t = ctx.currentTime + Math.max(0, when), d = Math.max(0.01, dur);
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true; src.playbackRate.value = detune;
      const f = ctx.createBiquadFilter();
      f.type = filterType; f.Q.value = Q;
      f.frequency.setValueAtTime(Math.max(20, freqFrom * detune), t);
      if (freqTo != null) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo * detune), t + d);
      const g = ctx.createGain(); envelope(g, t, gain, d);
      src.connect(f); f.connect(g); g.connect(dest || master);
      src.start(t, Math.random() * 0.5); src.stop(t + d + 0.05);
    } catch {}
  }

  function tone(o = {}) {
    try {
      if (!resumeContext() || !master) return;
      const { type = 'sine', from = 440, to = null, dur = 0.1, gain = 0.15,
        when = 0, detune = 1, dest = null, filterType = null, filterFreq = null } = o;
      const t = ctx.currentTime + Math.max(0, when), d = Math.max(0.01, dur);
      const osc = ctx.createOscillator(); osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, from * detune), t);
      if (to != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to * detune), t + d);
      const g = ctx.createGain(); envelope(g, t, gain, d);
      if (filterType && filterFreq) {
        const f = ctx.createBiquadFilter();
        f.type = filterType; f.frequency.value = filterFreq;
        osc.connect(f); f.connect(g);
      } else osc.connect(g);
      g.connect(dest || master);
      osc.start(t); osc.stop(t + d + 0.05);
    } catch {}
  }

  function makeEchoSend() {
    // Dry input also feeds a feedback delay; wet return is quiet (0.12).
    const input = ctx.createGain(); input.gain.value = 1; input.connect(master);
    const delay = ctx.createDelay(1.0); delay.delayTime.value = 0.18;
    const fb = ctx.createGain(); fb.gain.value = 0.25;
    const wet = ctx.createGain(); wet.gain.value = 0.12;
    input.connect(delay); delay.connect(fb); fb.connect(delay);
    delay.connect(wet); wet.connect(master);
    return input;
  }

  function ready() {
    if (muted) return false;
    resumeContext();
    return Boolean(ctx && master);
  }

  // --- public state ---------------------------------------------------------
  function resume() { try { resumeContext(); } catch {} }
  function setMuted(v) { muted = Boolean(v); applyVolume(); return muted; }
  function toggleMute() { muted = !muted; applyVolume(); return muted; }
  function isMuted() { return muted; }
  function setVolume(v) {
    const n = Number(v);
    if (Number.isFinite(n)) volume = Math.min(1, Math.max(0, n));
    applyVolume(); return volume;
  }

  // --- weapons --------------------------------------------------------------
  function playShot(weapon) {
    try {
      if (!ready()) return;
      const detune = nextDetune();
      switch (weapon) {
        case 'smg':
          noiseBurst({ dur: 0.06, filterType: 'bandpass', freqFrom: 2600, freqTo: 700, Q: 0.9, gain: 0.32, detune });
          tone({ type: 'triangle', from: 240, to: 90, dur: 0.05, gain: 0.16, detune });
          break;
        case 'pistol':
          noiseBurst({ dur: 0.05, filterType: 'highpass', freqFrom: 1400, Q: 0.7, gain: 0.38, detune });
          tone({ type: 'square', from: 300, to: 110, dur: 0.07, gain: 0.2, detune });
          break;
        case 'shotgun':
          noiseBurst({ dur: 0.3, filterType: 'lowpass', freqFrom: 1200, freqTo: 200, Q: 0.5, gain: 0.65, detune });
          tone({ type: 'sine', from: 110, to: 28, dur: 0.35, gain: 0.55, detune });
          noiseBurst({ dur: 0.05, filterType: 'bandpass', freqFrom: 900, Q: 1, gain: 0.18, when: 0.18, detune });
          noiseBurst({ dur: 0.06, filterType: 'bandpass', freqFrom: 650, Q: 1, gain: 0.22, when: 0.26, detune });
          break;
        case 'sniper': {
          const echo = makeEchoSend();
          noiseBurst({ dur: 0.04, filterType: 'highpass', freqFrom: 1800, Q: 0.7, gain: 0.5, detune, dest: echo });
          noiseBurst({ dur: 0.25, filterType: 'bandpass', freqFrom: 3200, freqTo: 300, Q: 0.8, gain: 0.5, detune, dest: echo });
          tone({ type: 'sine', from: 130, to: 24, dur: 0.5, gain: 0.55, detune });
          break;
        }
        case 'rifle':
        default: // unknown ids fall back to rifle
          noiseBurst({ dur: 0.1, filterType: 'bandpass', freqFrom: 2000, freqTo: 500, Q: 0.7, gain: 0.45, detune });
          tone({ type: 'square', from: 180, to: 60, dur: 0.08, gain: 0.22, detune });
          break;
      }
    } catch {}
  }

  function reloadStage(when, noiseFreq, from, to, scale) {
    noiseBurst({ dur: 0.045, filterType: 'bandpass', freqFrom: noiseFreq, Q: 1.1, gain: 0.24 * scale, when });
    tone({ type: 'square', from, to, dur: 0.055, gain: 0.17 * scale, when });
  }

  function playReload(weapon) {
    try {
      if (!ready()) return;
      const sniper = weapon === 'sniper';
      reloadStage(0, 1200, 220, 130, 1.0);                    // mag out
      reloadStage(sniper ? 0.2 : 0.14, 900, 180, 110, 1.05);  // mag in
      reloadStage(sniper ? 0.45 : 0.3, 1800, 340, 190, 1.15); // lock
      if (weapon === 'shotgun') {                              // extra pump +0.45s
        noiseBurst({ dur: 0.09, filterType: 'lowpass', freqFrom: 800, Q: 0.8, gain: 0.28, when: 0.45 });
        tone({ type: 'square', from: 150, to: 85, dur: 0.08, gain: 0.16, when: 0.45 });
      }
    } catch {}
  }

  // --- feedback / movement ----------------------------------------------------
  function playHit() {
    try {
      if (!ready()) return;
      tone({ type: 'triangle', from: 1400, to: 1150, dur: 0.05, gain: 0.18 });
      noiseBurst({ dur: 0.03, filterType: 'highpass', freqFrom: 2800, Q: 0.7, gain: 0.07 });
    } catch {}
  }

  function playHeadshot() {
    try {
      if (!ready()) return;
      tone({ type: 'sine', from: 2300, dur: 0.25, gain: 0.16 });
      tone({ type: 'sine', from: 3450, dur: 0.25, gain: 0.09 });
    } catch {}
  }

  function playKill() {
    try {
      if (!ready()) return;
      noiseBurst({ dur: 0.03, filterType: 'highpass', freqFrom: 2400, Q: 0.7, gain: 0.1 });
      tone({ type: 'triangle', from: 660, dur: 0.09, gain: 0.18 });
      tone({ type: 'triangle', from: 990, dur: 0.16, gain: 0.18, when: 0.08 });
    } catch {}
  }

  function playHurt() {
    try {
      if (!ready()) return;
      tone({ type: 'sawtooth', from: 170, to: 80, dur: 0.16, gain: 0.22, filterType: 'lowpass', filterFreq: 600 });
      tone({ type: 'sine', from: 90, to: 40, dur: 0.16, gain: 0.3 });
    } catch {}
  }

  function playFootstep(variant = 0) {
    try {
      if (!ready()) return;
      const factors = [1.0, 0.82, 1.18, 0.92, 1.3, 0.88];
      const idx = Math.abs(Math.floor(Number(variant) || 0)) % factors.length;
      const freq = Math.min(700, Math.max(400, 520 * factors[idx]));
      noiseBurst({ dur: 0.07, filterType: 'lowpass', freqFrom: freq, Q: 0.6, gain: 0.1 });
    } catch {}
  }

  function playJump() {
    try {
      if (!ready()) return;
      noiseBurst({ dur: 0.12, filterType: 'bandpass', freqFrom: 300, freqTo: 900, Q: 1.2, gain: 0.13 });
    } catch {}
  }

  function playLand(hard = false) {
    try {
      if (!ready()) return;
      tone({ type: 'sine', from: 120, to: 40, dur: hard ? 0.22 : 0.14, gain: hard ? 0.45 : 0.26 });
      noiseBurst({ dur: hard ? 0.16 : 0.09, filterType: 'lowpass', freqFrom: 520, Q: 0.7, gain: hard ? 0.4 : 0.22 });
      if (hard) noiseBurst({ dur: 0.08, filterType: 'bandpass', freqFrom: 1800, Q: 0.9, gain: 0.18, when: 0.02 });
    } catch {}
  }

  function playClick() {
    try { if (ready()) tone({ type: 'square', from: 850, dur: 0.04, gain: 0.08 }); } catch {}
  }

  function playSpawn() {
    try { if (ready()) tone({ type: 'square', from: 200, to: 900, dur: 0.18, gain: 0.13 }); } catch {}
  }

  function playCountdown(final = false) {
    try {
      if (!ready()) return;
      tone(final
        ? { type: 'square', from: 1320, dur: 0.35, gain: 0.14 }
        : { type: 'square', from: 880, dur: 0.12, gain: 0.12 });
    } catch {}
  }

  return {
    resume, setMuted, toggleMute, isMuted, setVolume,
    playShot, playReload, playHit, playHeadshot, playKill,
    playFootstep, playJump, playLand, playHurt,
    playClick, playSpawn, playCountdown,
  };
}
