import { ARENA_CONFIG } from '../config.js';

// Fall fade is mapped over a span STRETCHED well past the elimination depth:
// it starts at the hips depth where the 75% fall-audio gate trips (~-1.5,
// ~-2.4 on railway whose level is -0.9) and would only complete at -60.
// Elimination still fires at killY (-30) after only ~1.7s of fall, so at
// killY progress is ~0.49 (gain ~0.46, low-pass ~2.4 kHz) — the clip is
// still clearly audible there instead of fully faded/muffled. On top of
// that, the stop at elimination is deferred until the clip has been
// audible for FALL_MIN_AUDIBLE_SEC (gain/filter hold their last fade
// values during the short tail, then ramp out), so every fall clip gets
// at least 2s of audibility even though the fall itself ends sooner.
const FALL_START_Y = -1.5;
const FALL_END_Y = ARENA_CONFIG.killY - 30; // -60
const FALL_MIN_AUDIBLE_SEC = 2.0;

// Per-fighter fall-clip volume multipliers (default 1). PATHAAN (slot 4)
// plays a touch louder in the fall only — lift clip unchanged.
const FALL_GAIN_SCALE = { 4: 1.4 };

const CHARACTER_SOUNDS = {
  0: {
    // P1 — CHAI WALA
    lift: 'src/audio/p6_lift.mp3',
    fall: 'src/audio/p6_fall.mp3',
  },
  1: {
    // P2 — KBC Wala (gym_anna)
    lift: 'src/audio/p2_lift.mp3',
    fall: 'src/audio/p2_fall.mp3',
  },
  2: {
    // P3 — Dhai Kilo Ka Haath (filmy_hero)
    lift: 'src/audio/p3_lift.mp3',
    fall: 'src/audio/p3_fall.mp3',
  },
  3: {
    // P4 — CHAMPAK CHACHA
    lift: 'src/audio/p5_lift.mp3',
    fall: 'src/audio/p5_fall.mp3',
  },
  4: {
    // P5 — PATHAAN
    lift: 'src/audio/p4_lift.mp3',
    fall: 'src/audio/p4_fall.mp3',
  },
};

/**
 * Lightweight Web Audio API manager.
 * Handles event-based playback, browser autoplay unlocking, and per-fighter
 * low-pass + gain fades for fighters falling off the rooftop arena.
 */
export function createAudioManager() {
  let ctx = null;
  let unlocked = false;
  let disposed = false;

  // Decoded AudioBuffers keyed by slotIndex -> { lift, fall }
  const buffers = {};
  // Active falling sound per slotIndex so multiple fighters can fall simultaneously
  const activeFalls = new Map(); // slotIndex -> { source, filter, gain }

  // --- Settings-driven volume buses: voices / sfx / music -> master -> out.
  // Applied live from the Settings screen (see src/ui/settings.js).
  let volumes = { master: 1, music: 0.35, sfx: 1, voice: 1, muted: false };
  let masterGain = null, sfxBus = null, voiceBus = null, musicBus = null;

  function ensureBuses() {
    if (!ctx || masterGain) return;
    masterGain = ctx.createGain();
    masterGain.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.connect(masterGain);
    voiceBus = ctx.createGain(); voiceBus.connect(masterGain);
    musicBus = ctx.createGain(); musicBus.connect(masterGain);
    applyVolumes(true);
  }
  function applyVolumes(immediate) {
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    const set = (param, v) => {
      if (immediate) param.value = v;
      else param.setTargetAtTime(v, t, 0.03);
    };
    set(masterGain.gain, volumes.muted ? 0 : volumes.master);
    set(sfxBus.gain, volumes.sfx);
    set(voiceBus.gain, volumes.voice);
    set(musicBus.gain, volumes.music * 0.9);
  }
  function setVolumes(patch) {
    volumes = { ...volumes, ...patch };
    for (const k of ['master', 'music', 'sfx', 'voice']) {
      volumes[k] = Math.max(0, Math.min(1, Number(volumes[k]) || 0));
    }
    volumes.muted = !!volumes.muted;
    if (ctx) applyVolumes(false);
    if (unlocked && volumes.music > 0 && !volumes.muted) startMusic();
    else if (volumes.music === 0 || volumes.muted) stopMusic();
  }
  function getVolumes() { return { ...volumes }; }

  // --- Lightweight procedural background music (no audio assets): a quiet
  // tanpura-style drone + dhol-ish pulse + sparse pentatonic plucks,
  // scheduled with lookahead so it costs almost no CPU.
  const MUSIC_STEP_SEC = 60 / 96 / 2; // eighth notes at 96 BPM
  const MUSIC_SCALE = [220, 261.63, 293.66, 329.63, 392, 440, 523.25];
  const MUSIC_MELODY = [
    0, -1, 2, -1, 4, -1, 2, 1,
    0, -1, 2, -1, 3, -1, 1, -1,
    0, -1, 2, -1, 4, -1, 5, -1,
    4, -1, 2, -1, 1, -1, -1, -1,
  ];
  let musicTimer = null, musicNextTime = 0, musicStep = 0;
  let droneNodes = null, musicNoise = null;

  function startDrone() {
    if (!ctx || droneNodes) return;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    g.connect(musicBus);
    const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 110;
    const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 220;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    o1.connect(g); o2.connect(g2); g2.connect(g);
    o1.start(); o2.start();
    droneNodes = { g, o1, o2 };
  }
  function stopDrone() {
    if (!droneNodes) return;
    try { droneNodes.o1.stop(); droneNodes.o2.stop(); } catch { }
    try { droneNodes.g.disconnect(); } catch { }
    droneNodes = null;
  }
  function scheduleMusicStep(step, t) {
    if (!ctx) return;
    const m = step % 8;
    // Dhol pulse: deep hit on 0, lighter on 3 and 6.
    if (m === 0 || m === 3 || m === 6) {
      const deep = m === 0;
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(deep ? 150 : 120, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.11);
      og.gain.setValueAtTime(deep ? 0.5 : 0.3, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(og); og.connect(musicBus);
      osc.start(t); osc.stop(t + 0.15);
    }
    // Sparse pluck melody.
    const idx = MUSIC_MELODY[step % MUSIC_MELODY.length];
    if (idx >= 0) {
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = MUSIC_SCALE[idx];
      og.gain.setValueAtTime(0.16, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(og); og.connect(musicBus);
      osc.start(t); osc.stop(t + 0.25);
    }
  }
  function startMusic() {
    if (!ctx || musicTimer || disposed) return;
    startDrone();
    musicNextTime = ctx.currentTime + 0.08;
    musicStep = 0;
    musicTimer = setInterval(() => {
      if (!ctx || disposed) { stopMusic(); return; }
      while (musicNextTime < ctx.currentTime + 0.3) {
        if (volumes.music > 0 && !volumes.muted) scheduleMusicStep(musicStep, musicNextTime);
        musicStep++;
        musicNextTime += MUSIC_STEP_SEC;
      }
    }, 90);
  }
  function stopMusic() {
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
    stopDrone();
  }

  function ensureContext() {
    if (disposed) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => { });
    }
    ensureBuses();
    return ctx;
  }

  async function loadBuffer(slotIndex, key) {
    const soundSet = CHARACTER_SOUNDS[slotIndex];
    if (!soundSet || !soundSet[key]) return null;

    const audioCtx = ensureContext();
    if (!audioCtx) return null;

    if (!buffers[slotIndex]) {
      buffers[slotIndex] = { lift: null, fall: null };
    }
    if (buffers[slotIndex][key]) return buffers[slotIndex][key];

    const url = soundSet[key];
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
      const arr = await res.arrayBuffer();
      if (disposed) return null;
      buffers[slotIndex][key] = await audioCtx.decodeAudioData(arr);
      return buffers[slotIndex][key];
    } catch (err) {
      console.warn(`[Audio] Failed to load ${url}:`, err);
      return null;
    }
  }

  function unlock() {
    if (unlocked || disposed) return;
    unlocked = true;
    ensureContext();
    // Preload all configured fighter clips once the user interacts
    for (const slotStr of Object.keys(CHARACTER_SOUNDS)) {
      const slotIndex = Number(slotStr);
      loadBuffer(slotIndex, 'lift');
      loadBuffer(slotIndex, 'fall');
    }
    if (volumes.music > 0 && !volumes.muted) startMusic();
  }

  window.addEventListener('keydown', unlock, { passive: true });
  window.addEventListener('pointerdown', unlock, { passive: true });

  function playLift(slotIndex) {
    if (disposed || !CHARACTER_SOUNDS[slotIndex]) return;
    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const start = (buf) => {
      if (!buf || disposed) return;
      const source = audioCtx.createBufferSource();
      source.buffer = buf;

      const gain = audioCtx.createGain();
      gain.gain.value = 0.9;

      source.connect(gain);
      gain.connect(voiceBus || audioCtx.destination);
      source.start(0);
    };

    const cached = buffers[slotIndex]?.lift;
    if (cached) {
      start(cached);
    } else {
      loadBuffer(slotIndex, 'lift').then(start);
    }
  }

  function startFall(slotIndex) {
    if (disposed || !CHARACTER_SOUNDS[slotIndex]) return;
    if (activeFalls.has(slotIndex)) return; // Already falling — never restart mid-fall

    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const start = (buf) => {
      if (!buf || disposed || activeFalls.has(slotIndex)) return;
      const source = audioCtx.createBufferSource();
      source.buffer = buf;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 18000;
      filter.Q.value = 0.7;

      const gain = audioCtx.createGain();
      const gainScale = FALL_GAIN_SCALE[slotIndex] ?? 1;
      gain.gain.value = gainScale;

      source.connect(filter);
      filter.connect(gain);
      gain.connect(voiceBus || audioCtx.destination);

      source.onended = () => {
        const entry = activeFalls.get(slotIndex);
        if (entry && entry.source === source) {
          activeFalls.delete(slotIndex);
        }
      };

      activeFalls.set(slotIndex, { source, filter, gain, gainScale, startedAt: audioCtx.currentTime });
      source.start(0);
    };

    const cached = buffers[slotIndex]?.fall;
    if (cached) {
      start(cached);
    } else {
      loadBuffer(slotIndex, 'fall').then(start);
    }
  }

  function updateFall(slotIndex, y) {
    const entry = activeFalls.get(slotIndex);
    if (!entry || !ctx) return;

    const span = FALL_START_Y - FALL_END_Y;
    const progress = Math.max(0, Math.min(1, (FALL_START_Y - y) / span));
    const now = ctx.currentTime;

    // Smoothly fade volume down over the stretched span (see FALL_END_Y):
    // at killY progress is only ~0.49, so the clip stays clearly audible
    // until elimination, which defers the stop to the 2s minimum-audible
    // mark (stopFall's ramp-out).
    const targetGain = Math.max(0, 1 - progress) ** 1.15 * (entry.gainScale ?? 1);
    entry.gain.gain.setTargetAtTime(targetGain, now, 0.05);

    // Exponentially sweep low-pass cutoff from 18 kHz -> 280 Hz (increasingly muffled)
    const minFreq = 280;
    const maxFreq = 18000;
    const targetFreq = maxFreq * Math.pow(minFreq / maxFreq, progress);
    entry.filter.frequency.setTargetAtTime(targetFreq, now, 0.04);

    if (progress >= 1) {
      stopFall(slotIndex);
    }
  }

  // opts.minAudibleSec (eliminated only): hold the last fade gain/filter
  // until the clip has been audible that long, then ramp out — guarantees
  // FALL_MIN_AUDIBLE_SEC of audibility even though elimination (~1.7s after
  // the gate) comes first. All other stops (recovered/reset/dispose) are
  // immediate-ish (short ramp only).
  function stopFall(slotIndex, opts) {
    if (slotIndex === undefined) {
      for (const slot of Array.from(activeFalls.keys())) {
        stopFall(slot, opts);
      }
      return;
    }

    const entry = activeFalls.get(slotIndex);
    if (!entry) return;

    activeFalls.delete(slotIndex);

    const { source, filter, gain } = entry;
    let stopScheduled = false;
    let cleanupDelayMs = 220;
    try {
      if (ctx) {
        const now = ctx.currentTime;
        let rampAt = now;
        if (opts?.minAudibleSec && entry.startedAt != null) {
          rampAt = Math.max(now, entry.startedAt + opts.minAudibleSec);
        }
        // Deferred tail: no new gain events until rampAt, so gain/filter
        // hold their last fade values; then ramp to silence and stop.
        gain.gain.setTargetAtTime(0.0001, rampAt, 0.04);
        source.stop(rampAt + 0.18);
        cleanupDelayMs = Math.max(220, (rampAt - now) * 1000 + 350);
      } else {
        source.stop();
      }
      stopScheduled = true;
    } catch {
      // Source may already be stopped / ended naturally
    }
    setTimeout(() => {
      try {
        if (!stopScheduled) { try { source.stop(); } catch { } }
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Already disconnected / context closed
      }
    }, cleanupDelayMs);
  }

  let _noiseBuffer = null;
  const lastImpactAt = {};

  // Synthesized impact thuds (no audio assets): a pitch-dropping sine thump
  // plus a short filtered noise snap, through the same unlocked context and
  // lifecycle as the lift/fall clips. Throttled per kind so chains of hits
  // can't stack into clipping.
  function playImpact(kind = 'hit', strength = 1) {
    if (disposed) return;
    const audioCtx = ensureContext();
    if (!audioCtx || audioCtx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - (lastImpactAt[kind] || 0) < 70) return;
    lastImpactAt[kind] = nowMs;

    const s = Math.max(0.15, Math.min(1.2, strength));
    const t = audioCtx.currentTime;

    const osc = audioCtx.createOscillator();
    const og = audioCtx.createGain();
    const f0 = kind === 'heavy' ? 150 : kind === 'soft' ? 105 : 130;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0 * 1.7, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(38, f0 * 0.5), t + 0.12);
    og.gain.setValueAtTime(0.45 * s, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(og);
    og.connect(sfxBus || audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.16);

    if (! _noiseBuffer) {
      const len = Math.floor(audioCtx.sampleRate * 0.07);
      _noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const ch = _noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = audioCtx.createBufferSource();
    src.buffer = _noiseBuffer;
    const flt = audioCtx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = kind === 'heavy' ? 900 : kind === 'soft' ? 700 : 1700;
    const ng = audioCtx.createGain();
    ng.gain.value = (kind === 'soft' ? 0.22 : 0.42) * s;
    src.connect(flt);
    flt.connect(ng);
    ng.connect(sfxBus || audioCtx.destination);
    src.start(t);
  }

  function handleCombatEvent(ev) {
    if (!ev) return;
    switch (ev.type) {
      case 'grab':
        playLift(ev.victim);
        break;
      case 'punch':
        playImpact('hit', 0.65 + 0.55 * (ev.strength ?? 0.7));
        break;
      case 'throw':
        playImpact('heavy', 0.6 + 0.4 * (ev.strength ?? 1));
        break;
      case 'special_hit':
        playImpact('heavy', 1.05);
        break;
      case 'land':
        playImpact('soft', 0.35 + 0.65 * (ev.strength ?? 0.5));
        break;
      case 'escape':
        playImpact('soft', 0.6);
        break;
      case 'fall_start':
        startFall(ev.victim);
        break;
      case 'fall_update':
        updateFall(ev.victim, ev.y);
        break;
      case 'eliminated':
        // Keep the clip audible for the guaranteed minimum even though
        // elimination comes first (see stopFall opts.minAudibleSec).
        stopFall(ev.victim, { minAudibleSec: FALL_MIN_AUDIBLE_SEC });
        break;
      case 'fall_recovered':
        stopFall(ev.victim);
        break;
      case 'reset':
        stopFall();
        break;
      default:
        break;
    }
  }

  function dispose() {
    disposed = true;
    stopMusic();
    window.removeEventListener('keydown', unlock);
    window.removeEventListener('pointerdown', unlock);
    stopFall();
    if (ctx) {
      ctx.close().catch(() => { });
      ctx = null;
    }
  }

  return {
    playLift,
    startFall,
    updateFall,
    stopFall,
    handleCombatEvent,
    setVolumes,
    getVolumes,
    dispose,
  };
}