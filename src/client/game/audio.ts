// Sound effects and music synthesized with Web Audio (no audio files). Silent until the first tap.
import type { WeaponId } from '../../shared/weapons';
import { settings } from '../settings';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let loops: Record<'storm' | 'wind' | 'engine' | 'air', GainNode | null> = { storm: null, wind: null, engine: null, air: null };
let muted = (() => {
  try {
    return localStorage.getItem('hundred-muted') === '1';
  } catch {
    return false;
  }
})();
const MASTER = 0.65;
const listeners = new Set<(m: boolean) => void>();

const vol = () => {
  const s = settings.get();
  return { sfx: (s.sfx / 100) * 1.0, music: (s.music / 100) * 0.55 };
};

const ensure = (): AudioContext | null => {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    sfxBus = ctx.createGain();
    musicBus = ctx.createGain();
    const v = vol();
    sfxBus.gain.value = v.sfx;
    musicBus.gain.value = v.music;
    sfxBus.connect(master);
    musicBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    settings.subscribe(() => {
      if (!ctx || !sfxBus || !musicBus) return;
      const nv = vol();
      sfxBus.gain.setTargetAtTime(nv.sfx, ctx.currentTime, 0.05);
      musicBus.gain.setTargetAtTime(nv.music, ctx.currentTime, 0.05);
    });
  } catch {
    ctx = null;
  }
  return ctx;
};

const tone = (freq: number, dur: number, type: OscillatorType, v: number, slideTo?: number, delay = 0, bus: GainNode | null = sfxBus) => {
  const c = ensure();
  if (!c || !bus || muted || v <= 0.001) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + dur + 0.05);
};

const noise = (dur: number, freq: number, q: number, v: number, opts: { slideTo?: number; type?: BiquadFilterType; delay?: number; attack?: number } = {}) => {
  const c = ensure();
  if (!c || !sfxBus || !noiseBuf || muted || v <= 0.002) return;
  const t = c.currentTime + (opts.delay ?? 0);
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = opts.type ?? 'bandpass';
  f.frequency.setValueAtTime(freq, t);
  if (opts.slideTo) f.frequency.exponentialRampToValueAtTime(opts.slideTo, t + dur);
  f.Q.value = q;
  const g = c.createGain();
  const a = opts.attack ?? 0.002;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(sfxBus);
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur + 0.05);
};

const loop = (name: keyof typeof loops): GainNode | null => {
  const c = ensure();
  if (!c || !sfxBus || !noiseBuf) return null;
  const hit = loops[name];
  if (hit) return hit;
  const g = c.createGain();
  g.gain.value = 0;
  if (name === 'engine') {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 300;
    for (const hz of [58, 61]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(f);
      o.start();
    }
    f.connect(g).connect(sfxBus);
  } else {
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = name === 'storm' ? 'lowpass' : name === 'air' ? 'lowpass' : 'bandpass';
    f.frequency.value = name === 'storm' ? 380 : name === 'air' ? 700 : 900;
    f.Q.value = 0.6;
    src.connect(f).connect(g).connect(sfxBus);
    src.start();
  }
  loops = { ...loops, [name]: g };
  return g;
};

const setLoop = (name: keyof typeof loops, level: number) => {
  const g = loop(name);
  if (!g || !ctx) return;
  g.gain.setTargetAtTime(muted ? 0 : level, ctx.currentTime, 0.2);
};

// ---------------------------------------------------------------- music

type MusicMode = 'off' | 'menu' | 'plane';
let musicMode: MusicMode = 'off';
let musicTimer = 0;
let nextBeat = 0;
let beat = 0;
const BPM = 84;
// A minor, F, C, G: two bars each.
const CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [48, 52, 55],
  [55, 59, 62],
];
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

const voice = (freq: number, t: number, dur: number, type: OscillatorType, v: number, attack: number, cutoff: number) => {
  if (!ctx || !musicBus) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const f = ctx.createBiquadFilter();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.detune.setValueAtTime((Math.random() - 0.5) * 8, t);
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cutoff, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(musicBus);
  o.start(t);
  o.stop(t + dur + 0.1);
};

const scheduleMusic = () => {
  if (!ctx || musicMode === 'off') return;
  const spb = 60 / BPM;
  while (nextBeat < ctx.currentTime + 0.4) {
    const t = nextBeat;
    const bar = Math.floor(beat / 4);
    const chord = CHORDS[Math.floor(bar / 2) % CHORDS.length];
    const inBar = beat % 4;
    if (!muted) {
      if (inBar === 0 && bar % 2 === 0) for (const n of chord) voice(hz(n), t, spb * 8.2, 'triangle', 0.05, 0.9, 1400);
      voice(hz(chord[0] - 12), t, spb * 0.9, 'sine', musicMode === 'plane' ? 0.12 : 0.09, 0.02, 400);
      if (musicMode === 'menu') {
        voice(hz(chord[beat % 3] + 12), t, spb * 0.45, 'triangle', 0.035, 0.005, 2600);
        voice(hz(chord[(beat + 1) % 3] + 12), t + spb / 2, spb * 0.45, 'triangle', 0.025, 0.005, 2600);
      }
      if (inBar === 0 || inBar === 2) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.setValueAtTime(70, t);
        o.frequency.exponentialRampToValueAtTime(38, t + 0.18);
        g.gain.setValueAtTime(musicMode === 'plane' ? 0.22 : 0.14, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        if (musicBus) o.connect(g).connect(musicBus);
        o.start(t);
        o.stop(t + 0.25);
      }
    }
    nextBeat += spb;
    beat++;
  }
};

let heartTimer = 0;
let heartLevel = 0;
const beat2 = () => {
  if (!heartLevel || muted) return;
  tone(55, 0.16, 'sine', 0.35 + heartLevel * 0.1, 40, 0, musicBus);
  tone(50, 0.14, 'sine', 0.25 + heartLevel * 0.1, 38, 0.18, musicBus);
};

let gunsThisFrame = 0;
let stepsThisFrame = 0;

export type Surface = 'grass' | 'sand' | 'snow' | 'water' | 'road' | 'ash' | 'bush';

export const audio = {
  /** Call from a tap or click so the browser allows sound. */
  unlock() {
    const c = ensure();
    if (c && c.state === 'suspended') void c.resume();
  },
  isMuted: () => muted,
  setMuted(m: boolean) {
    muted = m;
    try {
      localStorage.setItem('hundred-muted', m ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    if (master && ctx) master.gain.setTargetAtTime(m ? 0 : MASTER, ctx.currentTime, 0.02);
    listeners.forEach((fn) => fn(m));
  },
  onMute(fn: (m: boolean) => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  /** Background music: calm in the menus, tenser in the plane, none in the fight. */
  music(mode: MusicMode) {
    if (mode === musicMode) return;
    const c = ensure();
    musicMode = mode;
    if (!c) return;
    if (mode === 'off') {
      window.clearInterval(musicTimer);
      musicTimer = 0;
      return;
    }
    if (!musicTimer) {
      nextBeat = c.currentTime + 0.1;
      musicTimer = window.setInterval(scheduleMusic, 120);
    }
  },
  /** Called once per frame so a big firefight doesn't turn into noise. */
  frame() {
    gunsThisFrame = 0;
    stepsThisFrame = 0;
  },
  click: () => tone(660, 0.05, 'triangle', 0.1),
  /** A gunshot; `dist` in metres from you (0 = yours). */
  gun(w: WeaponId, dist: number) {
    if (gunsThisFrame > 5) return;
    gunsThisFrame++;
    const k = Math.max(0, 1 - dist / 90);
    if (k <= 0.03) return;
    const v = k * k;
    const far = dist > 25;
    switch (w) {
      case 'fists':
        noise(0.08, 300, 1, 0.3 * v, { type: 'lowpass' });
        break;
      case 'pistol':
        noise(0.09, far ? 900 : 2200, 0.9, 0.55 * v);
        noise(0.14, 180, 1, 0.45 * v, { type: 'lowpass' });
        break;
      case 'smg':
        noise(0.06, far ? 1100 : 2600, 1, 0.42 * v);
        noise(0.08, 220, 1, 0.3 * v, { type: 'lowpass' });
        break;
      case 'rifle':
        noise(0.1, far ? 800 : 1900, 0.8, 0.6 * v);
        noise(0.22, 140, 1, 0.55 * v, { type: 'lowpass' });
        break;
      case 'shotgun':
        noise(0.3, 120, 0.8, 0.8 * v, { type: 'lowpass' });
        noise(0.12, 1400, 0.7, 0.5 * v);
        break;
      case 'sniper':
        noise(0.12, 2400, 0.7, 0.75 * v);
        noise(0.6, 110, 0.9, 0.7 * v, { type: 'lowpass', slideTo: 60 });
        break;
    }
  },
  /** A footstep; quieter for you, and enemies' steps tell you someone is close. */
  step(surface: Surface, dist: number, mine: boolean) {
    if (stepsThisFrame > 3) return;
    const k = mine ? 0.5 : Math.max(0, 1 - dist / 22);
    if (k <= 0.05) return;
    stepsThisFrame++;
    const v = (mine ? 0.09 : 0.16) * k;
    const jitter = 0.85 + Math.random() * 0.3;
    if (surface === 'water') noise(0.16, 900 * jitter, 0.8, v * 1.6, { slideTo: 400 });
    else if (surface === 'bush') noise(0.22, 2400 * jitter, 0.7, v * 1.4, { attack: 0.04 });
    else if (surface === 'snow') noise(0.09, 2600 * jitter, 1.4, v * 1.2);
    else if (surface === 'sand' || surface === 'ash') noise(0.08, 3200 * jitter, 0.9, v);
    else if (surface === 'road') noise(0.05, 1500 * jitter, 2.2, v * 1.1);
    else noise(0.06, 700 * jitter, 1.1, v);
  },
  impact(dist: number) {
    const k = Math.max(0, 1 - dist / 40);
    if (k > 0.05) noise(0.06, 1200 + Math.random() * 800, 2, 0.12 * k);
  },
  casing() {
    tone(3800 + Math.random() * 900, 0.05, 'triangle', 0.025, undefined, 0.25 + Math.random() * 0.1);
  },
  fall(dist: number) {
    const k = Math.max(0, 1 - dist / 45);
    if (k > 0.05) noise(0.25, 160, 1, 0.35 * k, { type: 'lowpass', delay: 0.15 });
  },
  hitMarker: () => tone(1500, 0.04, 'triangle', 0.18),
  /** Pulling the pin and throwing. */
  toss() {
    noise(0.03, 3000, 4, 0.25);
    noise(0.35, 600, 0.8, 0.25, { slideTo: 1500, delay: 0.08, attack: 0.03 });
  },
  boom(dist: number) {
    const k = Math.max(0.05, 1 - dist / 120);
    const delay = Math.min(0.35, dist / 340);
    noise(0.25, 1800, 0.5, 0.9 * k, { delay });
    noise(1.4, 70, 0.7, 1.1 * k, { type: 'lowpass', slideTo: 35, delay, attack: 0.01 });
    tone(55, 0.6, 'sine', 0.6 * k, 30, delay);
  },
  hiss(dist: number) {
    const k = Math.max(0, 1 - dist / 50);
    if (k > 0.05) noise(1.8, 5000, 0.6, 0.18 * k, { attack: 0.1 });
  },
  kill() {
    tone(880, 0.12, 'triangle', 0.25);
    tone(1320, 0.2, 'triangle', 0.22, undefined, 0.07);
    noise(0.2, 120, 1, 0.3, { type: 'lowpass' });
  },
  hurt() {
    noise(0.16, 160, 1, 0.55, { type: 'lowpass' });
    tone(110, 0.14, 'sine', 0.35, 70);
  },
  shieldHit: () => tone(2200, 0.06, 'sine', 0.12, 1600),
  thunder(dist: number) {
    const k = Math.max(0.08, 1 - dist / 220);
    const delay = Math.min(0.6, dist / 340);
    noise(0.18, 3000, 0.5, 0.9 * k, { delay });
    noise(1.6, 90, 0.7, 0.9 * k, { type: 'lowpass', slideTo: 40, delay: delay + 0.02, attack: 0.05 });
  },
  trap() {
    tone(900, 0.05, 'square', 0.25, 300);
    noise(0.12, 3500, 2, 0.5);
    tone(140, 0.2, 'sine', 0.4, 80);
  },
  reload() {
    noise(0.04, 2500, 3, 0.3);
    noise(0.05, 1800, 3, 0.35, { delay: 0.35 });
  },
  heal() {
    tone(523, 0.18, 'sine', 0.18);
    tone(784, 0.25, 'sine', 0.16, undefined, 0.09);
  },
  pickup(gun: boolean) {
    if (gun) {
      noise(0.05, 2000, 4, 0.35);
      noise(0.06, 1500, 4, 0.3, { delay: 0.08 });
    } else {
      tone(660, 0.09, 'triangle', 0.18);
      tone(990, 0.12, 'triangle', 0.15, undefined, 0.06);
    }
  },
  jump: () => noise(0.7, 300, 0.7, 0.5, { slideTo: 1800, attack: 0.05 }),
  chute() {
    noise(0.25, 500, 0.6, 0.6, { type: 'lowpass', attack: 0.01 });
    noise(0.2, 900, 1, 0.3, { delay: 0.1 });
  },
  land() {
    tone(120, 0.2, 'sine', 0.45, 50);
    noise(0.2, 220, 1, 0.3, { type: 'lowpass' });
  },
  /** "Jump now!" */
  cue() {
    tone(880, 0.12, 'triangle', 0.2);
    tone(1175, 0.18, 'triangle', 0.2, undefined, 0.12);
  },
  bird() {
    const base = 2600 + Math.random() * 1400;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) tone(base, 0.07, 'sine', 0.035, base * (1.2 + Math.random() * 0.3), i * 0.11);
  },
  warn: () => tone(880, 0.08, 'square', 0.08),
  alarm() {
    tone(740, 0.12, 'square', 0.1);
    tone(740, 0.12, 'square', 0.1, undefined, 0.2);
  },
  drop() {
    tone(392, 0.3, 'triangle', 0.15);
    tone(523, 0.4, 'triangle', 0.15, undefined, 0.18);
  },
  eliminated() {
    tone(330, 0.6, 'sawtooth', 0.14, 90);
    noise(0.7, 500, 0.7, 0.25, { slideTo: 100 });
  },
  win() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.4, 'triangle', 0.2, undefined, i * 0.12));
  },
  /** A heartbeat for the final few (0 off, 1 three left, 2 two left). */
  tension(level: number) {
    if (level === heartLevel) return;
    heartLevel = level;
    window.clearInterval(heartTimer);
    heartTimer = 0;
    if (!level) return;
    ensure();
    beat2();
    heartTimer = window.setInterval(beat2, level >= 2 ? 620 : 850);
  },
  /** Continuous storm rumble (0–1). */
  storm: (level: number) => setLoop('storm', level * 0.5),
  /** Rushing air while falling (0–1). */
  wind: (level: number) => setLoop('wind', level * 0.35),
  /** A soft breeze on the ground (0–1). */
  air: (level: number) => setLoop('air', level * 0.06),
  /** The plane's engines (0–1). */
  engine: (level: number) => setLoop('engine', level * 0.12),
  silence() {
    audio.tension(0);
    setLoop('storm', 0);
    setLoop('wind', 0);
    setLoop('engine', 0);
    setLoop('air', 0);
  },
  haptic(ms: number) {
    if (!settings.get().vibration) return;
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* not supported */
    }
  },
};
