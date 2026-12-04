// Player preferences, kept on this device.
import { useSyncExternalStore } from 'react';

export type Quality = 'auto' | 'high' | 'low';
/** How you see the match: the top-down map, or 3D from behind your shoulder. */
export type ViewMode = 'top' | 'tpp';

export type Settings = {
  /** Simple mode: shoots, picks a landing spot, jumps and heals for you. */
  simple: boolean;
  /** FIRE and the action buttons on the left. */
  leftHanded: boolean;
  bigText: boolean;
  vibration: boolean;
  /** Camera shake on hits, shots and explosions. */
  shake: boolean;
  /** Sound effects volume, 0–100. */
  sfx: number;
  /** Music volume, 0–100. */
  music: number;
  quality: Quality;
  view: ViewMode;
};

export const DEFAULT_SETTINGS: Settings = { simple: false, leftHanded: false, bigText: false, vibration: true, shake: true, sfx: 80, music: 45, quality: 'auto', view: 'top' };

const KEY = 'lastof100-settings-v1';

const load = (): Settings => {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object') return DEFAULT_SETTINGS;
    const out: Settings = { ...DEFAULT_SETTINGS };
    const rec: Record<string, unknown> = { ...v };
    for (const k of ['simple', 'leftHanded', 'bigText', 'vibration', 'shake'] as const) if (typeof rec[k] === 'boolean') out[k] = rec[k];
    for (const k of ['sfx', 'music'] as const) if (typeof rec[k] === 'number' && Number.isFinite(rec[k])) out[k] = Math.max(0, Math.min(100, rec[k]));
    if (rec.quality === 'auto' || rec.quality === 'high' || rec.quality === 'low') out.quality = rec.quality;
    if (rec.view === 'top' || rec.view === 'tpp') out.view = rec.view;
    return out;
  } catch {
    return DEFAULT_SETTINGS;
  }
};

let current: Settings = load();
const subs = new Set<() => void>();

const applyToPage = (s: Settings) => {
  const root = document.documentElement;
  root.classList.toggle('big-text', s.bigText);
  root.classList.toggle('left-handed', s.leftHanded);
};
applyToPage(current);

export const settings = {
  get: (): Settings => current,
  set(patch: Partial<Settings>): void {
    current = { ...current, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* storage unavailable: the change still applies for this visit */
    }
    applyToPage(current);
    subs.forEach((fn) => fn());
  },
  subscribe(fn: () => void): () => void {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  },
};

/** Can this device draw the 3D view? (Checked once.) */
let can3d: boolean | null = null;
export const supports3D = (): boolean => {
  if (can3d === null) {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      can3d = !!gl;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      can3d = false;
    }
  }
  return can3d;
};

/** React hook: the current settings, re-rendering when they change. */
export const useSettings = (): Settings => useSyncExternalStore(settings.subscribe, settings.get, settings.get);
