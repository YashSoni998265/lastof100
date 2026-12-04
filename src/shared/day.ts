// Everything about a given day's match: island, twist, plane route, storm schedule,
// supply drops and the island's own traps. Same for every player that day.
import { type Biome, type World, inRiver, makeWorld, onLand, resolveCollisions } from './world';
import { clamp, hashStr, mulberry32, r2 } from './rng';

export type { Biome } from './world';
export type Twist = 'calm' | 'fog' | 'gold' | 'rapid' | 'night' | 'big' | 'final';
export type Zone = { x: number; y: number; r: number };
/** The safe zone shrinks from `from` to `to` between t0 and t1 (seconds). */
export type Shrink = { t0: number; t1: number; from: Zone; to: Zone; stage: number };
export type DropPlan = { t: number; x: number; y: number };

export const PLANE_ALT = 520;
export const PLANE_SPEED = 64;

export type DayConfig = {
  day: number;
  seed: number;
  biome: Biome;
  twist: Twist;
  world: World;
  plane: { ax: number; ay: number; bx: number; by: number; dur: number };
  zones: Zone[];
  shrinks: Shrink[];
  /** Storm damage per second, by stage (number of shrinks started). */
  dps: number[];
  /** When the last circle has closed. */
  endT: number;
  /** How far anyone can see (fog and night cut it down). */
  sight: number;
  drops: DropPlan[];
  traps: { x: number; y: number }[];
};

export const BIOMES: Biome[] = ['pine', 'dune', 'frost', 'ember', 'marsh'];
export const BIOME_INFO: Record<Biome, { name: string; emoji: string; blurb: string }> = {
  pine: { name: 'Pine Isle', emoji: '🌲', blurb: 'Pine forests, farms and a winding river' },
  dune: { name: 'Dune Atoll', emoji: '🏜️', blurb: 'Open desert, little cover' },
  frost: { name: 'Frost Reach', emoji: '❄️', blurb: 'Snowfields and frozen pines' },
  ember: { name: 'Ember Peak', emoji: '🌋', blurb: 'Ash plains and a lava river' },
  marsh: { name: 'Tide Marsh', emoji: '🐸', blurb: 'Wetlands, reeds and slow water' },
};
/** Monday first. */
export const TWISTS: Twist[] = ['calm', 'fog', 'gold', 'rapid', 'night', 'big', 'final'];
export const TWIST_INFO: Record<Twist, { name: string; day: string; emoji: string; blurb: string }> = {
  calm: { name: 'Calm Seas', day: 'Monday', emoji: '🌊', blurb: 'The storm moves slower and hurts less.' },
  fog: { name: 'Fog', day: 'Tuesday', emoji: '🌫️', blurb: 'Nobody can see far. Listen for gunfire.' },
  gold: { name: 'Gold Rush', day: 'Wednesday', emoji: '💰', blurb: 'Almost twice the loot on the island.' },
  rapid: { name: 'Rapid Storm', day: 'Thursday', emoji: '⚡', blurb: 'The storm closes faster and hits harder.' },
  night: { name: 'Night Drop', day: 'Friday', emoji: '🌙', blurb: 'Lights out. Muzzle flashes give shooters away.' },
  big: { name: 'Big Island', day: 'Saturday', emoji: '🗺️', blurb: 'A bigger island with more ground to cover.' },
  final: { name: 'Final Circle', day: 'Sunday', emoji: '🎯', blurb: 'The storm starts small. Land inside or pay.' },
};

/** Day 0 is Monday 30 November 2026 (Island #1). Days roll over at 00:00 UTC. */
export const EPOCH_MS = Date.UTC(2026, 10, 30);
export const DAY_MS = 86_400_000;
export const dayAt = (ms: number): number => Math.floor((ms - EPOCH_MS) / DAY_MS);
export const dayStartMs = (day: number): number => EPOCH_MS + day * DAY_MS;
const mod = (a: number, n: number): number => ((a % n) + n) % n;
/** The biome changes weekly; Pine Isle is the week of 7 December. */
export const biomeFor = (day: number): Biome => BIOMES[mod(Math.floor(day / 7) + 4, BIOMES.length)];
export const twistFor = (day: number): Twist => TWISTS[mod(day, 7)];
export const islandNo = (day: number): number => day + 1;

/** A point within `maxDist` of (x, y) that is on dry land. */
const landPoint = (w: World, R: () => number, x: number, y: number, maxDist: number, m: number): [number, number] => {
  for (let i = 0; i < 600; i++) {
    const a = R() * Math.PI * 2;
    const d = Math.sqrt(R()) * maxDist;
    const px = x + Math.cos(a) * d;
    const py = y + Math.sin(a) * d;
    if (onLand(w, px, py, m) && !inRiver(w, px, py)) return [r2(px), r2(py)];
  }
  return [r2(x), r2(y)];
};

const SCHEDULE: [number, number][] = [
  [70, 100],
  [125, 150],
  [170, 190],
  [210, 226],
  [244, 258],
  [274, 292],
];
const RADII = [400, 220, 120, 58, 24, 0];
const DPS = [0, 1.5, 2.5, 4, 6, 9, 14];

const cache = new Map<number, DayConfig>();

export const makeDay = (day: number): DayConfig => {
  const hit = cache.get(day);
  if (hit) return hit;
  const seed = hashStr(`lastof100-v2-${day}`);
  const biome = biomeFor(day);
  const twist = twistFor(day);
  const scale = twist === 'big' ? 1.15 : 1;
  const world = makeWorld(seed, biome, scale, twist === 'gold' ? 1.7 : 1);
  const R = mulberry32(seed ^ 0x5eed);

  // Storm: six shrinks, about five minutes in all.
  const ts = twist === 'calm' ? 1.12 : twist === 'rapid' ? 0.86 : 1;
  const radii = [world.base * 1.2, ...RADII.map((r) => r * scale)];
  const centers: [number, number][] = [[world.cx, world.cy]];
  centers.push(landPoint(world, R, world.cx, world.cy, Math.min(world.base * 0.42, radii[0] - radii[1]), 0.72));
  for (let i = 1; i < RADII.length; i++) {
    const [px, py] = centers[i];
    centers.push(landPoint(world, R, px, py, Math.max(2, radii[i] - radii[i + 1] - 4), 0.85));
  }
  const zones: Zone[] = centers.map(([x, y], i) => ({ x, y, r: r2(radii[i]) }));
  if (twist === 'final') zones[0] = { ...zones[1] };
  const shrinks: Shrink[] = SCHEDULE.map(([a, b], i) => ({ t0: r2(a * ts), t1: r2(b * ts), from: zones[i], to: zones[i + 1], stage: i + 1 }));
  const dm = twist === 'calm' ? 0.75 : twist === 'rapid' ? 1.3 : twist === 'final' ? 1.15 : 1;
  const dps = DPS.map((v) => r2(v * dm));

  // Plane: a straight line over the island.
  const pa = R() * Math.PI * 2;
  const off = (R() - 0.5) * 240 * scale;
  const ox = world.cx + Math.cos(pa + Math.PI / 2) * off;
  const oy = world.cy + Math.sin(pa + Math.PI / 2) * off;
  const half = world.base * 1.1;
  const plane = {
    ax: r2(ox - Math.cos(pa) * half),
    ay: r2(oy - Math.sin(pa) * half),
    bx: r2(ox + Math.cos(pa) * half),
    by: r2(oy + Math.sin(pa) * half),
    dur: r2((half * 2) / PLANE_SPEED),
  };

  // Supply drops parachute into the circle that is about to form.
  const drops: DropPlan[] = [];
  for (const t0 of [100, 158, 205]) {
    const t = r2(t0 * ts);
    const next = shrinks.find((s) => s.t0 > t);
    const target = next ? next.to : zones[4];
    const [x, y] = landPoint(world, R, target.x, target.y, Math.max(8, target.r * 0.6), 0.9);
    drops.push({ t, x, y });
  }

  // The island's own bear traps, near houses and roads where people walk.
  const traps: { x: number; y: number }[] = [];
  const want = Math.round(34 * scale);
  for (let tries = 0; traps.length < want && tries < 4000; tries++) {
    let x: number;
    let y: number;
    if (R() < 0.6 && world.buildings.length) {
      const b = world.buildings[Math.floor(R() * world.buildings.length)];
      const side = Math.floor(R() * 4);
      const k = R();
      const gap = 2 + R() * 6;
      x = side === 0 ? b.x0 - gap : side === 1 ? b.x1 + gap : b.x0 + (b.x1 - b.x0) * k;
      y = side === 2 ? b.y0 - gap : side === 3 ? b.y1 + gap : b.y0 + (b.y1 - b.y0) * k;
    } else {
      const rd = world.roads[Math.floor(R() * world.roads.length)];
      if (!rd) continue;
      const i = Math.floor(R() * (rd.pts.length - 1));
      const k = R();
      const [ax, ay] = rd.pts[i];
      const [bx, by] = rd.pts[i + 1];
      x = ax + (bx - ax) * k + (R() - 0.5) * 6;
      y = ay + (by - ay) * k + (R() - 0.5) * 6;
    }
    if (!onLand(world, x, y, 0.95) || inRiver(world, x, y)) continue;
    const [cx, cy] = resolveCollisions(world, x, y, 1);
    if (Math.abs(cx - x) > 0.01 || Math.abs(cy - y) > 0.01) continue;
    if (traps.some((t) => Math.hypot(t.x - x, t.y - y) < 30)) continue;
    traps.push({ x: r2(x), y: r2(y) });
  }

  const sight = twist === 'fog' ? 42 : twist === 'night' ? 50 : 95;
  const cfg: DayConfig = { day, seed, biome, twist, world, plane, zones, shrinks, dps, endT: shrinks[shrinks.length - 1].t1, sight, drops, traps };
  if (cache.size > 6) cache.clear();
  cache.set(day, cfg);
  return cfg;
};

export const planeAt = (cfg: DayConfig, t: number): [number, number] => {
  const k = clamp(t / cfg.plane.dur, 0, 1);
  const p = cfg.plane;
  return [p.ax + (p.bx - p.ax) * k, p.ay + (p.by - p.ay) * k];
};

export const zoneAt = (cfg: DayConfig, t: number): Zone => {
  for (const s of cfg.shrinks) {
    if (t < s.t0) return s.from;
    if (t < s.t1) {
      const k = (t - s.t0) / (s.t1 - s.t0);
      return { x: s.from.x + (s.to.x - s.from.x) * k, y: s.from.y + (s.to.y - s.from.y) * k, r: s.from.r + (s.to.r - s.from.r) * k };
    }
  }
  return cfg.zones[cfg.zones.length - 1];
};

/** The shrink happening now, or the next one; null after the last. */
export const nextShrink = (cfg: DayConfig, t: number): Shrink | null => {
  for (const s of cfg.shrinks) if (t < s.t1) return s;
  return null;
};

/** Number of shrinks that have started by time t. */
export const stageAt = (cfg: DayConfig, t: number): number => {
  let n = 0;
  for (const s of cfg.shrinks) if (t >= s.t0) n = s.stage;
  return n;
};

export const stormDps = (cfg: DayConfig, t: number): number => {
  const base = cfg.dps[stageAt(cfg, t)] ?? cfg.dps[cfg.dps.length - 1];
  return t > cfg.endT ? base + (t - cfg.endT) * 3 : base;
};
