// Weapons, armour and items. Distances are in metres and times in seconds.

export type GunId = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper';
export type WeaponId = 'fists' | GunId;
export type ItemKind = GunId | 'vest1' | 'vest2' | 'bandage' | 'medkit' | 'energy' | 'radar' | 'frag' | 'smoke';
export type NadeKind = 'frag' | 'smoke';
export type LootKind = ItemKind | 'drop' | 'crate';

export type WeaponDef = {
  id: WeaponId;
  name: string;
  /** Damage per bullet (per pellet for the shotgun). */
  dmg: number;
  pellets: number;
  /** Seconds between shots. */
  rof: number;
  mag: number;
  reload: number;
  /** Largest angle a bullet can stray from the aim (radians, each side). */
  spread: number;
  range: number;
  /** Full damage up to this distance, then it drops to `minMult` at max range. */
  falloff: number;
  minMult: number;
  /** Distance bots like to fight from with this gun. */
  pref: number;
  /** How good the gun is overall (bots swap up). */
  rank: number;
  /** Time to switch to it. */
  swap: number;
};

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  fists: { id: 'fists', name: 'Fists', dmg: 9, pellets: 1, rof: 0.45, mag: 0, reload: 0, spread: 0.3, range: 2, falloff: 2, minMult: 1, pref: 1, rank: 0, swap: 0.2 },
  pistol: { id: 'pistol', name: 'Pistol', dmg: 19, pellets: 1, rof: 0.3, mag: 12, reload: 1.3, spread: 0.05, range: 36, falloff: 12, minMult: 0.55, pref: 10, rank: 1, swap: 0.35 },
  shotgun: { id: 'shotgun', name: 'Shotgun', dmg: 13, pellets: 8, rof: 0.85, mag: 5, reload: 2.3, spread: 0.19, range: 16, falloff: 4, minMult: 0.25, pref: 5, rank: 2, swap: 0.5 },
  smg: { id: 'smg', name: 'SMG', dmg: 13, pellets: 1, rof: 0.075, mag: 30, reload: 1.9, spread: 0.07, range: 34, falloff: 10, minMult: 0.5, pref: 9, rank: 3, swap: 0.4 },
  rifle: { id: 'rifle', name: 'Assault Rifle', dmg: 18, pellets: 1, rof: 0.13, mag: 30, reload: 2.2, spread: 0.035, range: 60, falloff: 25, minMult: 0.6, pref: 20, rank: 4, swap: 0.5 },
  sniper: { id: 'sniper', name: 'Sniper Rifle', dmg: 75, pellets: 1, rof: 1.5, mag: 5, reload: 2.8, spread: 0.008, range: 110, falloff: 80, minMult: 0.85, pref: 35, rank: 4, swap: 0.6 },
};

export const GUNS: GunId[] = ['pistol', 'smg', 'shotgun', 'rifle', 'sniper'];
export const isGun = (k: string): k is GunId => k === 'pistol' || k === 'smg' || k === 'shotgun' || k === 'rifle' || k === 'sniper';

/** Damage multiplier at distance d. */
export const falloff = (w: WeaponDef, d: number): number => {
  if (d <= w.falloff) return 1;
  const k = Math.min(1, (d - w.falloff) / Math.max(0.001, w.range - w.falloff));
  return 1 - k * (1 - w.minMult);
};

export const MAX_HP = 100;
/** Armour points by vest. While a vest has points it takes this share of gun damage. */
export const ARMOR: Record<'vest1' | 'vest2', number> = { vest1: 40, vest2: 80 };
export const ARMOR_ABSORB = 0.55;
export const HEALS = {
  bandage: { time: 2.5, hp: 20, cap: 75 },
  medkit: { time: 5, hp: 100, cap: 100 },
} as const;
export type HealKind = keyof typeof HEALS;
export const MAX_BANDAGES = 8;
export const MAX_MEDKITS = 3;
/** Energy drink: faster for a while and heals a little. */
export const ENERGY = { time: 10, mult: 1.35, regen: 1.5 };
export const RADAR_TIME = 25;
export const MAX_FRAGS = 3;
export const MAX_SMOKES = 2;
/** Grenades: how far you can throw, how big the blast or cloud is, and how hard a frag hits. */
export const NADE = { range: 28, fuse: 1.1, blast: 7, dmg: 95, smokeR: 7.5, smokeTime: 13 };
/** Moving crouched and pushing through bushes is slower. */
export const CROUCH_MULT = 0.55;
export const BUSH_MULT = 0.85;
export const RUN_SPEED = 6.5;
export const SWIM_MULT = 0.55;
/** Body radius for walls and bumping. */
export const BODY_R = 0.6;
/** Radius bullets have to hit. */
export const HIT_R = 0.45;

export const ITEM_NAMES: Record<LootKind, string> = {
  pistol: 'Pistol',
  smg: 'SMG',
  shotgun: 'Shotgun',
  rifle: 'Assault Rifle',
  sniper: 'Sniper Rifle',
  vest1: 'Light Vest',
  vest2: 'Heavy Vest',
  bandage: 'Bandages',
  medkit: 'Medkit',
  energy: 'Energy Drink',
  radar: 'Radar',
  frag: 'Frag Grenade',
  smoke: 'Smoke Grenade',
  drop: 'Supply Drop',
  crate: 'Crate',
};
