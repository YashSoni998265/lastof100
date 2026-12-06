// A whole match, live: you and 99 bots on the day's island. The browser runs it in real time,
// and tests run it headless to check how hard it is. Everyone plays by the same rules.
import { botAct, botThink, initBrain, PLAYER_DODGE, PRO, TIERS, type Brain, type TierDef } from './ai';
import { type DayConfig, PLANE_ALT, nextShrink, planeAt, stageAt, stormDps, zoneAt } from './day';
import { clamp, mulberry32 } from './rng';
import {
  ARMOR,
  ARMOR_ABSORB,
  BODY_R,
  ENERGY,
  HIT_R,
  HEALS,
  type GunId,
  type HealKind,
  type ItemKind,
  type LootKind,
  BUSH_MULT,
  CROUCH_MULT,
  MAX_BANDAGES,
  MAX_FRAGS,
  MAX_HP,
  MAX_MEDKITS,
  MAX_SMOKES,
  NADE,
  type NadeKind,
  RADAR_TIME,
  RUN_SPEED,
  SWIM_MULT,
  WEAPONS,
  type WeaponId,
  falloff,
  isGun,
} from './weapons';
import { type World, bushAt, clampToLand, distToSeg, inRiver, onLand, raycast, resolveCollisions, underTree } from './world';

export const DT = 1 / 30;
export const FALL_VY = 46;
export const FALL_VH = 30;
export const CHUTE_ALT = 100;
export const CHUTE_VY = 9;
export const CHUTE_VH = 10;
export const STRIKE_WARN = 1.5;
export const STRIKE_R = 6;
export const STRIKE_DMG = 26;
export const TRAP_R = 1.1;
export const TRAP_DMG = 30;
export const TRAP_ROOT = 1.8;
export const TRAP_ARM = 1.5;
export const PICK_R = 1.7;
/** After this many seconds without input, the island turns on you. */
export const IDLE_LIMIT = 10;
export const IDLE_WARN = 6;
/** How long you can hide crouched in a bush before the bots come anyway. */
export const HIDE_LIMIT = 25;
/** Seconds between lightning strikes aimed near you, by storm stage. */
const AIMED_EVERY = [22, 16, 13, 11, 9, 7, 6];
/** How many bots hunt you at once, by storm stage. */
const HUNTERS = [0, 0, 1, 1, 2, 2, 3];
/** How many bots may start shooting at you at once, by storm stage (others wait their turn). */
const TOKENS = [1, 1, 1, 2, 2, 2, 3];
/** Aim assist for the player: how far off and how late it aims, and how long it takes to lock on. */
export const ASSIST = { err: 0.045, lag: 0.1, acquire: 0.3 };
/** How fast aim help and running turn you (radians a second): a quick turn, never a snap. */
export const TURN_RATE = 11;
/** After your target goes down, aim help keeps you facing that way this long before it looks elsewhere. */
export const SETTLE = 0.5;
/** Bots notice you within this distance (about what your screen shows), further if you are shooting. */
export const PLAYER_EXPOSE = 30;
/**
 * In the 3D view you only see what's in front of you, so bots are a little less sharp against you
 * there (calibrated with the tppSim autopilot so both views win about as often).
 */
export const TPP_DODGE = 1;
export const TPP_EXPOSE = 1;
/** Out of a fight for a few seconds, you slowly get your breath back (up to a point). */
export const REGEN = { after: 4, rate: 2.5, cap: 75 };
/** Your personal shield: soaks damage first and recharges when you get out of trouble. Bots don't have one. */
export const SHIELD = { max: 150, delay: 4, rate: 25 };
/** The pace a match should keep: [seconds, players left]. */
const PACE: [number, number][] = [
  [0, 100],
  [45, 97],
  [60, 92],
  [90, 80],
  [120, 65],
  [150, 51],
  [180, 38],
  [210, 27],
  [240, 16],
  [270, 8],
  [292, 3],
];

export type Cause = 'gun' | 'storm' | 'lightning' | 'trap' | 'blast' | 'quit';
export type AgentStage = 'plane' | 'fall' | 'chute' | 'ground';
export type Gun = { id: GunId; mag: number };

export type Agent = {
  id: number;
  name: string;
  bot: boolean;
  /** 0 rookie, 1 regular, 2 veteran, 3 elite; -1 for you. */
  tier: number;
  x: number;
  y: number;
  /** Position, height and facing at the previous tick, for smooth drawing. */
  px: number;
  py: number;
  palt: number;
  pface: number;
  vx: number;
  vy: number;
  /** Where the agent wants to go (length up to 1). */
  wx: number;
  wy: number;
  face: number;
  stage: AgentStage;
  alt: number;
  hp: number;
  armor: number;
  armorMax: number;
  /** Your recharging shield (0 for bots). */
  shield: number;
  alive: boolean;
  deathT: number;
  place: number;
  killer: number;
  cause: Cause | null;
  killW: WeaponId | null;
  guns: (Gun | null)[];
  cur: number;
  bandages: number;
  medkits: number;
  healKind: HealKind | null;
  healEnd: number;
  energyEnd: number;
  radarEnd: number;
  rootEnd: number;
  nextShot: number;
  reloadEnd: number;
  swapEnd: number;
  kills: number;
  dmg: number;
  hurtT: number;
  hurtBy: number;
  shotT: number;
  jumpT: number;
  landT: number;
  inStorm: boolean;
  /** Crouching: slower, quieter, harder to spot. */
  crouch: boolean;
  /** Index of the bush they're in, or -1. */
  bush: number;
  frags: number;
  smokes: number;
  /** Bots wait between grenades. */
  nadeCd: number;
  brain: Brain | null;
};

/** One thing inside a crate. `n` is the magazine for a gun, armour left for a vest, or a count. */
export type CrateItem = { item: ItemKind; n: number };
/** Something on the ground. `mag` is the gun's magazine, a vest's armour, or how many (bandages, medkits). */
export type Loot = { id: number; x: number; y: number; item: LootKind; mag: number; taken: boolean; spawnT: number; contents: CrateItem[] | null; owner: string | null };
export type Trap = { id: number; x: number; y: number; owner: string | null; ownerId: number; armT: number; used: boolean; founder: boolean };
export type Strike = { x: number; y: number; t0: number; t1: number; r: number; done: boolean; aimed: boolean };
/** A grenade in the air or on the ground, from (x0, y0) to (x1, y1). */
export type Nade = { id: number; kind: NadeKind; owner: number; x0: number; y0: number; x1: number; y1: number; t0: number; tLand: number; tBoom: number; done: boolean };
/** A smoke cloud: hides everyone inside it and anyone behind it. */
export type Smoke = { x: number; y: number; t0: number; t1: number; r: number };

export type MatchEvent =
  | { k: 'shot'; a: number; x0: number; y0: number; x1: number; y1: number; w: WeaponId; hit: boolean }
  | { k: 'hit'; a: number; v: number; dmg: number; armor: boolean; cause: Cause }
  | { k: 'kill'; a: number; v: number; cause: Cause; w: WeaponId | null }
  | { k: 'strike'; x: number; y: number; aimed: boolean }
  | { k: 'trap'; v: number; owner: string | null; x: number; y: number }
  | { k: 'pickup'; a: number; item: LootKind }
  | { k: 'jump'; a: number }
  | { k: 'chute'; a: number }
  | { k: 'land'; a: number }
  | { k: 'reload'; a: number }
  | { k: 'heal'; a: number; item: HealKind }
  | { k: 'zone'; stage: number }
  | { k: 'drop'; x: number; y: number; t: number }
  | { k: 'hunted'; n: number }
  | { k: 'idle'; level: number }
  | { k: 'empty'; a: number }
  | { k: 'throw'; a: number; kind: NadeKind }
  | { k: 'boom'; a: number; x: number; y: number }
  | { k: 'smoke'; x: number; y: number };

export type FeedEntry = { t: number; a: number; v: number; cause: Cause; w: WeaponId | null };

export type PlayerInput = {
  /** Movement, each from -1 to 1. */
  mx: number;
  my: number;
  /** Manual aim angle in radians, or null to let aim assist pick a target. */
  aim: number | null;
  /** With manual aim, lock onto an enemy close to that direction (mouse and drag aiming). */
  soft?: boolean;
  fire: boolean;
  /** Leave the plane, or open the parachute early. */
  jump: boolean;
  reload: boolean;
  swap: boolean;
  heal: boolean;
  trap: boolean;
  take: boolean;
  /** Leave the drop (counts as eliminated). */
  quit?: boolean;
  /** Simple mode: fire automatically at the aim-assist target. */
  autoFire?: boolean;
  /** Toggle crouching. */
  crouch?: boolean;
  /** Throw a grenade at a point. */
  toss?: { kind: NadeKind; x: number; y: number } | null;
  /**
   * 3D view: which way the camera looks. Aim help then prefers enemies that way and leaves the ones
   * behind the camera alone (you can't see them, so turning to them would feel random).
   */
  look?: number | null;
};

export const NO_INPUT: PlayerInput = { mx: 0, my: 0, aim: null, fire: false, jump: false, reload: false, swap: false, heal: false, trap: false, take: false };

export type FounderTrap = { x: number; y: number; u: string };

export type MatchOptions = {
  seed: number;
  name: string;
  founderTraps?: FounderTrap[];
  /** The computer plays for you (tests and demos). */
  autopilot?: boolean;
  /** Skill of the autopilot: a tier, or PRO when left out. */
  autoTier?: TierDef;
  /** How many bots of each tier (rookie, regular, veteran, elite). */
  tierCounts?: number[];
  /** Keep events for a renderer to read (off in headless tests). */
  events?: boolean;
  /** Keep going after you fall, until one is left (tests and spectating). */
  runToEnd?: boolean;
  /** Practice: a softer lobby with no hunters. */
  easy?: boolean;
  /** Keep playing after you fall so you can watch the rest (the game ends when one is left). */
  spectate?: boolean;
  /** Test switches. */
  noHunters?: boolean;
  noAimed?: boolean;
  /**
   * Boot camp: a guided first drop. Nine rookies, no traps, no hunters, no lightning aimed at you, no
   * idle penalty, and you can't drop below 20 health while you learn.
   */
  bootcamp?: boolean;
  /**
   * Calibration only: the autopilot sees like a player in the 3D view (mostly what's in front of
   * it, plus anyone close by, shooting nearby or hitting it).
   */
  tppSim?: boolean;
  /** You play in the 3D view. */
  view?: 'top' | 'tpp';
};

export type MatchResult = {
  won: boolean;
  place: number;
  kills: number;
  dmg: number;
  /** Milliseconds from take-off until you went down (or won). */
  survivedMs: number;
  cause: Cause | null;
  killer: string | null;
  killerTier: number;
  weapon: WeaponId | null;
  land: [number, number] | null;
  trap: [number, number] | null;
  caughtBy: string | null;
  /** Your position once a second, as whole metres. */
  path: number[];
};

const CALLSIGNS = [
  'Viper', 'Falcon', 'Raven', 'Wolf', 'Hawk', 'Cobra', 'Panther', 'Lynx', 'Badger', 'Otter',
  'Fox', 'Bison', 'Moose', 'Eagle', 'Osprey', 'Heron', 'Crane', 'Kestrel', 'Condor', 'Jackal',
  'Coyote', 'Hyena', 'Mamba', 'Python', 'Gecko', 'Iguana', 'Marlin', 'Barracuda', 'Shark', 'Orca',
  'Walrus', 'Yak', 'Ibex', 'Gazelle', 'Stag', 'Boar', 'Ram', 'Mustang', 'Bronco', 'Stallion',
  'Jaguar', 'Puma', 'Ocelot', 'Cougar', 'Tiger', 'Leopard', 'Grizzly', 'Kodiak', 'Sable', 'Mink',
  'Ferret', 'Weasel', 'Stoat', 'Hornet', 'Wasp', 'Mantis', 'Scorpion', 'Tarantula', 'Beetle', 'Raptor',
  'Talon', 'Blade', 'Arrow', 'Bolt', 'Flint', 'Granite', 'Cobalt', 'Onyx', 'Jade', 'Ember',
  'Ash', 'Frost', 'Storm', 'Thunder', 'Blizzard', 'Cyclone', 'Tornado', 'Typhoon', 'Monsoon', 'Drift',
  'Echo', 'Ghost', 'Shadow', 'Phantom', 'Specter', 'Nomad', 'Ranger', 'Scout', 'Hunter', 'Tracker',
  'Rogue', 'Maverick', 'Outlaw', 'Bandit', 'Ronin', 'Viking', 'Spartan', 'Titan', 'Atlas', 'Comet',
];

/** How many players should be left at time t in a well-paced match. */
export const paceAlive = (cfg: DayConfig, t: number): number => {
  const x = t / (cfg.shrinks[0].t0 / 70);
  for (let i = 1; i < PACE.length; i++) {
    if (x <= PACE[i][0]) {
      const [x0, y0] = PACE[i - 1];
      const [x1, y1] = PACE[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return 1;
};

export const DEFAULT_TIERS = [40, 35, 16, 8];
export const EASY_TIERS = [62, 28, 9, 0];
const LOOT_CELL = 20;
const AGENT_CELL = 40;

const gauss = (R: () => number): number => (R() + R() + R() - 1.5) * 2;

export class Match {
  readonly cfg: DayConfig;
  readonly w: World;
  readonly R: () => number;
  readonly autopilot: boolean;
  readonly keepEvents: boolean;
  readonly runToEnd: boolean;
  readonly opts: MatchOptions;
  /** How much worse bots aim at you than at each other. */
  readonly dodge: number;
  t = 0;
  tick = 0;
  agents: Agent[] = [];
  player: Agent;
  loot: Loot[] = [];
  traps: Trap[] = [];
  strikes: Strike[] = [];
  nades: Nade[] = [];
  smokes: Smoke[] = [];
  ev: MatchEvent[] = [];
  feed: FeedEntry[] = [];
  alive = 0;
  over = false;
  won = false;
  stage = 0;
  /** Loot the player is standing on but must choose to take (a gun when both slots are full). */
  offer = -1;
  /** Which item inside an offered crate (−1 for loot on the ground). */
  offerIdx = -1;
  private offerKind: ItemKind | null = null;
  /** Aim-assist target and when it was locked. */
  target = -1;
  targetT = 0;
  /** When your aim-help target last went down or out of sight. */
  lostAt = -9;
  lastActive = 0;
  idleLevel = 0;
  huntX = 0;
  huntY = 0;
  trapKits = 1;
  trapPlaced: [number, number] | null = null;
  caughtBy: string | null = null;
  land: [number, number] | null = null;
  path: number[] = [];
  claims = new Map<number, { a: number; until: number }>();
  /** True while bots should leave each other alone, to keep the lobby from emptying too fast. */
  calm = false;
  /** Bots currently fighting you, and how many are allowed to. */
  attackers = 0;
  tokens = 1;
  private lootGrid: number[][];
  private lootCols: number;
  private agentGrid: number[][];
  private agentCols: number;
  private nextHuntT = 0;
  private nextHuntInfo = 0;
  private nextAimed = 0;
  private nextAmbient = 4;
  private dropsDone = 0;
  private nextPath = 0;

  constructor(cfg: DayConfig, o: MatchOptions) {
    this.cfg = cfg;
    this.w = cfg.world;
    this.R = mulberry32(o.seed >>> 0 || 1);
    this.autopilot = !!o.autopilot;
    this.keepEvents = o.events !== false;
    this.runToEnd = !!o.runToEnd;
    this.opts = o;
    this.dodge = (o.easy ? PLAYER_DODGE * 1.35 : PLAYER_DODGE) * (o.view === 'tpp' ? TPP_DODGE : 1);
    const size = this.w.size;
    this.lootCols = Math.ceil(size / LOOT_CELL);
    this.lootGrid = Array.from({ length: this.lootCols * this.lootCols }, () => []);
    this.agentCols = Math.ceil(size / AGENT_CELL);
    this.agentGrid = Array.from({ length: this.agentCols * this.agentCols }, () => []);

    for (const l of this.w.loot) this.addLoot(l.x, l.y, l.item, -1, 0);
    if (!o.bootcamp) for (const tp of cfg.traps) this.traps.push({ id: this.traps.length, x: tp.x, y: tp.y, owner: null, ownerId: -1, armT: 0, used: false, founder: false });
    for (const ft of (o.bootcamp ? [] : (o.founderTraps ?? [])).slice(0, 60)) {
      if (!Number.isFinite(ft.x) || !Number.isFinite(ft.y) || !onLand(this.w, ft.x, ft.y, 0.99)) continue;
      this.traps.push({ id: this.traps.length, x: ft.x, y: ft.y, owner: ft.u, ownerId: -1, armT: 0, used: false, founder: true });
    }

    const [px, py] = planeAt(cfg, 0);
    const mk = (id: number, name: string, bot: boolean, tier: number): Agent => ({
      id, name, bot, tier, x: px, y: py, px, py, palt: PLANE_ALT, pface: 0, vx: 0, vy: 0, wx: 0, wy: 0, face: 0,
      stage: 'plane', alt: PLANE_ALT, hp: MAX_HP, armor: 0, armorMax: 0, shield: 0, alive: true,
      deathT: 0, place: 0, killer: -1, cause: null, killW: null, guns: [null, null], cur: 0,
      bandages: 0, medkits: 0, healKind: null, healEnd: 0, energyEnd: 0, radarEnd: 0, rootEnd: 0,
      nextShot: 0, reloadEnd: 0, swapEnd: 0, kills: 0, dmg: 0, hurtT: -99, hurtBy: -1, shotT: -99,
      jumpT: 0, landT: 0, inStorm: false, crouch: false, bush: -1, frags: 0, smokes: 0, nadeCd: 0, brain: null,
    });
    this.player = mk(0, o.name, false, -1);
    // You land with a sidearm and some bandages. The bots land with nothing.
    this.player.guns[0] = { id: 'pistol', mag: WEAPONS.pistol.mag };
    this.player.bandages = 2;
    this.player.shield = SHIELD.max;
    if (o.bootcamp) {
      // Start a little hurt, so there's something to heal.
      this.player.hp = 55;
      this.player.shield = 0;
      this.player.medkits = 1;
    }
    this.agents.push(this.player);

    const bots = o.bootcamp ? 9 : 99;
    const counts = o.bootcamp ? [9, 0, 0, 0] : (o.tierCounts ?? (o.easy ? EASY_TIERS : DEFAULT_TIERS));
    const tiers: number[] = [];
    counts.forEach((n, tier) => {
      for (let i = 0; i < n; i++) tiers.push(tier);
    });
    while (tiers.length < bots) tiers.push(1);
    tiers.length = bots;
    // Shuffle tiers and names so every match is a new lobby.
    const names = CALLSIGNS.slice();
    for (let i = names.length - 1; i > 0; i--) {
      const j = Math.floor(this.R() * (i + 1));
      [names[i], names[j]] = [names[j], names[i]];
    }
    for (let i = tiers.length - 1; i > 0; i--) {
      const j = Math.floor(this.R() * (i + 1));
      [tiers[i], tiers[j]] = [tiers[j], tiers[i]];
    }
    for (let i = 0; i < bots; i++) {
      const a = mk(i + 1, names[i % names.length], true, tiers[i]);
      a.brain = initBrain(this, TIERS[tiers[i]]);
      this.agents.push(a);
    }
    if (this.autopilot) this.player.brain = initBrain(this, o.autoTier ?? PRO, true);
    this.alive = this.agents.length;
  }

  // ---------------------------------------------------------------- helpers

  emit(e: MatchEvent): void {
    if (this.keepEvents) this.ev.push(e);
  }

  addLoot(x: number, y: number, item: LootKind, mag: number, spawnT: number, contents: CrateItem[] | null = null, owner: string | null = null): number {
    const id = this.loot.length;
    let dflt = 1;
    if (isGun(item)) dflt = WEAPONS[item].mag;
    else if (item === 'vest1' || item === 'vest2') dflt = ARMOR[item];
    else if (item === 'bandage') dflt = 3;
    this.loot.push({ id, x, y, item, mag: mag < 0 ? dflt : mag, taken: false, spawnT, contents, owner });
    this.lootGrid[this.lootCell(x, y)].push(id);
    return id;
  }

  private lootCell(x: number, y: number): number {
    const c = this.lootCols;
    return clamp(Math.floor(y / LOOT_CELL), 0, c - 1) * c + clamp(Math.floor(x / LOOT_CELL), 0, c - 1);
  }

  /** Calls fn for each loot item (not taken) within r of (x, y). */
  forLootNear(x: number, y: number, r: number, fn: (l: Loot, d: number) => void): void {
    const c = this.lootCols;
    const x0 = clamp(Math.floor((x - r) / LOOT_CELL), 0, c - 1);
    const x1 = clamp(Math.floor((x + r) / LOOT_CELL), 0, c - 1);
    const y0 = clamp(Math.floor((y - r) / LOOT_CELL), 0, c - 1);
    const y1 = clamp(Math.floor((y + r) / LOOT_CELL), 0, c - 1);
    for (let gy = y0; gy <= y1; gy++)
      for (let gx = x0; gx <= x1; gx++)
        for (const id of this.lootGrid[gy * c + gx]) {
          const l = this.loot[id];
          if (l.taken) continue;
          const d = Math.hypot(l.x - x, l.y - y);
          if (d <= r) fn(l, d);
        }
  }

  /** Calls fn for each living agent on the ground within r of (x, y). */
  forAgentsNear(x: number, y: number, r: number, fn: (a: Agent, d: number) => void): void {
    const c = this.agentCols;
    const x0 = clamp(Math.floor((x - r) / AGENT_CELL), 0, c - 1);
    const x1 = clamp(Math.floor((x + r) / AGENT_CELL), 0, c - 1);
    const y0 = clamp(Math.floor((y - r) / AGENT_CELL), 0, c - 1);
    const y1 = clamp(Math.floor((y + r) / AGENT_CELL), 0, c - 1);
    for (let gy = y0; gy <= y1; gy++)
      for (let gx = x0; gx <= x1; gx++)
        for (const id of this.agentGrid[gy * c + gx]) {
          const a = this.agents[id];
          if (!a.alive) continue;
          const d = Math.hypot(a.x - x, a.y - y);
          if (d <= r) fn(a, d);
        }
  }

  private rebuildAgentGrid(): void {
    for (const cell of this.agentGrid) cell.length = 0;
    const c = this.agentCols;
    for (const a of this.agents) {
      if (!a.alive || a.stage !== 'ground') continue;
      const i = clamp(Math.floor(a.y / AGENT_CELL), 0, c - 1) * c + clamp(Math.floor(a.x / AGENT_CELL), 0, c - 1);
      this.agentGrid[i].push(a.id);
    }
  }

  /** Clear line between two points (buildings and rocks block it). */
  clearLine(ax: number, ay: number, bx: number, by: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const d = Math.hypot(dx, dy);
    if (d < 0.01) return true;
    return raycast(this.w, ax, ay, dx / d, dy / d, d) >= d - BODY_R;
  }

  /** Can `a` see `e` within `range`? Trees hide people; gunfire gives them away. */
  canSee(a: Agent, e: Agent, range: number): boolean {
    const dx = e.x - a.x;
    const dy = e.y - a.y;
    const d = Math.hypot(dx, dy);
    if (this.opts.tppSim && a === this.player && this.autopilot) {
      let off = Math.abs(Math.atan2(dy, dx) - a.face);
      if (off > Math.PI) off = Math.PI * 2 - off;
      const heard = this.t - e.shotT < 1 && d < 45;
      const hitMe = this.t - a.hurtT < 2 && a.hurtBy === e.id;
      if (off > 1.05 && d > 10 && !heard && !hitMe) return false;
    }
    let r = Math.min(range, this.cfg.sight);
    if (e === this.player && a.bot) r = Math.min(r, PLAYER_EXPOSE * (this.opts.view === 'tpp' ? TPP_EXPOSE : 1));
    if (underTree(this.w, e.x, e.y)) r *= 0.55;
    // In a bush you're hard to spot, crouched in one you're nearly invisible.
    if (e.bush >= 0) r *= e.crouch ? 0.25 : 0.45;
    else if (e.crouch) r *= 0.75;
    if (this.t - e.shotT < 1) r = Math.max(r, Math.min(range * 1.35, this.cfg.sight * 1.8));
    r = Math.max(r, 3.5);
    if (d > r) return false;
    // Smoke hides everyone in it and behind it.
    if (this.smokes.length && d > 2.5 && this.smokeBlocks(a.x, a.y, e.x, e.y)) return false;
    return this.clearLine(a.x, a.y, e.x, e.y);
  }

  /** How thick a smoke cloud is right now (0 none … 1 full). */
  private smokeK(sm: Smoke): number {
    const t = this.t;
    if (t >= sm.t1 || t < sm.t0) return 0;
    return Math.min(1, (t - sm.t0) / 1.5) * Math.min(1, (sm.t1 - t) / 2);
  }

  inSmoke(x: number, y: number): boolean {
    for (const sm of this.smokes) {
      const k = this.smokeK(sm);
      if (k > 0.3 && Math.hypot(x - sm.x, y - sm.y) < sm.r * 0.85 * k) return true;
    }
    return false;
  }

  /** Does smoke block the view from (ax, ay) to (bx, by)? */
  smokeBlocks(ax: number, ay: number, bx: number, by: number): boolean {
    for (const sm of this.smokes) {
      const k = this.smokeK(sm);
      if (k > 0.3 && distToSeg(sm.x, sm.y, ax, ay, bx, by) < sm.r * 0.7 * k) return true;
    }
    return false;
  }

  gun(a: Agent): Gun | null {
    return a.guns[a.cur];
  }

  weapon(a: Agent): WeaponId {
    const g = a.guns[a.cur];
    return g ? g.id : 'fists';
  }

  zone() {
    return zoneAt(this.cfg, this.t);
  }

  // ---------------------------------------------------------------- actions

  jump(a: Agent): void {
    if (a.stage !== 'plane' || !a.alive) return;
    a.stage = 'fall';
    a.alt = PLANE_ALT;
    a.jumpT = this.t;
    this.emit({ k: 'jump', a: a.id });
  }

  openChute(a: Agent): void {
    if (a.stage !== 'fall' || a.alt > PLANE_ALT - 30) return;
    a.stage = 'chute';
    this.emit({ k: 'chute', a: a.id });
  }

  fire(a: Agent, ang: number): boolean {
    const t = this.t;
    if (!a.alive || a.stage !== 'ground' || t < a.nextShot || t < a.swapEnd || a.reloadEnd > 0 || t < a.rootEnd - TRAP_ROOT + 0.4) return false;
    const g = a.guns[a.cur];
    const def = WEAPONS[g ? g.id : 'fists'];
    if (g && g.mag <= 0) {
      this.startReload(a);
      if (a === this.player) this.emit({ k: 'empty', a: a.id });
      return false;
    }
    a.healKind = null;
    a.nextShot = t + def.rof;
    a.shotT = t;
    a.face = ang;
    if (g) g.mag--;
    const moving = a.vx * a.vx + a.vy * a.vy > 4;
    const sm = moving ? 1.35 : 1;
    for (let k = 0; k < def.pellets; k++) {
      const an = ang + (this.R() * 2 - 1) * def.spread * sm;
      const dx = Math.cos(an);
      const dy = Math.sin(an);
      let best = raycast(this.w, a.x, a.y, dx, dy, def.range);
      let hit: Agent | null = null;
      for (const e of this.agents) {
        if (!e.alive || e === a || e.stage !== 'ground') continue;
        const ox = e.x - a.x;
        const oy = e.y - a.y;
        const along = ox * dx + oy * dy;
        if (along < 0 || along - HIT_R > best) continue;
        const perp2 = ox * ox + oy * oy - along * along;
        if (perp2 > HIT_R * HIT_R) continue;
        const tt = Math.max(0, along - Math.sqrt(HIT_R * HIT_R - perp2));
        if (tt < best) {
          best = tt;
          hit = e;
        }
      }
      if (k < 3 || hit) this.emit({ k: 'shot', a: a.id, x0: a.x, y0: a.y, x1: a.x + dx * best, y1: a.y + dy * best, w: def.id, hit: !!hit });
      if (hit) this.damage(hit, def.dmg * falloff(def, best), a, 'gun', def.id);
    }
    if (g && g.mag <= 0) this.startReload(a);
    return true;
  }

  damage(v: Agent, amount: number, src: Agent | null, cause: Cause, w: WeaponId | null): void {
    if (!v.alive || amount <= 0) return;
    let armor = false;
    if (v.shield > 0 && cause !== 'storm') {
      const ab = Math.min(v.shield, amount);
      v.shield -= ab;
      amount -= ab;
      armor = true;
    }
    if ((cause === 'gun' || cause === 'blast') && v.armor > 0) {
      const ab = Math.min(v.armor, amount * (cause === 'blast' ? 0.35 : ARMOR_ABSORB));
      v.armor -= ab;
      amount -= ab;
      armor = true;
    }
    v.hp -= amount;
    // Boot camp: you can get hurt, but not knocked out.
    if (this.opts.bootcamp && v === this.player && v.hp < 20) {
      amount -= 20 - v.hp;
      v.hp = 20;
    }
    if (src && src !== v) {
      src.dmg += amount;
      v.hurtBy = src.id;
    }
    // The storm doesn't count as being in a fight (you can still patch up in it).
    if (cause !== 'storm') {
      v.hurtT = this.t;
      this.emit({ k: 'hit', a: src ? src.id : -1, v: v.id, dmg: amount, armor, cause });
    }
    if (v.brain && src && src !== v && src.alive) v.brain.hurtBy = src.id;
    if (v.hp <= 0.001) this.kill(v, src, cause, w);
  }

  kill(v: Agent, src: Agent | null, cause: Cause, w: WeaponId | null): void {
    if (!v.alive) return;
    v.alive = false;
    v.hp = 0;
    v.deathT = this.t;
    v.cause = cause;
    v.killW = w;
    v.killer = src && src !== v ? src.id : -1;
    this.alive--;
    v.place = this.alive + 1;
    if (src && src !== v) src.kills++;
    // Everything they carried goes into one crate with their name on it.
    const contents: CrateItem[] = [];
    for (const g of v.guns) if (g) contents.push({ item: g.id, n: g.mag });
    if (v.armor > 8) contents.push({ item: v.armorMax >= ARMOR.vest2 ? 'vest2' : 'vest1', n: Math.round(v.armor) });
    if (v.medkits > 0) contents.push({ item: 'medkit', n: v.medkits });
    if (v.bandages > 0) contents.push({ item: 'bandage', n: v.bandages });
    if (v.frags > 0) contents.push({ item: 'frag', n: v.frags });
    if (v.smokes > 0) contents.push({ item: 'smoke', n: v.smokes });
    if (contents.length > 0) {
      let [x, y] = resolveCollisions(this.w, v.x, v.y, 0.8);
      if (!onLand(this.w, x, y, 0.995)) [x, y] = [v.x, v.y];
      this.addLoot(x, y, 'crate', 0, 0, contents, v.name);
    }
    this.feed.push({ t: this.t, a: v.killer, v: v.id, cause, w });
    if (this.feed.length > 40) this.feed.splice(0, this.feed.length - 40);
    this.emit({ k: 'kill', a: v.killer, v: v.id, cause, w });
    if (v === this.player && !this.runToEnd && !this.opts.spectate) this.over = true;
  }

  startReload(a: Agent): void {
    const g = a.guns[a.cur];
    if (!g || a.reloadEnd > 0 || g.mag >= WEAPONS[g.id].mag) return;
    a.reloadEnd = this.t + WEAPONS[g.id].reload;
    a.healKind = null;
    this.emit({ k: 'reload', a: a.id });
  }

  swap(a: Agent, slot?: number): void {
    const to = slot ?? 1 - a.cur;
    if (to === a.cur || to < 0 || to > 1) return;
    if (!a.guns[to] && !a.guns[a.cur]) return;
    a.cur = to;
    a.reloadEnd = 0;
    const g = a.guns[to];
    a.swapEnd = this.t + WEAPONS[g ? g.id : 'fists'].swap;
  }

  /** Starts healing with the best item for the moment. */
  startHeal(a: Agent, kind?: HealKind): boolean {
    if (a.healKind || a.stage !== 'ground' || !a.alive) return false;
    let k: HealKind | null = kind ?? null;
    if (!k) {
      if (a.medkits > 0 && a.hp < 55) k = 'medkit';
      else if (a.bandages > 0 && a.hp < HEALS.bandage.cap) k = 'bandage';
      else if (a.medkits > 0 && a.hp < MAX_HP - 5) k = 'medkit';
    }
    if (!k) return false;
    if (k === 'bandage' && (a.bandages <= 0 || a.hp >= HEALS.bandage.cap)) return false;
    if (k === 'medkit' && (a.medkits <= 0 || a.hp >= MAX_HP)) return false;
    a.healKind = k;
    a.healEnd = this.t + HEALS[k].time;
    a.reloadEnd = 0;
    return true;
  }

  canHeal(a: Agent): boolean {
    return (a.bandages > 0 && a.hp < HEALS.bandage.cap) || (a.medkits > 0 && a.hp < MAX_HP - 1);
  }

  placeTrap(a: Agent): boolean {
    if (a !== this.player || a.stage !== 'ground' || !a.alive || this.trapKits <= 0) return false;
    this.trapKits--;
    this.traps.push({ id: this.traps.length, x: a.x, y: a.y, owner: a.name, ownerId: a.id, armT: this.t + TRAP_ARM, used: false, founder: false });
    this.trapPlaced = [Math.round(a.x * 10) / 10, Math.round(a.y * 10) / 10];
    return true;
  }

  /**
   * Gives `a` an item if it helps. `took` says whether it was used; `amount` is how many of a stack;
   * `out` is a gun that had to be put down; `choose` means the player must tap Take (both slots full).
   */
  private giveItem(a: Agent, item: ItemKind, n: number, swapIn: boolean): { took: boolean; amount: number; out: Gun | null; choose: boolean } {
    const no = { took: false, amount: 0, out: null, choose: false };
    const yes = (amount: number, out: Gun | null = null) => ({ took: true, amount, out, choose: false });
    if (isGun(item)) {
      const same = a.guns.find((g) => g && g.id === item);
      if (same) {
        // The same gun again: use it to fill your magazine.
        if (same.mag < WEAPONS[item].mag && n > 0) {
          same.mag = WEAPONS[item].mag;
          return yes(1);
        }
        return no;
      }
      const empty = a.guns.indexOf(null);
      if (empty >= 0) {
        a.guns[empty] = { id: item, mag: n };
        if (!a.guns[a.cur]) this.swap(a, empty);
        return yes(1);
      }
      let slot = -1;
      if (a.bot || (a === this.player && this.autopilot)) {
        const r0 = WEAPONS[a.guns[0]!.id].rank;
        const r1 = WEAPONS[a.guns[1]!.id].rank;
        if (WEAPONS[item].rank > Math.min(r0, r1)) slot = r0 <= r1 ? 0 : 1;
      } else if (swapIn) slot = a.cur;
      else return { took: false, amount: 0, out: null, choose: true };
      if (slot < 0) return no;
      const old = a.guns[slot]!;
      a.guns[slot] = { id: item, mag: n };
      if (slot === a.cur) a.reloadEnd = 0;
      return yes(1, old);
    }
    if (item === 'vest1' || item === 'vest2') {
      if (n <= a.armor + 2) return no;
      a.armor = n;
      a.armorMax = ARMOR[item];
      return yes(1);
    }
    if (item === 'bandage' || item === 'medkit' || item === 'frag' || item === 'smoke') {
      const have = item === 'bandage' ? a.bandages : item === 'medkit' ? a.medkits : item === 'frag' ? a.frags : a.smokes;
      const cap = item === 'bandage' ? MAX_BANDAGES : item === 'medkit' ? MAX_MEDKITS : item === 'frag' ? MAX_FRAGS : MAX_SMOKES;
      const k = Math.min(n, cap - have);
      if (k <= 0) return no;
      if (item === 'bandage') a.bandages += k;
      else if (item === 'medkit') a.medkits += k;
      else if (item === 'frag') a.frags += k;
      else a.smokes += k;
      return yes(k);
    }
    if (item === 'energy') {
      a.energyEnd = this.t + ENERGY.time;
      return yes(1);
    }
    a.radarEnd = this.t + RADAR_TIME;
    return yes(1);
  }

  /** Picks up what is useful from loot or a crate. A gun with both slots full needs `swapIn` (the player taps Take). */
  takeLoot(a: Agent, l: Loot, swapIn: boolean): boolean {
    if (l.taken || l.spawnT > this.t) return false;
    const it = l.item;
    if (it === 'drop') {
      // Supply drop: heavy vest, a medkit, bandages, an energy drink and the best gun you don't have.
      a.armor = ARMOR.vest2;
      a.armorMax = ARMOR.vest2;
      a.medkits = Math.min(MAX_MEDKITS, a.medkits + 1);
      a.bandages = Math.min(MAX_BANDAGES, a.bandages + 2);
      a.frags = Math.min(MAX_FRAGS, a.frags + 2);
      a.smokes = Math.min(MAX_SMOKES, a.smokes + 1);
      a.energyEnd = this.t + ENERGY.time;
      const want: GunId = a.guns.some((g) => g?.id === 'sniper') ? 'rifle' : 'sniper';
      if (!a.guns.some((g) => g?.id === want)) {
        const empty = a.guns.indexOf(null);
        if (empty >= 0) a.guns[empty] = { id: want, mag: WEAPONS[want].mag };
        else {
          const slot = WEAPONS[a.guns[0]!.id].rank <= WEAPONS[a.guns[1]!.id].rank ? 0 : 1;
          const old = a.guns[slot]!;
          this.addLoot(a.x + 1, a.y, old.id, old.mag, 0);
          a.guns[slot] = { id: want, mag: WEAPONS[want].mag };
        }
        if (!a.guns[a.cur]) a.cur = a.guns[0] ? 0 : 1;
      }
      l.taken = true;
      this.claims.delete(l.id);
      this.emit({ k: 'pickup', a: a.id, item: it });
      return true;
    }
    if (it === 'crate') {
      const items = l.contents ?? [];
      const keep: CrateItem[] = [];
      const putBack: CrateItem[] = [];
      let got = false;
      // Decide what the player picked before anything in the crate moves.
      const pickIdx = swapIn && a === this.player && this.offer === l.id ? this.offerIdx : -1;
      const pickKind = this.offerKind;
      let bestOffer = -1;
      let bestRank = -1;
      items.forEach((c, i) => {
        const chosen = i === pickIdx && c.item === pickKind;
        const r = this.giveItem(a, c.item, c.n, chosen);
        if (r.choose && a === this.player && isGun(c.item) && WEAPONS[c.item].rank > bestRank) {
          bestRank = WEAPONS[c.item].rank;
          bestOffer = keep.length;
        }
        if (!r.took) {
          keep.push(c);
          return;
        }
        got = true;
        this.emit({ k: 'pickup', a: a.id, item: c.item });
        if ((c.item === 'bandage' || c.item === 'medkit' || c.item === 'frag' || c.item === 'smoke') && c.n - r.amount > 0) keep.push({ item: c.item, n: c.n - r.amount });
        if (r.out) putBack.push({ item: r.out.id, n: r.out.mag });
      });
      l.contents = [...keep, ...putBack];
      if (bestOffer >= 0 && a === this.player) {
        // Offer the best gun you could swap to (index in the updated crate).
        this.offer = l.id;
        this.offerIdx = bestOffer;
        this.offerKind = l.contents[bestOffer].item;
      }
      if (l.contents.length === 0) l.taken = true;
      if (got) this.claims.delete(l.id);
      return got;
    }
    const r = this.giveItem(a, it, l.mag, swapIn && a === this.player && this.offer === l.id);
    if (r.choose && a === this.player) {
      this.offer = l.id;
      this.offerIdx = -1;
      this.offerKind = it;
    }
    if (!r.took) return false;
    if ((it === 'bandage' || it === 'medkit' || it === 'frag' || it === 'smoke') && l.mag - r.amount > 0) l.mag -= r.amount;
    else l.taken = true;
    if (r.out) this.addLoot(a.x + (this.R() - 0.5), a.y + (this.R() - 0.5), r.out.id, r.out.mag, 0);
    this.claims.delete(l.id);
    this.emit({ k: 'pickup', a: a.id, item: it });
    return true;
  }

  /** The gun the player can choose to take right now, if any. */
  offerItem(): ItemKind | null {
    if (this.offer < 0) return null;
    const l = this.loot[this.offer];
    if (l.taken) return null;
    const it = l.item;
    if (it === 'crate') return l.contents?.[this.offerIdx]?.item ?? null;
    if (it === 'drop') return null;
    return it;
  }

  /** You leave the drop (from the pause menu): it counts as being eliminated now. */
  forfeit(): void {
    const p = this.player;
    if (!p.alive || this.over) return;
    this.kill(p, null, 'quit', null);
    this.over = true;
  }

  // ---------------------------------------------------------------- the tick

  step(inp: PlayerInput): void {
    if (this.over) return;
    this.t += DT;
    this.tick++;
    const t = this.t;
    const cfg = this.cfg;

    const st = stageAt(cfg, t);
    if (st !== this.stage) {
      this.stage = st;
      this.emit({ k: 'zone', stage: st });
    }

    for (const a of this.agents) {
      a.px = a.x;
      a.py = a.y;
      a.palt = a.alt;
      a.pface = a.face;
    }

    // Control.
    if (this.autopilot) {
      const p = this.player;
      if (p.alive) {
        if (p.brain && t >= p.brain.next) botThink(this, p);
        botAct(this, p);
        if (Math.abs(p.wx) + Math.abs(p.wy) > 0.1 || t - p.shotT < 0.2) this.lastActive = t;
        if (p.stage === 'ground' && this.trapKits > 0 && t - p.landT > 25) this.placeTrap(p);
      }
    } else this.controlPlayer(inp);
    for (let i = 1; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.alive) continue;
      if (a.brain && t >= a.brain.next) botThink(this, a);
      botAct(this, a);
    }

    // Movement, timers and pickups.
    const [planeX, planeY] = planeAt(cfg, t);
    const forceJump = t >= cfg.plane.dur;
    for (const a of this.agents) {
      if (!a.alive) continue;
      if (a.stage === 'plane') {
        a.x = planeX;
        a.y = planeY;
        if (forceJump) this.jump(a);
        continue;
      }
      if (a.stage === 'fall' || a.stage === 'chute') {
        this.moveAir(a);
        continue;
      }
      this.moveGround(a);
      this.timers(a);
      if (a === this.player) {
        this.offer = -1;
        this.offerIdx = -1;
      }
      this.forLootNear(a.x, a.y, PICK_R, (l) => {
        this.takeLoot(a, l, false);
      });
      this.checkTraps(a);
    }

    if (this.tick % 15 === 0) this.calm = this.alive < this.targetAlive();
    let att = 0;
    for (const a of this.agents) if (a.alive && a.brain && a !== this.player && a.brain.tgt === 0 && t - a.brain.lastSeen < 1.5) att++;
    this.attackers = att;
    this.tokens = this.idleLevel === 2 ? 6 : TOKENS[Math.min(this.stage, TOKENS.length - 1)];
    this.rebuildAgentGrid();
    this.storm();
    this.lightning();
    this.supplyDrops();
    this.updateNades();
    this.director();

    // Your path, once a second.
    const p = this.player;
    if (t >= this.nextPath && p.alive) {
      this.nextPath = Math.floor(t) + 1;
      this.path.push(Math.round(p.x), Math.round(p.y));
    }

    // Expire loot claims now and then.
    if (this.tick % 30 === 0) for (const [id, c] of this.claims) if (c.until < t || !this.agents[c.a].alive) this.claims.delete(id);

    if (p.alive && this.alive === 1) {
      this.won = true;
      this.over = true;
      p.place = 1;
    }
    if ((this.runToEnd || this.opts.spectate) && this.alive <= 1) this.over = true;
    // Safety net: nobody can outlast this.
    if (t > cfg.endT + 90 && !this.over) {
      if (p.alive) this.kill(p, null, 'storm', null);
      this.over = true;
    }
  }

  private controlPlayer(inp: PlayerInput): void {
    const p = this.player;
    if (!p.alive) return;
    const t = this.t;
    // Any deliberate push on the stick counts as playing (the stick has a gentle curve now, so a slow
    // creep is a small number).
    const walking = Math.hypot(inp.mx, inp.my) > 0.04;
    if (walking || inp.fire || inp.aim !== null || inp.heal || inp.reload) this.lastActive = t;
    let mx = inp.mx;
    let my = inp.my;
    const m = Math.hypot(mx, my);
    if (m > 1) {
      mx /= m;
      my /= m;
    }
    p.wx = mx;
    p.wy = my;
    if (p.stage === 'plane') {
      if (inp.jump) this.jump(p);
      return;
    }
    if (p.stage === 'fall') {
      if (inp.jump) this.openChute(p);
      return;
    }
    if (p.stage === 'chute') return;

    // Aim help looks the way you look: the camera in 3D (and only what's in front of it), otherwise
    // the way you face.
    const look = inp.look ?? null;
    let tgt = this.pickTarget(p, look ?? p.face, look !== null ? 1.05 : Math.PI);
    let aim: number | null = null;
    let manual = false;
    if (inp.aim !== null && inp.soft) {
      // Gentle assist: snap to an enemy near where you are pointing.
      manual = true;
      const near = this.softTarget(p, inp.aim);
      tgt = near;
      if (near) {
        if (near.id !== this.target) {
          this.target = near.id;
          this.targetT = this.t - ASSIST.acquire;
        }
        aim = Math.atan2(near.y - near.vy * ASSIST.lag - p.y, near.x - near.vx * ASSIST.lag - p.x) + gauss(this.R) * ASSIST.err;
      } else aim = inp.aim;
    } else if (inp.aim !== null) {
      aim = inp.aim;
      manual = true;
    } else if (tgt) {
      const ax = tgt.x - tgt.vx * ASSIST.lag;
      const ay = tgt.y - tgt.vy * ASSIST.lag;
      aim = Math.atan2(ay - p.y, ax - p.x) + gauss(this.R) * ASSIST.err;
    }
    // Turning. Your own aim is instant. Aim help and running turn you quickly but never in a single
    // step, and right after a kill you keep facing the same way for a moment, so the next enemy (or
    // the way you're running) is a visible turn instead of a snap to the opposite side.
    const settling = t - this.lostAt < SETTLE;
    const want = aim ?? (walking && !settling ? Math.atan2(my, mx) : null);
    if (want !== null) {
      if (manual) p.face = want;
      else {
        const d = Math.atan2(Math.sin(want - p.face), Math.cos(want - p.face));
        const step = TURN_RATE * DT;
        const f = Math.abs(d) <= step ? want : p.face + Math.sign(d) * step;
        p.face = Math.atan2(Math.sin(f), Math.cos(f));
      }
    }
    // Aim help only shoots once you're turned towards its target.
    const lined = aim === null || manual || Math.abs(Math.atan2(Math.sin(aim - p.face), Math.cos(aim - p.face))) < 0.3;
    // Simple mode shoots by itself whenever aim assist has someone in its sights.
    const autoShoot = !inp.fire && !!inp.autoFire && !!tgt;
    if (inp.fire || autoShoot) {
      if (inp.aim !== null) this.fire(p, aim ?? inp.aim);
      else if (tgt) {
        if (t - this.targetT >= ASSIST.acquire && aim !== null && lined) this.fire(p, aim);
      } else this.fire(p, p.face);
    }
    if (inp.reload) this.startReload(p);
    if (inp.swap) this.swap(p);
    if (inp.heal) this.startHeal(p);
    if (inp.trap) this.placeTrap(p);
    if (inp.crouch) p.crouch = !p.crouch;
    if (inp.toss) this.throwNade(p, inp.toss.kind, inp.toss.x, inp.toss.y);
    if (inp.take && this.offer >= 0) this.takeLoot(p, this.loot[this.offer], true);
    if (inp.quit) this.forfeit();
  }

  /** The enemy in sight and in range closest to the direction `ang` (within about 17°). */
  softTarget(p: Agent, ang: number): Agent | null {
    const def = WEAPONS[this.weapon(p)];
    const range = def.id === 'fists' ? 2.6 : def.range * 1.05;
    const found: { a: Agent | null; off: number } = { a: null, off: 0.3 };
    this.forAgentsNear(p.x, p.y, range, (e) => {
      if (e === p) return;
      let off = Math.abs(Math.atan2(e.y - p.y, e.x - p.x) - ang);
      if (off > Math.PI) off = Math.PI * 2 - off;
      if (off >= found.off || !this.canSee(p, e, range)) return;
      found.a = e;
      found.off = off;
    });
    return found.a;
  }

  /**
   * Aim-assist target for the player: an enemy in sight and in range, nearest first but favouring
   * the ones in front of `ref` (an enemy behind you has to be about half as far away to win), and
   * only within `maxOff` of it. Sticky. Right after a target goes down it only looks roughly the
   * same way for a moment, so a kill never swings you round to someone behind you.
   */
  pickTarget(p: Agent, ref: number = p.face, maxOff = Math.PI): Agent | null {
    const def = WEAPONS[this.weapon(p)];
    const range = def.id === 'fists' ? 2.6 : def.range * 1.05;
    const offOf = (e: Agent): number => {
      const a = Math.atan2(e.y - p.y, e.x - p.x) - ref;
      return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    };
    const cur = this.target >= 0 ? this.agents[this.target] : null;
    if (cur) {
      const d = Math.hypot(cur.x - p.x, cur.y - p.y);
      if (cur.alive && cur.stage === 'ground' && d <= range * 1.1 && offOf(cur) <= maxOff + 0.35 && this.canSee(p, cur, range * 1.1)) {
        // Switch only if someone is much closer, and roughly the same way.
        const closer: { a: Agent | null } = { a: null };
        this.forAgentsNear(p.x, p.y, d * 0.55, (e) => {
          if (e !== p && !closer.a && offOf(e) < Math.min(maxOff, 1.2) && this.canSee(p, e, range)) closer.a = e;
        });
        if (!closer.a) return cur;
      } else this.lostAt = this.t; // down, out of sight or out of range
    }
    const lim = this.t - this.lostAt < SETTLE ? Math.min(maxOff, 0.9) : maxOff;
    const found: { a: Agent | null; s: number } = { a: null, s: Infinity };
    this.forAgentsNear(p.x, p.y, range, (e, d) => {
      if (e === p) return;
      const off = offOf(e);
      const score = d * (1 + off / Math.PI);
      if (off > lim || score >= found.s) return;
      if (!this.canSee(p, e, range)) return;
      found.a = e;
      found.s = score;
    });
    const b = found.a;
    if (b) {
      if (b.id !== this.target) {
        this.target = b.id;
        this.targetT = this.t;
      }
    } else this.target = -1;
    return b;
  }

  private moveAir(a: Agent): void {
    const chute = a.stage === 'chute';
    const vh = chute ? CHUTE_VH : FALL_VH;
    let wx = a.wx;
    let wy = a.wy;
    const m = Math.hypot(wx, wy);
    if (m > 1) {
      wx /= m;
      wy /= m;
    }
    a.vx += (wx * vh - a.vx) * Math.min(1, DT * 3);
    a.vy += (wy * vh - a.vy) * Math.min(1, DT * 3);
    a.x = clamp(a.x + a.vx * DT, 5, this.w.size - 5);
    a.y = clamp(a.y + a.vy * DT, 5, this.w.size - 5);
    // Drift back over the island if you steer out to sea.
    if (!onLand(this.w, a.x, a.y, 1.08)) {
      const [lx, ly] = clampToLand(this.w, a.x, a.y, 1.08);
      a.x = lx;
      a.y = ly;
    }
    if (Math.abs(wx) + Math.abs(wy) > 0.05) a.face = Math.atan2(wy, wx);
    a.alt -= (chute ? CHUTE_VY : FALL_VY) * DT;
    if (!chute && a.alt <= CHUTE_ALT) {
      a.stage = 'chute';
      this.emit({ k: 'chute', a: a.id });
    }
    if (a.alt <= 0) {
      a.alt = 0;
      a.stage = 'ground';
      a.landT = this.t;
      a.crouch = false;
      let [x, y] = onLand(this.w, a.x, a.y, 0.985) ? [a.x, a.y] : clampToLand(this.w, a.x, a.y, 0.97);
      [x, y] = resolveCollisions(this.w, x, y, BODY_R);
      a.x = x;
      a.y = y;
      a.vx = 0;
      a.vy = 0;
      if (a === this.player) this.land = [Math.round(x), Math.round(y)];
      this.emit({ k: 'land', a: a.id });
    }
  }

  private moveGround(a: Agent): void {
    const t = this.t;
    let wx = a.wx;
    let wy = a.wy;
    const m = Math.hypot(wx, wy);
    if (m > 1) {
      wx /= m;
      wy /= m;
    }
    let sp = RUN_SPEED;
    if (inRiver(this.w, a.x, a.y)) sp *= SWIM_MULT;
    if (a.healKind) sp *= 0.5;
    if (a.crouch) sp *= CROUCH_MULT;
    if (a.bush >= 0) sp *= BUSH_MULT;
    if (t < a.energyEnd) sp *= ENERGY.mult;
    if (t - a.shotT < 0.25) sp *= 0.85;
    if (t < a.rootEnd) sp = 0;
    let nx = a.x + wx * sp * DT;
    let ny = a.y + wy * sp * DT;
    [nx, ny] = resolveCollisions(this.w, nx, ny, BODY_R);
    if (!onLand(this.w, nx, ny, 0.995)) [nx, ny] = clampToLand(this.w, nx, ny, 0.99);
    a.vx = (nx - a.x) / DT;
    a.vy = (ny - a.y) / DT;
    a.x = nx;
    a.y = ny;
    a.bush = bushAt(this.w, nx, ny);
  }

  private timers(a: Agent): void {
    const t = this.t;
    if (a.reloadEnd > 0 && t >= a.reloadEnd) {
      const g = a.guns[a.cur];
      if (g) g.mag = WEAPONS[g.id].mag;
      a.reloadEnd = 0;
    }
    if (a.healKind && t >= a.healEnd) {
      const k = a.healKind;
      a.healKind = null;
      if (k === 'bandage' && a.bandages > 0) {
        a.bandages--;
        a.hp = Math.max(a.hp, Math.min(HEALS.bandage.cap, a.hp + HEALS.bandage.hp));
        this.emit({ k: 'heal', a: a.id, item: k });
      } else if (k === 'medkit' && a.medkits > 0) {
        a.medkits--;
        a.hp = MAX_HP;
        this.emit({ k: 'heal', a: a.id, item: k });
      }
    }
    if (t < a.energyEnd && a.hp < MAX_HP) a.hp = Math.min(MAX_HP, a.hp + ENERGY.regen * DT);
    if (a === this.player) {
      if (t - a.hurtT > REGEN.after && a.hp < REGEN.cap) a.hp = Math.min(REGEN.cap, a.hp + REGEN.rate * DT);
      if (t - a.hurtT > SHIELD.delay && a.shield < SHIELD.max) a.shield = Math.min(SHIELD.max, a.shield + SHIELD.rate * DT);
    }
  }

  private checkTraps(a: Agent): void {
    for (const tr of this.traps) {
      if (tr.used) continue;
      const dx = tr.x - a.x;
      if (dx > TRAP_R || dx < -TRAP_R) continue;
      const dy = tr.y - a.y;
      if (dy > TRAP_R || dy < -TRAP_R) continue;
      if (dx * dx + dy * dy > TRAP_R * TRAP_R || this.t < tr.armT || tr.ownerId === a.id) continue;
      if (a.brain && a.brain.d.trapAvoid > 0) {
        // Careful bots spot some traps and step around them.
        const h = ((tr.id * 7919 + a.id * 104729) % 1000) / 1000;
        if (h < a.brain.d.trapAvoid) continue;
      }
      tr.used = true;
      a.rootEnd = this.t + TRAP_ROOT;
      if (a === this.player && tr.owner && tr.founder) this.caughtBy = tr.owner;
      this.emit({ k: 'trap', v: a.id, owner: tr.owner, x: tr.x, y: tr.y });
      const owner = tr.ownerId >= 0 ? this.agents[tr.ownerId] : null;
      this.damage(a, TRAP_DMG, owner, 'trap', null);
      if (a.brain) a.brain.hold = 0;
      return;
    }
  }

  /** Throws a grenade towards (tx, ty). It lands short if it hits a wall or rock on the way. */
  throwNade(a: Agent, kind: NadeKind, tx: number, ty: number): boolean {
    if (!a.alive || a.stage !== 'ground') return false;
    if (kind === 'frag' ? a.frags <= 0 : a.smokes <= 0) return false;
    let dx = tx - a.x;
    let dy = ty - a.y;
    let d = Math.hypot(dx, dy);
    if (d < 0.5) {
      dx = Math.cos(a.face);
      dy = Math.sin(a.face);
      d = 1;
    }
    const ux = dx / d;
    const uy = dy / d;
    const want = clamp(d, 2, NADE.range);
    const hit = raycast(this.w, a.x, a.y, ux, uy, want);
    const dist = hit < want ? Math.max(1.2, hit - 0.6) : want;
    let [x1, y1] = [a.x + ux * dist, a.y + uy * dist];
    if (!onLand(this.w, x1, y1, 0.99)) [x1, y1] = clampToLand(this.w, x1, y1, 0.98);
    const flight = 0.45 + dist / 32;
    if (kind === 'frag') a.frags--;
    else a.smokes--;
    a.face = Math.atan2(uy, ux);
    a.healKind = null;
    this.nades.push({ id: this.nades.length, kind, owner: a.id, x0: a.x, y0: a.y, x1, y1, t0: this.t, tLand: this.t + flight, tBoom: this.t + flight + (kind === 'frag' ? NADE.fuse : 0), done: false });
    this.emit({ k: 'throw', a: a.id, kind });
    return true;
  }

  private updateNades(): void {
    const t = this.t;
    for (const n of this.nades) {
      if (n.done || t < n.tBoom) continue;
      n.done = true;
      if (n.kind === 'smoke') {
        this.smokes.push({ x: n.x1, y: n.y1, t0: t, t1: t + NADE.smokeTime, r: NADE.smokeR });
        this.emit({ k: 'smoke', x: n.x1, y: n.y1 });
        continue;
      }
      // A frag hurts everyone close by that isn't behind a wall; the thrower gets the credit.
      const owner = this.agents[n.owner];
      this.emit({ k: 'boom', a: n.owner, x: n.x1, y: n.y1 });
      for (const a of this.agents) {
        if (!a.alive || a.stage !== 'ground') continue;
        const d = Math.hypot(a.x - n.x1, a.y - n.y1);
        if (d > NADE.blast || !this.clearLine(n.x1, n.y1, a.x, a.y)) continue;
        this.damage(a, NADE.dmg * Math.pow(1 - d / NADE.blast, 1.2), owner, 'blast', null);
        if (this.over && !this.runToEnd) return;
      }
    }
    if (this.nades.length > 40) this.nades = this.nades.filter((n) => !n.done || t - n.tBoom < 2);
    if (this.smokes.length && this.tick % 30 === 0) this.smokes = this.smokes.filter((sm) => sm.t1 > t);
  }

  private storm(): void {
    const z = zoneAt(this.cfg, this.t);
    const dmg = stormDps(this.cfg, this.t) * DT;
    // You first: if you and the last bot fall in the same moment, the bot wins.
    for (const a of this.agents) {
      if (!a.alive || a.stage !== 'ground') continue;
      const out = Math.hypot(a.x - z.x, a.y - z.y) > z.r;
      a.inStorm = out;
      if (out && dmg > 0) this.damage(a, dmg, null, 'storm', null);
      if (this.over && !this.runToEnd) return;
    }
  }

  private lightning(): void {
    const t = this.t;
    const R = this.R;
    // Ambient strikes anywhere in the circle.
    if (t >= this.nextAmbient && t > this.cfg.plane.dur) {
      this.nextAmbient = t + 0.9 + R() * 1.4;
      const z = this.zone();
      for (let i = 0; i < 8; i++) {
        const an = R() * Math.PI * 2;
        const d = Math.sqrt(R()) * z.r;
        const x = z.x + Math.cos(an) * d;
        const y = z.y + Math.sin(an) * d;
        if (!onLand(this.w, x, y, 0.98)) continue;
        const p = this.player;
        if (p.alive && Math.hypot(p.x - x, p.y - y) < 25) continue;
        this.strikes.push({ x, y, t0: t, t1: t + STRIKE_WARN, r: STRIKE_R, done: false, aimed: false });
        break;
      }
    }
    for (const s of this.strikes) {
      if (s.done || t < s.t1) continue;
      s.done = true;
      this.emit({ k: 'strike', x: s.x, y: s.y, aimed: s.aimed });
      // Player first, for the same reason as the storm.
      for (const a of this.agents) {
        if (!a.alive || a.stage !== 'ground') continue;
        const d = Math.hypot(a.x - s.x, a.y - s.y);
        if (d <= s.r) this.damage(a, STRIKE_DMG * (1 - (0.5 * d) / s.r), null, 'lightning', null);
        if (this.over && !this.runToEnd) return;
      }
    }
    if (this.strikes.length > 30 || (this.tick % 60 === 0 && this.strikes.length)) this.strikes = this.strikes.filter((s) => !s.done || t - s.t1 < 1.2);
  }

  private supplyDrops(): void {
    const drops = this.cfg.drops;
    while (this.dropsDone < drops.length && this.t >= drops[this.dropsDone].t - 10) {
      const d = drops[this.dropsDone++];
      this.addLoot(d.x, d.y, 'drop', 0, d.t);
      this.emit({ k: 'drop', x: d.x, y: d.y, t: d.t });
    }
  }

  /** Keeps the pressure on you: bots get sent your way, lightning follows you, and standing still is fatal. */
  private director(): void {
    const p = this.player;
    const t = this.t;
    if (!p.alive || p.stage !== 'ground' || this.opts.bootcamp) return;
    const idle = t - Math.max(this.lastActive, p.landT);
    // Hiding crouched in a bush is a plan, not going AFK: you get longer before they come.
    const limit = p.crouch && p.bush >= 0 ? HIDE_LIMIT : IDLE_LIMIT;
    const level = idle > limit ? 2 : idle > limit - (IDLE_LIMIT - IDLE_WARN) ? 1 : 0;
    if (level !== this.idleLevel) {
      this.idleLevel = level;
      this.emit({ k: 'idle', level });
    }
    if (t >= this.nextHuntInfo || level === 2) {
      this.nextHuntInfo = t + 3;
      const n = level === 2 ? 0 : 18;
      this.huntX = p.x + (this.R() - 0.5) * 2 * n;
      this.huntY = p.y + (this.R() - 0.5) * 2 * n;
    }
    const onGround = t - p.landT;
    const want = level === 2 ? 4 : onGround < 40 ? 0 : HUNTERS[Math.min(this.stage, HUNTERS.length - 1)];
    if (t >= this.nextHuntT && !this.opts.noHunters && !this.opts.easy) {
      this.nextHuntT = t + (level === 2 ? 1 : 12);
      let hunters = 0;
      for (const a of this.agents) if (a.alive && a.brain?.hunt) hunters++;
      if (hunters < want) {
        let best: Agent | null = null;
        let bd = level === 2 ? 600 : 320;
        for (const a of this.agents) {
          if (!a.alive || a === p || !a.brain || a.brain.hunt || a.stage !== 'ground' || !a.guns[0]) continue;
          const d = Math.hypot(a.x - p.x, a.y - p.y);
          if (d < bd) {
            bd = d;
            best = a;
          }
        }
        if (best) {
          best.brain!.hunt = true;
          this.emit({ k: 'hunted', n: hunters + 1 });
        }
      }
    }
    if (onGround > 15 && t >= this.nextAimed && !this.opts.noAimed) {
      const exact = level === 2;
      const lead = exact ? 0 : 0.55;
      const j = exact ? 0 : 3;
      const x = p.x + p.vx * lead + (this.R() - 0.5) * 2 * j;
      const y = p.y + p.vy * lead + (this.R() - 0.5) * 2 * j;
      if (onLand(this.w, x, y, 1)) this.strikes.push({ x, y, t0: t, t1: t + STRIKE_WARN, r: STRIKE_R, done: false, aimed: true });
      const every = AIMED_EVERY[Math.min(this.stage, AIMED_EVERY.length - 1)];
      this.nextAimed = t + (exact ? 2.4 : every * (0.8 + this.R() * 0.4));
    }
  }

  /** How many should be left at this point in a well-paced match. */
  targetAlive(): number {
    return paceAlive(this.cfg, this.t);
  }

  result(): MatchResult {
    const p = this.player;
    const killer = p.killer >= 0 ? this.agents[p.killer] : null;
    return {
      won: this.won,
      place: this.won ? 1 : p.alive ? this.alive : p.place,
      kills: p.kills,
      dmg: Math.round(p.dmg),
      survivedMs: Math.round((p.alive ? this.t : p.deathT) * 1000),
      cause: p.cause,
      killer: killer ? killer.name : null,
      killerTier: killer ? killer.tier : -1,
      weapon: p.killW,
      land: this.land,
      trap: this.trapPlaced,
      caughtBy: this.caughtBy,
      path: this.path,
    };
  }

  /** Where the next circle will be, for the HUD. */
  nextCircle() {
    const s = nextShrink(this.cfg, this.t);
    return s ? { zone: s.to, t0: s.t0, t1: s.t1, shrinking: this.t >= s.t0 } : null;
  }
}
