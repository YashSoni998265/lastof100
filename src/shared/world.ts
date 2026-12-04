// The island for a day, in metres: coastline, towns and buildings, roads, rivers, fields,
// forests, rocks and loot spots. Pure data, shared by the game and the server.
import { mulberry32, r2 } from './rng';
import type { ItemKind } from './weapons';

export type Biome = 'pine' | 'dune' | 'frost' | 'ember' | 'marsh';
export type Pt = [number, number];
export type Rect = { x0: number; y0: number; x1: number; y1: number };
export type BuildingKind = 'house' | 'shed' | 'warehouse' | 'barn' | 'tower';
export type Building = Rect & { kind: BuildingKind; roof: number; h: number; ridgeX: boolean };
export type Rock = { x: number; y: number; r: number };
export type Tree = { x: number; y: number; r: number; v: number };
/** A bush or clump of tall grass: you can walk into it and hide. */
export type Bush = { x: number; y: number; r: number; v: number };
export type Road = { pts: Pt[]; w: number; paved: boolean };
export type River = { pts: Pt[]; w: number };
export type Field = Rect & { rowsX: boolean; tone: number };
export type TownKind = 'town' | 'farm' | 'factory' | 'docks' | 'camp';
export type Town = { x: number; y: number; name: string; kind: TownKind };
export type LootSpot = { x: number; y: number; item: ItemKind };

export type World = {
  seed: number;
  biome: Biome;
  size: number;
  cx: number;
  cy: number;
  base: number;
  harm: { k: number; a: number; p: number }[];
  coast: Pt[];
  towns: Town[];
  buildings: Building[];
  rocks: Rock[];
  trees: Tree[];
  bushes: Bush[];
  roads: Road[];
  rivers: River[];
  fields: Field[];
  loot: LootSpot[];
  /** Spatial index of obstacles: cell → building and rock indices. */
  grid: { cell: number; cols: number; b: number[][]; r: number[][]; bush: number[][] };
};

export const WORLD_SIZE = 1700;

export const TOWN_NAMES: Record<Biome, string[]> = {
  pine: ['Pine Hollow', 'Old Mill', 'Crow Ridge', 'Lantern Camp', 'Driftwood Bay', 'Mossy Docks', 'Fernhill', 'Stonebridge'],
  dune: ['Sunbaked Ruins', 'Oasis Market', 'Glass Flats', 'Camel Rock', 'Mirage Pier', 'Dust Bowl', 'Salt Wells', 'Red Mesa'],
  frost: ['Icefall Lodge', 'Polar Station', 'Frostbite Pass', 'Snowdrift Docks', 'Aurora Camp', 'Glacier Gate', 'Whiteout', 'Pinecrest'],
  ember: ['Ash Hollow', 'Magma Works', 'Cinder Peak', 'Obsidian Pier', 'Smoke Camp', 'Ember Gate', 'Basalt Yard', 'Sulfur Springs'],
  marsh: ['Reedwater', 'Frog Hollow', 'Stilt Village', 'Mudflats', 'Heron Point', 'Bog Docks', 'Willow Bend', 'Cattail Farm'],
};

export const coastRadius = (w: Pick<World, 'base' | 'harm'>, th: number): number => {
  let s = 0;
  for (const h of w.harm) s += h.a * Math.sin(h.k * th + h.p);
  return w.base * (1 + s);
};

export const onLand = (w: World, x: number, y: number, m = 1): boolean => {
  const dx = x - w.cx;
  const dy = y - w.cy;
  return Math.sqrt(dx * dx + dy * dy) < coastRadius(w, Math.atan2(dy, dx)) * m;
};

export const clampToLand = (w: World, x: number, y: number, m = 0.985): Pt => {
  const dx = x - w.cx;
  const dy = y - w.cy;
  const d = Math.sqrt(dx * dx + dy * dy);
  const r = coastRadius(w, Math.atan2(dy, dx)) * m;
  if (d <= r || d === 0) return [x, y];
  return [w.cx + (dx / d) * r, w.cy + (dy / d) * r];
};

export const distToSeg = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const vx = bx - ax;
  const vy = by - ay;
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + vx * t - px;
  const qy = ay + vy * t - py;
  return Math.sqrt(qx * qx + qy * qy);
};

const nearPolyline = (pts: Pt[], x: number, y: number, d: number): boolean => {
  for (let i = 0; i < pts.length - 1; i++) if (distToSeg(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) < d) return true;
  return false;
};

export const inRiver = (w: World, x: number, y: number): boolean => {
  for (const r of w.rivers) if (nearPolyline(r.pts, x, y, r.w / 2)) return true;
  return false;
};

export const onRoad = (w: World, x: number, y: number): boolean => {
  for (const r of w.roads) if (nearPolyline(r.pts, x, y, r.w / 2)) return true;
  return false;
};

const rectsOverlap = (a: Rect, b: Rect, gap: number): boolean => a.x0 - gap < b.x1 && a.x1 + gap > b.x0 && a.y0 - gap < b.y1 && a.y1 + gap > b.y0;

const ITEM_TABLE: [ItemKind, number][] = [
  ['pistol', 15],
  ['smg', 12],
  ['shotgun', 9],
  ['rifle', 10],
  ['sniper', 1.6],
  ['vest1', 8],
  ['vest2', 3],
  ['bandage', 19],
  ['medkit', 11],
  ['energy', 5],
  ['radar', 4],
  ['frag', 6],
  ['smoke', 3],
];
const ITEM_TOTAL = ITEM_TABLE.reduce((s, [, w]) => s + w, 0);
const pickItem = (R: () => number): ItemKind => {
  let x = R() * ITEM_TOTAL;
  for (const [k, w] of ITEM_TABLE) {
    x -= w;
    if (x <= 0) return k;
  }
  return 'bandage';
};

export const makeWorld = (seed: number, biome: Biome, scale = 1, lootMult = 1): World => {
  const R = mulberry32(seed * 7919 + 101);
  const size = WORLD_SIZE * scale;
  const cx = size / 2;
  const cy = size / 2;
  const base = 640 * scale;
  const harm: World['harm'] = [];
  for (let k = 2; k <= 8; k++) harm.push({ k, a: (0.025 + R() * 0.055) / (k * 0.42), p: R() * Math.PI * 2 });
  const w: World = { seed, biome, size, cx, cy, base, harm, coast: [], towns: [], buildings: [], rocks: [], trees: [], bushes: [], roads: [], rivers: [], fields: [], loot: [], grid: { cell: 50, cols: Math.ceil(size / 50), b: [], r: [], bush: [] } };
  for (let i = 0; i < 160; i++) {
    const th = (i / 160) * Math.PI * 2;
    const r = coastRadius(w, th);
    w.coast.push([r2(cx + Math.cos(th) * r), r2(cy + Math.sin(th) * r)]);
  }
  const landPt = (m: number, tries = 400): Pt | null => {
    for (let i = 0; i < tries; i++) {
      const a = R() * Math.PI * 2;
      const d = Math.sqrt(R()) * base * m;
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d;
      if (onLand(w, x, y, m)) return [x, y];
    }
    return null;
  };

  // River first, so towns avoid it.
  const ra = R() * Math.PI * 2;
  let rx = cx + Math.cos(ra) * 60;
  let ry = cy + Math.sin(ra) * 60;
  const river: Pt[] = [];
  for (let i = 0; i < 40; i++) {
    river.push([r2(rx), r2(ry)]);
    if (!onLand(w, rx, ry, 1.06)) break;
    const ang = ra + Math.sin(i * 0.7 + seed) * 0.5;
    rx += Math.cos(ang) * 45;
    ry += Math.sin(ang) * 45;
  }
  w.rivers.push({ pts: river, w: biome === 'marsh' ? 22 : 16 });

  // Towns.
  const names = TOWN_NAMES[biome];
  const kinds: TownKind[] = ['town', 'farm', 'factory', 'town', 'docks', 'camp', 'farm', 'town'];
  for (let tries = 0; w.towns.length < 8 && tries < 3000; tries++) {
    const p = landPt(0.8, 1);
    if (!p) continue;
    if (w.towns.some((t) => Math.hypot(t.x - p[0], t.y - p[1]) < 270 * scale)) continue;
    if (nearPolyline(river, p[0], p[1], 70)) continue;
    w.towns.push({ x: r2(p[0]), y: r2(p[1]), name: names[w.towns.length] ?? 'Outpost', kind: kinds[w.towns.length] ?? 'town' });
  }

  // Roads: connect towns as a spanning tree plus one loop.
  const linked = new Set<number>([0]);
  const edges: [number, number][] = [];
  while (linked.size < w.towns.length) {
    let best: [number, number] | null = null;
    let bd = Infinity;
    for (const a of linked)
      for (let b = 0; b < w.towns.length; b++) {
        if (linked.has(b)) continue;
        const d = Math.hypot(w.towns[a].x - w.towns[b].x, w.towns[a].y - w.towns[b].y);
        if (d < bd) {
          bd = d;
          best = [a, b];
        }
      }
    if (!best) break;
    edges.push(best);
    linked.add(best[1]);
  }
  if (w.towns.length > 3) edges.push([w.towns.length - 1, 1]);
  for (const [a, b] of edges) {
    const A = w.towns[a];
    const B = w.towns[b];
    const pts: Pt[] = [[A.x, A.y]];
    const steps = Math.max(2, Math.round(Math.hypot(B.x - A.x, B.y - A.y) / 90));
    const nx = -(B.y - A.y);
    const ny = B.x - A.x;
    const nl = Math.hypot(nx, ny) || 1;
    const bend = (R() - 0.5) * 120;
    for (let i = 1; i < steps; i++) {
      const k = i / steps;
      const s = Math.sin(k * Math.PI) * bend;
      const [x, y] = clampToLand(w, A.x + (B.x - A.x) * k + (nx / nl) * s, A.y + (B.y - A.y) * k + (ny / nl) * s, 0.92);
      pts.push([r2(x), r2(y)]);
    }
    pts.push([B.x, B.y]);
    w.roads.push({ pts, w: R() < 0.7 ? 8 : 5, paved: R() < 0.65 });
  }

  // Buildings: each town has a main street with houses on both sides.
  const addBuilding = (b: Building): boolean => {
    if (!onLand(w, b.x0, b.y0, 0.93) || !onLand(w, b.x1, b.y1, 0.93) || !onLand(w, b.x0, b.y1, 0.93) || !onLand(w, b.x1, b.y0, 0.93)) return false;
    if (w.buildings.some((o) => rectsOverlap(o, b, 5))) return false;
    const mx = (b.x0 + b.x1) / 2;
    const my = (b.y0 + b.y1) / 2;
    const half = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2;
    if (nearPolyline(river, mx, my, half + 14)) return false;
    for (const rd of w.roads) if (nearPolyline(rd.pts, mx, my, half + rd.w / 2 + 3)) return false;
    w.buildings.push({ ...b, x0: r2(b.x0), y0: r2(b.y0), x1: r2(b.x1), y1: r2(b.y1) });
    return true;
  };
  for (const t of w.towns) {
    const horiz = R() < 0.5;
    const big = t.kind === 'factory' || t.kind === 'docks';
    const n = big ? 7 : t.kind === 'farm' ? 6 : 12;
    let placed = 0;
    for (let tries = 0; placed < n && tries < 200; tries++) {
      const along = (R() - 0.5) * (big ? 150 : 170);
      const side = R() < 0.5 ? -1 : 1;
      let bw: number;
      let bh: number;
      let kind: BuildingKind;
      const roll = R();
      if (big && roll < 0.55) {
        kind = 'warehouse';
        bw = 22 + R() * 16;
        bh = 16 + R() * 10;
      } else if (t.kind === 'farm' && roll < 0.4) {
        kind = 'barn';
        bw = 14 + R() * 8;
        bh = 10 + R() * 6;
      } else if (roll > 0.93) {
        kind = 'tower';
        bw = 7;
        bh = 7;
      } else if (roll > 0.8) {
        kind = 'shed';
        bw = 5 + R() * 3;
        bh = 5 + R() * 3;
      } else {
        kind = 'house';
        bw = 9 + R() * 6;
        bh = 8 + R() * 5;
      }
      const off = side * (12 + (horiz ? bh : bw) / 2 + R() * 18);
      const x = t.x + (horiz ? along : off);
      const y = t.y + (horiz ? off : along);
      const b: Building = { x0: x - bw / 2, y0: y - bh / 2, x1: x + bw / 2, y1: y + bh / 2, kind, roof: Math.floor(R() * 4), h: kind === 'warehouse' ? 9 : kind === 'tower' ? 16 : kind === 'shed' ? 3 : 6, ridgeX: bw >= bh };
      if (addBuilding(b)) placed++;
    }
    // Main street through the town.
    const L = big ? 85 : 95;
    const s0: Pt = horiz ? [t.x - L, t.y] : [t.x, t.y - L];
    const s1: Pt = horiz ? [t.x + L, t.y] : [t.x, t.y + L];
    w.roads.push({ pts: [clampToLand(w, s0[0], s0[1], 0.92), clampToLand(w, s1[0], s1[1], 0.92)], w: 7, paved: t.kind !== 'farm' && t.kind !== 'camp' });
  }
  // Lonely farmhouses and huts.
  for (let i = 0; i < 26; i++) {
    const p = landPt(0.88);
    if (!p) continue;
    const bw = 8 + R() * 6;
    const bh = 7 + R() * 5;
    addBuilding({ x0: p[0] - bw / 2, y0: p[1] - bh / 2, x1: p[0] + bw / 2, y1: p[1] + bh / 2, kind: R() < 0.3 ? 'shed' : 'house', roof: Math.floor(R() * 4), h: 5, ridgeX: bw >= bh });
  }

  // Fields near farms.
  if (biome !== 'frost' && biome !== 'ember') {
    for (const t of w.towns.filter((x) => x.kind === 'farm' || x.kind === 'town')) {
      for (let i = 0; i < 4; i++) {
        const a = R() * Math.PI * 2;
        const d = 110 + R() * 90;
        const fx = t.x + Math.cos(a) * d;
        const fy = t.y + Math.sin(a) * d;
        const fw = 50 + R() * 50;
        const fh = 40 + R() * 45;
        const f: Field = { x0: r2(fx - fw / 2), y0: r2(fy - fh / 2), x1: r2(fx + fw / 2), y1: r2(fy + fh / 2), rowsX: R() < 0.5, tone: Math.floor(R() * 3) };
        if (!onLand(w, f.x0, f.y0, 0.9) || !onLand(w, f.x1, f.y1, 0.9) || !onLand(w, f.x0, f.y1, 0.9) || !onLand(w, f.x1, f.y0, 0.9)) continue;
        if (w.buildings.some((b) => rectsOverlap(b, f, 6)) || w.fields.some((o) => rectsOverlap(o, f, 8))) continue;
        if (nearPolyline(river, (f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2, Math.max(fw, fh) / 2 + 12)) continue;
        if (w.roads.some((rd) => nearPolyline(rd.pts, (f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2, Math.max(fw, fh) / 2 + 6))) continue;
        w.fields.push(f);
      }
    }
  }

  const blockedForNature = (x: number, y: number, pad: number): boolean => {
    if (!onLand(w, x, y, 0.95)) return true;
    if (w.buildings.some((b) => x > b.x0 - pad && x < b.x1 + pad && y > b.y0 - pad && y < b.y1 + pad)) return true;
    if (w.fields.some((f) => x > f.x0 - 2 && x < f.x1 + 2 && y > f.y0 - 2 && y < f.y1 + 2)) return true;
    if (inRiver(w, x, y) || nearPolyline(river, x, y, w.rivers[0].w / 2 + 3)) return true;
    for (const rd of w.roads) if (nearPolyline(rd.pts, x, y, rd.w / 2 + pad * 0.5)) return true;
    return false;
  };

  // Forests.
  const treeDensity = biome === 'dune' ? 0.35 : biome === 'ember' ? 0.55 : biome === 'frost' ? 0.9 : 1;
  const clusters = Math.round(30 * treeDensity * scale);
  for (let c = 0; c < clusters; c++) {
    const p = landPt(0.9);
    if (!p) continue;
    const n = 14 + Math.floor(R() * 26);
    const spread = 40 + R() * 50;
    for (let i = 0; i < n; i++) {
      const x = p[0] + (R() - 0.5) * spread * 2;
      const y = p[1] + (R() - 0.5) * spread * 2;
      const r = 2.6 + R() * 2.4;
      if (blockedForNature(x, y, r + 2)) continue;
      if (w.trees.some((t) => Math.abs(t.x - x) < 3 && Math.abs(t.y - y) < 3)) continue;
      w.trees.push({ x: r2(x), y: r2(y), r: r2(r), v: Math.floor(R() * 3) });
    }
  }
  for (let i = 0; i < 160 * treeDensity; i++) {
    const p = landPt(0.92);
    if (!p || blockedForNature(p[0], p[1], 5)) continue;
    w.trees.push({ x: r2(p[0]), y: r2(p[1]), r: r2(2.4 + R() * 2), v: Math.floor(R() * 3) });
  }

  // Rocks: cover in open ground.
  for (let i = 0; i < 150 * scale; i++) {
    const p = landPt(0.93);
    if (!p || blockedForNature(p[0], p[1], 4)) continue;
    w.rocks.push({ x: r2(p[0]), y: r2(p[1]), r: r2(1.2 + R() * 2.2) });
  }

  // Loot: around buildings, along roads and scattered.
  const lootAt = (x: number, y: number) => {
    if (!onLand(w, x, y, 0.95) || inRiver(w, x, y)) return;
    if (w.buildings.some((b) => x > b.x0 - 1.5 && x < b.x1 + 1.5 && y > b.y0 - 1.5 && y < b.y1 + 1.5)) return;
    if (w.rocks.some((r) => Math.hypot(r.x - x, r.y - y) < r.r + 1.5)) return;
    w.loot.push({ x: r2(x), y: r2(y), item: pickItem(R) });
  };
  for (const b of w.buildings) {
    const k = Math.round((b.kind === 'warehouse' ? 4 : b.kind === 'shed' ? 1 : 3) * lootMult);
    for (let i = 0; i < k; i++) {
      const side = Math.floor(R() * 4);
      const along = R();
      const x = side === 0 ? b.x0 - 3 : side === 1 ? b.x1 + 3 : b.x0 + (b.x1 - b.x0) * along;
      const y = side === 2 ? b.y0 - 3 : side === 3 ? b.y1 + 3 : b.y0 + (b.y1 - b.y0) * along;
      lootAt(x, y);
    }
  }
  for (let i = 0; i < 120 * lootMult * scale; i++) {
    const p = landPt(0.92);
    if (p) lootAt(p[0], p[1]);
  }

  // Obstacle grid.
  const cols = w.grid.cols;
  w.grid.b = Array.from({ length: cols * cols }, () => []);
  w.grid.r = Array.from({ length: cols * cols }, () => []);
  const cell = w.grid.cell;
  w.buildings.forEach((b, i) => {
    for (let gx = Math.floor(b.x0 / cell); gx <= Math.floor(b.x1 / cell); gx++)
      for (let gy = Math.floor(b.y0 / cell); gy <= Math.floor(b.y1 / cell); gy++) if (gx >= 0 && gy >= 0 && gx < cols && gy < cols) w.grid.b[gy * cols + gx].push(i);
  });
  w.rocks.forEach((r, i) => {
    for (let gx = Math.floor((r.x - r.r) / cell); gx <= Math.floor((r.x + r.r) / cell); gx++)
      for (let gy = Math.floor((r.y - r.r) / cell); gy <= Math.floor((r.y + r.r) / cell); gy++) if (gx >= 0 && gy >= 0 && gx < cols && gy < cols) w.grid.r[gy * cols + gx].push(i);
  });

  // Bushes and tall grass to hide in: along woods, around houses and fields, and in the open.
  // Their own random stream, so nothing above changes.
  const RB = mulberry32(seed * 31337 + 7);
  const many = biome === 'dune' ? 0.5 : biome === 'marsh' ? 1.3 : biome === 'ember' ? 0.7 : 1;
  const want = Math.round(330 * many * scale);
  const okBush = (x: number, y: number, r: number): boolean => {
    if (!onLand(w, x, y, 0.94) || inRiver(w, x, y)) return false;
    if (w.buildings.some((b) => x > b.x0 - r - 0.5 && x < b.x1 + r + 0.5 && y > b.y0 - r - 0.5 && y < b.y1 + r + 0.5)) return false;
    if (w.rocks.some((k) => Math.hypot(k.x - x, k.y - y) < k.r + r)) return false;
    for (const rd of w.roads) if (nearPolyline(rd.pts, x, y, rd.w / 2 + r * 0.4)) return false;
    if (w.bushes.some((o) => Math.hypot(o.x - x, o.y - y) < (o.r + r) * 0.8)) return false;
    return true;
  };
  for (let tries = 0; w.bushes.length < want && tries < want * 12; tries++) {
    const roll = RB();
    let x: number;
    let y: number;
    if (roll < 0.4 && w.trees.length) {
      const t = w.trees[Math.floor(RB() * w.trees.length)];
      const a = RB() * Math.PI * 2;
      const d = t.r + 2 + RB() * 6;
      x = t.x + Math.cos(a) * d;
      y = t.y + Math.sin(a) * d;
    } else if (roll < 0.62 && w.buildings.length) {
      const b = w.buildings[Math.floor(RB() * w.buildings.length)];
      const side = Math.floor(RB() * 4);
      const k = RB();
      const gap = 3.5 + RB() * 4;
      x = side === 0 ? b.x0 - gap : side === 1 ? b.x1 + gap : b.x0 + (b.x1 - b.x0) * k;
      y = side === 2 ? b.y0 - gap : side === 3 ? b.y1 + gap : b.y0 + (b.y1 - b.y0) * k;
    } else if (roll < 0.75 && w.fields.length) {
      const f = w.fields[Math.floor(RB() * w.fields.length)];
      const side = Math.floor(RB() * 4);
      const k = RB();
      x = side === 0 ? f.x0 - 3 : side === 1 ? f.x1 + 3 : f.x0 + (f.x1 - f.x0) * k;
      y = side === 2 ? f.y0 - 3 : side === 3 ? f.y1 + 3 : f.y0 + (f.y1 - f.y0) * k;
    } else {
      const a = RB() * Math.PI * 2;
      const d = Math.sqrt(RB()) * base * 0.92;
      x = cx + Math.cos(a) * d;
      y = cy + Math.sin(a) * d;
    }
    const r = 1.8 + RB() * 1.4;
    if (!okBush(x, y, r)) continue;
    w.bushes.push({ x: r2(x), y: r2(y), r: r2(r), v: Math.floor(RB() * 3) });
  }
  w.grid.bush = Array.from({ length: cols * cols }, () => []);
  w.bushes.forEach((b, i) => {
    for (let gx = Math.floor((b.x - b.r) / cell); gx <= Math.floor((b.x + b.r) / cell); gx++)
      for (let gy = Math.floor((b.y - b.r) / cell); gy <= Math.floor((b.y + b.r) / cell); gy++) if (gx >= 0 && gy >= 0 && gx < cols && gy < cols) w.grid.bush[gy * cols + gx].push(i);
  });
  return w;
};

/** The bush at (x, y), or -1. You count as inside when you're well within it. */
export const bushAt = (w: World, x: number, y: number): number => {
  const cell = w.grid.cell;
  const cols = w.grid.cols;
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  if (gx < 0 || gy < 0 || gx >= cols || gy >= cols) return -1;
  for (const i of w.grid.bush[gy * cols + gx]) {
    const b = w.bushes[i];
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < b.r * b.r * 0.8) return i;
  }
  return -1;
};

/** The nearest bush within `maxD` of (x, y), or -1. */
export const nearestBush = (w: World, x: number, y: number, maxD: number): number => {
  let best = -1;
  let bd = maxD;
  const cell = w.grid.cell;
  const cols = w.grid.cols;
  const r = Math.ceil(maxD / cell);
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  for (let j = gy - r; j <= gy + r; j++)
    for (let i = gx - r; i <= gx + r; i++) {
      if (i < 0 || j < 0 || i >= cols || j >= cols) continue;
      for (const k of w.grid.bush[j * cols + i]) {
        const b = w.bushes[k];
        const d = Math.hypot(b.x - x, b.y - y);
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
    }
  return best;
};

/** Pushes a circle (x, y, radius) out of buildings and rocks. */
export const resolveCollisions = (w: World, x: number, y: number, rad: number): Pt => {
  const cell = w.grid.cell;
  const cols = w.grid.cols;
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  for (let i = 0; i < 2; i++) {
    for (let cy2 = gy - 1; cy2 <= gy + 1; cy2++)
      for (let cx2 = gx - 1; cx2 <= gx + 1; cx2++) {
        if (cx2 < 0 || cy2 < 0 || cx2 >= cols || cy2 >= cols) continue;
        const idx = cy2 * cols + cx2;
        for (const bi of w.grid.b[idx]) {
          const b = w.buildings[bi];
          const nx = Math.max(b.x0, Math.min(x, b.x1));
          const ny = Math.max(b.y0, Math.min(y, b.y1));
          const dx = x - nx;
          const dy = y - ny;
          const d2 = dx * dx + dy * dy;
          if (d2 < rad * rad) {
            if (d2 > 1e-9) {
              const d = Math.sqrt(d2);
              x = nx + (dx / d) * rad;
              y = ny + (dy / d) * rad;
            } else {
              // Inside the rectangle: push out through the nearest side.
              const l = x - b.x0;
              const r = b.x1 - x;
              const t = y - b.y0;
              const bt = b.y1 - y;
              const m = Math.min(l, r, t, bt);
              if (m === l) x = b.x0 - rad;
              else if (m === r) x = b.x1 + rad;
              else if (m === t) y = b.y0 - rad;
              else y = b.y1 + rad;
            }
          }
        }
        for (const ri of w.grid.r[idx]) {
          const rk = w.rocks[ri];
          const dx = x - rk.x;
          const dy = y - rk.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          const min = rk.r + rad;
          if (d < min && d > 1e-6) {
            x = rk.x + (dx / d) * min;
            y = rk.y + (dy / d) * min;
          }
        }
      }
  }
  return [x, y];
};

/** Distance along a ray to the first building or rock (or maxD if clear). */
export const raycast = (w: World, x: number, y: number, dx: number, dy: number, maxD: number): number => {
  let best = maxD;
  const cell = w.grid.cell;
  const cols = w.grid.cols;
  const seenB = new Set<number>();
  const seenR = new Set<number>();
  const steps = Math.ceil(maxD / (cell * 0.5)) + 1;
  for (let s = 0; s <= steps; s++) {
    const px = x + dx * Math.min(maxD, s * cell * 0.5);
    const py = y + dy * Math.min(maxD, s * cell * 0.5);
    const gx = Math.floor(px / cell);
    const gy = Math.floor(py / cell);
    for (let cy2 = gy - 1; cy2 <= gy + 1; cy2++)
      for (let cx2 = gx - 1; cx2 <= gx + 1; cx2++) {
        if (cx2 < 0 || cy2 < 0 || cx2 >= cols || cy2 >= cols) continue;
        const idx = cy2 * cols + cx2;
        for (const bi of w.grid.b[idx]) {
          if (seenB.has(bi)) continue;
          seenB.add(bi);
          const b = w.buildings[bi];
          // Slab method.
          let t0 = 0;
          let t1 = best;
          let ok = true;
          for (const [o, d, lo, hi] of [
            [x, dx, b.x0, b.x1],
            [y, dy, b.y0, b.y1],
          ] as const) {
            if (Math.abs(d) < 1e-9) {
              if (o < lo || o > hi) ok = false;
            } else {
              let a = (lo - o) / d;
              let c = (hi - o) / d;
              if (a > c) [a, c] = [c, a];
              t0 = Math.max(t0, a);
              t1 = Math.min(t1, c);
              if (t0 > t1) ok = false;
            }
          }
          if (ok && t0 < best) best = t0;
        }
        for (const ri of w.grid.r[idx]) {
          if (seenR.has(ri)) continue;
          seenR.add(ri);
          const rk = w.rocks[ri];
          const ox = x - rk.x;
          const oy = y - rk.y;
          const bq = ox * dx + oy * dy;
          const c = ox * ox + oy * oy - rk.r * rk.r;
          const disc = bq * bq - c;
          if (disc >= 0) {
            const t = -bq - Math.sqrt(disc);
            if (t >= 0 && t < best) best = t;
          }
        }
      }
    if (s * cell * 0.5 > best) break;
  }
  return best;
};

/** True if (x, y) is under a tree canopy (gives cover from far-away eyes). */
export const underTree = (w: World, x: number, y: number): boolean => {
  for (const t of w.trees) {
    const dx = t.x - x;
    if (dx > 6 || dx < -6) continue;
    const dy = t.y - y;
    if (dy > 6 || dy < -6) continue;
    if (dx * dx + dy * dy < t.r * t.r) return true;
  }
  return false;
};
