// Levels, daily missions and styles. Shared by the game and the server so both always agree.
import { mulberry32 } from './rng';
import type { GunId } from './weapons';

// ---------------------------------------------------------------- levels

export const MAX_LEVEL = 50;

/** Total XP needed to reach level L. Level 2 takes 200 XP, then each level takes 100 more than the last. */
export const xpForLevel = (L: number): number => 50 * (L - 1) * (L + 2);

export const levelOf = (xp: number): number => {
  let L = 1;
  while (L < MAX_LEVEL && xp >= xpForLevel(L + 1)) L++;
  return L;
};

export type LevelInfo = { level: number; xp: number; /** XP into this level. */ into: number; /** XP this level takes. */ need: number };

export const levelInfo = (xp: number): LevelInfo => {
  const level = levelOf(xp);
  const a = xpForLevel(level);
  const b = xpForLevel(Math.min(MAX_LEVEL, level + 1));
  return { level, xp, into: xp - a, need: Math.max(1, b - a) };
};

/** XP for a ranked drop: placement, kills and a big bonus for winning. Practice drops only earn mission XP. */
export const dropXp = (place: number, kills: number, won: boolean): number => 20 + Math.floor((100 - place) / 2) + Math.min(20, kills) * 5 + (won ? 100 : 0);

/** XP for finishing boot camp (once). */
export const BOOTCAMP_XP = 200;

// ---------------------------------------------------------------- what you did in a drop

export const GUN_IDS: GunId[] = ['pistol', 'smg', 'shotgun', 'rifle', 'sniper'];

/** One drop, counted by the game for missions. Flags are 0 or 1 so everything is a plain number. */
export type MatchStats = {
  kills: number;
  /** Kills with each gun. */
  wk: Record<GunId, number>;
  nadeKills: number;
  /** Supply drops opened. */
  drops: number;
  /** Bots caught in your trap. */
  catches: number;
  /** Bandages and medkits used. */
  heals: number;
  /** Seconds spent crouched in bushes. */
  hidden: number;
  /** Fallen players' crates looted. */
  crates: number;
  /** Longest kill, in metres. */
  longest: number;
  /** 1 if you landed within 25 m of your marker. */
  marker: number;
  frags: number;
  smokes: number;
  /** Heavy vests picked up. */
  heavy: number;
  dmg: number;
  place: number;
  /** Seconds from take-off until you went down (or won). */
  survived: number;
  won: number;
};

export const emptyStats = (): MatchStats => ({
  kills: 0,
  wk: { pistol: 0, smg: 0, shotgun: 0, rifle: 0, sniper: 0 },
  nadeKills: 0,
  drops: 0,
  catches: 0,
  heals: 0,
  hidden: 0,
  crates: 0,
  longest: 0,
  marker: 0,
  frags: 0,
  smokes: 0,
  heavy: 0,
  dmg: 0,
  place: 100,
  survived: 0,
  won: 0,
});

const whole = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0);

/** Stats from the network, made safe: whole numbers in sensible ranges. */
export const cleanStats = (v: unknown): MatchStats => {
  const s = emptyStats();
  if (!v || typeof v !== 'object') return s;
  const g = (k: string): unknown => Reflect.get(v, k);
  s.kills = whole(g('kills'), 99);
  const wk = g('wk');
  if (wk && typeof wk === 'object') for (const id of GUN_IDS) s.wk[id] = Math.min(s.kills, whole(Reflect.get(wk, id), 99));
  s.nadeKills = Math.min(s.kills, whole(g('nadeKills'), 99));
  s.drops = whole(g('drops'), 5);
  s.catches = whole(g('catches'), 5);
  s.heals = whole(g('heals'), 60);
  s.hidden = whole(g('hidden'), 400);
  s.crates = whole(g('crates'), 99);
  s.longest = whole(g('longest'), 150);
  s.marker = whole(g('marker'), 1);
  s.frags = whole(g('frags'), 30);
  s.smokes = whole(g('smokes'), 30);
  s.heavy = whole(g('heavy'), 10);
  s.dmg = whole(g('dmg'), 40_000);
  const place = whole(g('place'), 100);
  s.place = place >= 1 ? place : 100;
  s.survived = whole(g('survived'), 600);
  s.won = whole(g('won'), 1);
  return s;
};

// ---------------------------------------------------------------- daily missions

export type MissionShow = 'count' | 'time' | 'check' | 'metres';

export type MissionDef = {
  id: string;
  text: string;
  goal: number;
  /** 0 easy, 1 medium, 2 hard. */
  tier: 0 | 1 | 2;
  /** Best single drop counts (otherwise drops add up over the day). */
  best: boolean;
  show: MissionShow;
  value: (s: MatchStats) => number;
};

const M = (id: string, text: string, goal: number, tier: 0 | 1 | 2, best: boolean, show: MissionShow, value: (s: MatchStats) => number): MissionDef => ({ id, text, goal, tier, best, show, value });

export const MISSIONS: MissionDef[] = [
  // Easy.
  M('kills2', 'Get 2 kills', 2, 0, false, 'count', (s) => s.kills),
  M('top50', 'Outlast 50 bots in one drop', 1, 0, true, 'check', (s) => (s.place <= 50 ? 1 : 0)),
  M('crates2', "Loot 2 fallen players' crates", 2, 0, false, 'count', (s) => s.crates),
  M('heals2', 'Use 2 bandages or medkits', 2, 0, false, 'count', (s) => s.heals),
  M('hide20', 'Hide in bushes for 20 seconds', 20, 0, false, 'time', (s) => s.hidden),
  M('marker', 'Land within 25 m of your marker', 1, 0, true, 'check', (s) => s.marker),
  M('dmg300', 'Deal 300 damage', 300, 0, false, 'count', (s) => s.dmg),
  M('smoke1', 'Throw a smoke grenade', 1, 0, false, 'count', (s) => s.smokes),
  // Medium.
  M('kills5', 'Get 5 kills', 5, 1, false, 'count', (s) => s.kills),
  M('shotgun2', 'Get 2 shotgun kills', 2, 1, false, 'count', (s) => s.wk.shotgun),
  M('smg2', 'Get 2 SMG kills', 2, 1, false, 'count', (s) => s.wk.smg),
  M('rifle2', 'Get 2 assault rifle kills', 2, 1, false, 'count', (s) => s.wk.rifle),
  M('pistol2', 'Get 2 pistol kills', 2, 1, false, 'count', (s) => s.wk.pistol),
  M('top25', 'Finish in the top 25', 1, 1, true, 'check', (s) => (s.place <= 25 ? 1 : 0)),
  M('survive3', 'Survive 3 minutes in one drop', 180, 1, true, 'time', (s) => s.survived),
  M('frag2', 'Throw 2 frag grenades', 2, 1, false, 'count', (s) => s.frags),
  M('heavy', 'Pick up a heavy vest', 1, 1, false, 'count', (s) => s.heavy),
  M('dmg800', 'Deal 800 damage', 800, 1, false, 'count', (s) => s.dmg),
  // Hard.
  M('top10', 'Finish in the top 10', 1, 2, true, 'check', (s) => (s.place <= 10 ? 1 : 0)),
  M('drop', 'Open a supply drop', 1, 2, false, 'count', (s) => s.drops),
  M('catch', 'Catch a bot in your trap', 1, 2, false, 'count', (s) => s.catches),
  M('nadekill', 'Get a grenade kill', 1, 2, false, 'count', (s) => s.nadeKills),
  M('sniper1', 'Get a sniper rifle kill', 1, 2, false, 'count', (s) => s.wk.sniper),
  M('long50', 'Get a kill from 50 m away', 50, 2, true, 'metres', (s) => s.longest),
  M('kills9', 'Get 9 kills', 9, 2, false, 'count', (s) => s.kills),
  M('survive4', 'Survive 4 minutes in one drop', 240, 2, true, 'time', (s) => s.survived),
];

export const MISSION_XP = [100, 150, 250];

/** Today's three missions (easy, medium, hard), the same for everyone. */
const TIERS: (0 | 1 | 2)[] = [0, 1, 2];

export const missionsFor = (day: number): MissionDef[] => {
  const R = mulberry32(day * 7919 + 13);
  return TIERS.map((tier) => {
    const pool = MISSIONS.filter((m) => m.tier === tier);
    return pool[Math.floor(R() * pool.length)];
  });
};

export type MissionState = { id: string; text: string; goal: number; xp: number; progress: number; done: boolean; show: MissionShow };

export type MissionSave = { p: number[]; d: boolean[] };

export const missionStates = (day: number, save: MissionSave): MissionState[] =>
  missionsFor(day).map((m, i) => ({ id: m.id, text: m.text, goal: m.goal, xp: MISSION_XP[m.tier], progress: Math.min(m.goal, save.p[i] ?? 0), done: !!save.d[i], show: m.show }));

/** Adds one drop to today's missions. `finished` lists the missions this drop completed. */
export const addStats = (day: number, save: MissionSave, s: MatchStats): { save: MissionSave; finished: number[] } => {
  const defs = missionsFor(day);
  const p = defs.map((m, i) => {
    const v = m.value(s);
    const prev = save.p[i] ?? 0;
    return Math.min(m.goal, m.best ? Math.max(prev, v) : prev + v);
  });
  const finished: number[] = [];
  const d = defs.map((m, i) => {
    const was = !!save.d[i];
    if (!was && p[i] >= m.goal) finished.push(i);
    return was || p[i] >= m.goal;
  });
  return { save: { p, d }, finished };
};

export const parseMissionSave = (raw: string | null | undefined): MissionSave => {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === 'object' && 'p' in v && 'd' in v && Array.isArray(v.p) && Array.isArray(v.d)) {
      return { p: v.p.slice(0, 3).map((x: unknown) => whole(x, 1e6)), d: v.d.slice(0, 3).map((x: unknown) => x === true) };
    }
  } catch {
    /* start fresh */
  }
  return { p: [0, 0, 0], d: [false, false, false] };
};

/** Progress text for a mission, e.g. "2/3", "0:45 / 3:00" or "38 m / 50 m". */
export const missionProgressText = (m: Pick<MissionState, 'progress' | 'goal' | 'show' | 'done'>): string => {
  const t = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  if (m.done) return 'Done';
  if (m.show === 'check') return 'Not yet';
  if (m.show === 'time') return `${t(m.progress)} / ${t(m.goal)}`;
  if (m.show === 'metres') return `${m.progress} m / ${m.goal} m`;
  return `${m.progress}/${m.goal}`;
};

// ---------------------------------------------------------------- styles

export type SuitId = 'ember' | 'sky' | 'mint' | 'camo' | 'arctic' | 'desert' | 'neon' | 'shadow' | 'tiger' | 'royal' | 'gold';
export type HatId = 'classic' | 'beanie' | 'beret' | 'cap' | 'bandana' | 'ears' | 'horns' | 'halo' | 'crown';
export type ChuteId = 'stripes' | 'sunset' | 'ocean' | 'rainbow' | 'checker' | 'flame' | 'galaxy' | 'melon';
export type Style = { suit: SuitId; hat: HatId; chute: ChuteId };

/** How an item is earned: a level, finishing boot camp, or being crowned champion. */
export type Unlock = { level: number; boot?: boolean; crown?: boolean };

export type Pattern = { kind: 'spots' | 'stripes' | 'trim'; color: string };
export type SuitDef = { id: SuitId; name: string; adj: string; unlock: Unlock; body: string; pack: string; pattern: Pattern | null };
export type HatDef = { id: HatId; name: string; noun: string; unlock: Unlock; color: string; band: string | null };
export type ChuteDef = { id: ChuteId; name: string; unlock: Unlock; colors: string[] };

export const SUITS: SuitDef[] = [
  { id: 'ember', name: 'Ember', adj: 'Ember', unlock: { level: 1 }, body: '#e0582e', pack: '#4a3a2a', pattern: null },
  { id: 'sky', name: 'Sky', adj: 'Sky', unlock: { level: 1 }, body: '#3d8bff', pack: '#2b3c5c', pattern: null },
  { id: 'mint', name: 'Mint', adj: 'Mint', unlock: { level: 1 }, body: '#25c49c', pack: '#2c4a44', pattern: null },
  { id: 'camo', name: 'Jungle camo', adj: 'Jungle', unlock: { level: 2 }, body: '#62803c', pack: '#3d4a26', pattern: { kind: 'spots', color: '#34461f' } },
  { id: 'arctic', name: 'Arctic', adj: 'Arctic', unlock: { level: 3 }, body: '#e9eff3', pack: '#8d9caa', pattern: { kind: 'spots', color: '#aebdca' } },
  { id: 'desert', name: 'Desert', adj: 'Desert', unlock: { level: 4 }, body: '#d6b47a', pack: '#8a6d42', pattern: { kind: 'spots', color: '#a5844f' } },
  { id: 'neon', name: 'Neon', adj: 'Neon', unlock: { level: 5 }, body: '#ff3ea5', pack: '#3a1640', pattern: { kind: 'stripes', color: '#ffe14d' } },
  { id: 'shadow', name: 'Shadow ops', adj: 'Shadow', unlock: { level: 6 }, body: '#2a2c33', pack: '#131418', pattern: { kind: 'trim', color: '#ff3b3b' } },
  { id: 'tiger', name: 'Tiger', adj: 'Tiger', unlock: { level: 8 }, body: '#f08a24', pack: '#3b2a1a', pattern: { kind: 'stripes', color: '#211d1a' } },
  { id: 'royal', name: 'Royal', adj: 'Royal', unlock: { level: 10 }, body: '#6c3ce0', pack: '#2c1a5a', pattern: { kind: 'trim', color: '#ffc83d' } },
  { id: 'gold', name: 'Solid gold', adj: 'Golden', unlock: { level: 15 }, body: '#f2c14e', pack: '#8a6a1c', pattern: { kind: 'trim', color: '#fff3b0' } },
];

export const HATS: HatDef[] = [
  { id: 'classic', name: 'Combat helmet', noun: 'Trooper', unlock: { level: 1 }, color: '#2a2e35', band: '#ffb020' },
  { id: 'beanie', name: 'Beanie', noun: 'Rascal', unlock: { level: 1 }, color: '#d23c5a', band: null },
  { id: 'beret', name: 'Recruit beret', noun: 'Recruit', unlock: { level: 1, boot: true }, color: '#2f6a3e', band: '#ffc83d' },
  { id: 'cap', name: 'Ball cap', noun: 'Ace', unlock: { level: 2 }, color: '#1f3b73', band: null },
  { id: 'bandana', name: 'Bandana', noun: 'Bandit', unlock: { level: 3 }, color: '#c0282d', band: null },
  { id: 'ears', name: 'Cat ears', noun: 'Cat', unlock: { level: 5 }, color: '#2a2a2e', band: null },
  { id: 'horns', name: 'Viking horns', noun: 'Viking', unlock: { level: 7 }, color: '#7a5434', band: null },
  { id: 'halo', name: 'Halo', noun: 'Angel', unlock: { level: 9 }, color: '#f4f1e8', band: null },
  { id: 'crown', name: 'Champion crown', noun: 'Monarch', unlock: { level: 1, crown: true }, color: '#f2c14e', band: null },
];

export const CHUTES: ChuteDef[] = [
  { id: 'stripes', name: 'Classic stripes', unlock: { level: 1 }, colors: [] },
  { id: 'sunset', name: 'Sunset', unlock: { level: 1 }, colors: ['#ff8a3d', '#ff5a5f', '#ff3e8a', '#c13ee0'] },
  { id: 'ocean', name: 'Ocean', unlock: { level: 2 }, colors: ['#0f4c9c', '#1e78d9', '#55b7ff', '#bfe6ff'] },
  { id: 'rainbow', name: 'Rainbow', unlock: { level: 3 }, colors: ['#ff4d4d', '#ff9f1c', '#ffe14d', '#3ddc84', '#3d8bff', '#8b5cf6', '#ff5ec4'] },
  { id: 'checker', name: 'Checkers', unlock: { level: 4 }, colors: ['#1b1b1f', '#f4f4f4'] },
  { id: 'flame', name: 'Flames', unlock: { level: 6 }, colors: ['#b3121b', '#ff4b1f', '#ff9a1f', '#ffd23f'] },
  { id: 'galaxy', name: 'Galaxy', unlock: { level: 8 }, colors: ['#1a1040', '#2d1a6b', '#4b2a9a', '#2d1a6b'] },
  { id: 'melon', name: 'Watermelon', unlock: { level: 11 }, colors: ['#2e8b3e', '#ff4d6d'] },
];

export const DEFAULT_STYLE: Style = { suit: 'ember', hat: 'classic', chute: 'stripes' };

export const suitDef = (id: SuitId): SuitDef => SUITS.find((s) => s.id === id) ?? SUITS[0];
export const hatDef = (id: HatId): HatDef => HATS.find((s) => s.id === id) ?? HATS[0];
export const chuteDef = (id: ChuteId): ChuteDef => CHUTES.find((s) => s.id === id) ?? CHUTES[0];

const isSuit = (v: string): v is SuitId => SUITS.some((s) => s.id === v);
const isHat = (v: string): v is HatId => HATS.some((s) => s.id === v);
const isChute = (v: string): v is ChuteId => CHUTES.some((s) => s.id === v);

/** A style as a short string for storage, e.g. "neon.horns.galaxy". */
export const styleCode = (s: Style): string => `${s.suit}.${s.hat}.${s.chute}`;

export const parseStyle = (code: unknown): Style => {
  if (typeof code !== 'string') return { ...DEFAULT_STYLE };
  const [a = '', b = '', c = ''] = code.split('.');
  return { suit: isSuit(a) ? a : DEFAULT_STYLE.suit, hat: isHat(b) ? b : DEFAULT_STYLE.hat, chute: isChute(c) ? c : DEFAULT_STYLE.chute };
};

/** A fun name for a style, e.g. "Neon Viking". */
export const styleName = (s: Style): string => `${suitDef(s.suit).adj} ${hatDef(s.hat).noun}`;

export type Owner = { level: number; boot: boolean; crowns: number };

export const isUnlocked = (u: Unlock, o: Owner): boolean => o.level >= u.level && (!u.boot || o.boot) && (!u.crown || o.crowns > 0);

export const styleAllowed = (s: Style, o: Owner): boolean => isUnlocked(suitDef(s.suit).unlock, o) && isUnlocked(hatDef(s.hat).unlock, o) && isUnlocked(chuteDef(s.chute).unlock, o);

/** How to earn an item, for a locked tile. */
export const unlockText = (u: Unlock): string => (u.crown ? 'Win a crown' : u.boot ? 'Finish boot camp' : `Level ${u.level}`);

/** Items that unlock when you reach exactly this level. */
export const unlocksAt = (level: number): string[] => [
  ...SUITS.filter((s) => s.unlock.level === level && !s.unlock.boot && !s.unlock.crown && level > 1).map((s) => `${s.name} suit`),
  ...HATS.filter((s) => s.unlock.level === level && !s.unlock.boot && !s.unlock.crown && level > 1).map((s) => s.name),
  ...CHUTES.filter((s) => s.unlock.level === level && level > 1).map((s) => `${s.name} parachute`),
];
