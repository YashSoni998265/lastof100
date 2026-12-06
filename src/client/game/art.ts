// Art for the island, drawn with canvas: realistic palettes, ground textures, trees, buildings,
// soldiers, the plane, parachutes and loot. Everything is generated in code (no image files).
import type { Biome } from '../../shared/day';
import { type ChuteId, type HatId, type Pattern, type Style, chuteDef, hatDef, suitDef } from '../../shared/progress';
import { hashStr, mulberry32 } from '../../shared/rng';
import type { LootKind, WeaponId } from '../../shared/weapons';
import { type Building, type World, coastRadius } from '../../shared/world';

export type Palette = {
  deep: string;
  shallow: string;
  wetSand: string;
  sand: string;
  ground: string;
  groundDark: string;
  groundLight: string;
  dirt: string;
  fields: [string, string][];
  road: string;
  roadLine: string;
  track: string;
  water: string;
  waterLight: string;
  bank: string;
  lava: boolean;
  trees: string[];
  treeKind: 'broad' | 'pine' | 'palm' | 'dead' | 'snow' | 'willow';
  rock: string;
  rockLight: string;
  roofs: string[];
  flatRoofs: boolean;
  snowRoofs: boolean;
};

export const PAL: Record<Biome, Palette> = {
  pine: {
    deep: '#1b4a63', shallow: '#3f8e9b', wetSand: '#b3a27a', sand: '#d6c497', ground: '#5d7c3c', groundDark: '#4a672f', groundLight: '#7b9550', dirt: '#86704d',
    fields: [['#a8994a', '#94863e'], ['#6f913b', '#5f7e32'], ['#b38a4c', '#9c763f']], road: '#4b4b49', roadLine: '#dcd29c', track: '#8a7452', water: '#3d7f8c', waterLight: '#5a9fab', bank: '#6c5f45', lava: false,
    trees: ['#2c5a2a', '#36662f', '#284f26', '#3d6d34'], treeKind: 'pine', rock: '#7b7972', rockLight: '#a7a49b', roofs: ['#9b4f36', '#5b5f66', '#6d4c3d', '#4f6b57', '#8a5a3c'], flatRoofs: false, snowRoofs: false,
  },
  dune: {
    deep: '#1e5876', shallow: '#4fb3b6', wetSand: '#c8a76d', sand: '#e6cd94', ground: '#d9bb80', groundDark: '#c6a468', groundLight: '#ead39f', dirt: '#b58f5b',
    fields: [['#c2a15e', '#ae8e51']], road: '#776c5d', roadLine: '#e9dfc0', track: '#b49565', water: '#3f939b', waterLight: '#63b3b8', bank: '#a8895a', lava: false,
    trees: ['#4c6b2d', '#5a7a35', '#466328'], treeKind: 'palm', rock: '#a77a58', rockLight: '#c99b76', roofs: ['#c9b48f', '#b77d52', '#d8cbb0', '#9c7752', '#cfa979'], flatRoofs: true, snowRoofs: false,
  },
  frost: {
    deep: '#1d4259', shallow: '#5e93a6', wetSand: '#9da6aa', sand: '#d1d8db', ground: '#e8edf1', groundDark: '#cdd8e1', groundLight: '#f8fafc', dirt: '#a9b3bc',
    fields: [], road: '#5b6065', roadLine: '#e7e2c8', track: '#b8c3cc', water: '#a8d2e2', waterLight: '#cfe8f1', bank: '#c2ced6', lava: false,
    trees: ['#2d4c3b', '#36573f', '#28463a'], treeKind: 'snow', rock: '#6d747b', rockLight: '#9aa2a9', roofs: ['#7a3e36', '#4f5963', '#6a5a4e', '#3f4d5c'], flatRoofs: false, snowRoofs: true,
  },
  ember: {
    deep: '#212d36', shallow: '#40565f', wetSand: '#3c3936', sand: '#56504a', ground: '#4b4540', groundDark: '#3a3531', groundLight: '#625a51', dirt: '#6c5947',
    fields: [], road: '#2e2d2c', roadLine: '#9c8f73', track: '#6a5a4a', water: '#ff7a1a', waterLight: '#ffc04d', bank: '#2a2420', lava: true,
    trees: ['#3b332c', '#463c33'], treeKind: 'dead', rock: '#2d2b2a', rockLight: '#5a5550', roofs: ['#4a3f3a', '#5d3a2e', '#3c4247', '#54493f'], flatRoofs: false, snowRoofs: false,
  },
  marsh: {
    deep: '#1c4850', shallow: '#3c7d71', wetSand: '#6a6949', sand: '#898557', ground: '#55703b', groundDark: '#455f30', groundLight: '#6c854a', dirt: '#685a3e',
    fields: [['#7b8b3f', '#69793a'], ['#8f8a45', '#7b7639']], road: '#4a4943', roadLine: '#cfc79a', track: '#6e5f43', water: '#4c6c5a', waterLight: '#6a8b77', bank: '#4b4834', lava: false,
    trees: ['#3e5e2b', '#4a6b33', '#35532a', '#567a3a'], treeKind: 'willow', rock: '#696a60', rockLight: '#919287', roofs: ['#5d4b3a', '#6b6f5a', '#7a5640', '#4f5b4b'], flatRoofs: false, snowRoofs: false,
  },
};

/** Lightens (amt > 0) or darkens (amt < 0) a #rrggbb colour by a fraction of full brightness. */
export const shade = (hex: string, amt: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c + amt * 255)));
  const r = f((n >> 16) & 255);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
};

export const rgba = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

export const makeCanvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d canvas unavailable');
  return [c, ctx];
};

// ---------------------------------------------------------------- noise textures

let noiseTile: HTMLCanvasElement | null = null;
/** A seamless 256×256 grey noise tile (several octaves), used to texture the ground. */
export const getNoiseTile = (): HTMLCanvasElement => {
  if (noiseTile) return noiseTile;
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const R = mulberry32(12345);
  const grid = (n: number) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = R();
    return g;
  };
  const octaves = [
    { n: 8, w: 0.45, g: grid(8) },
    { n: 16, w: 0.25, g: grid(16) },
    { n: 32, w: 0.15, g: grid(32) },
    { n: 64, w: 0.1, g: grid(64) },
    { n: 128, w: 0.05, g: grid(128) },
  ];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (const o of octaves) {
        const fx = (x / S) * o.n;
        const fy = (y / S) * o.n;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = smooth(fx - x0);
        const ty = smooth(fy - y0);
        const at = (i: number, j: number) => o.g[(j % o.n) * o.n + (i % o.n)];
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
        v += (a + (b - a) * ty) * o.w;
      }
      v = v * 0.9 + R() * 0.1;
      const k = (y * S + x) * 4;
      const g = Math.round(v * 255);
      img.data[k] = g;
      img.data[k + 1] = g;
      img.data[k + 2] = g;
      img.data[k + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  noiseTile = c;
  return c;
};

let grainTile: HTMLCanvasElement | null = null;
/** Fine speckles (grass blades, pebbles): dark and light dots on transparent. */
export const getGrainTile = (): HTMLCanvasElement => {
  if (grainTile) return grainTile;
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  const R = mulberry32(777);
  for (let i = 0; i < 1100; i++) {
    const x = R() * S;
    const y = R() * S;
    const dark = R() < 0.6;
    ctx.fillStyle = dark ? `rgba(0,0,0,${0.08 + R() * 0.14})` : `rgba(255,255,255,${0.05 + R() * 0.1})`;
    const w = 0.6 + R() * 1.4;
    ctx.fillRect(x, y, w, w * (0.6 + R()));
  }
  grainTile = c;
  return c;
};

// ---------------------------------------------------------------- island ground

/** Path of the coast pushed out (+) or in (−) by `off` metres. */
export const coastPath = (w: World, off: number): Path2D => {
  const p = new Path2D();
  const N = 200;
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * Math.PI * 2;
    const r = Math.max(5, coastRadius(w, th) + off);
    const x = w.cx + Math.cos(th) * r;
    const y = w.cy + Math.sin(th) * r;
    if (i === 0) p.moveTo(x, y);
    else p.lineTo(x, y);
  }
  p.closePath();
  return p;
};

const polyPath = (pts: [number, number][]): Path2D => {
  const p = new Path2D();
  pts.forEach(([x, y], i) => (i === 0 ? p.moveTo(x, y) : p.lineTo(x, y)));
  return p;
};

const worldPattern = (ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, scale: number, dx: number, dy: number): CanvasPattern | null => {
  const p = ctx.createPattern(img, 'repeat');
  if (!p) return null;
  p.setTransform(new DOMMatrix([scale, 0, 0, scale, dx, dy]));
  return p;
};

/**
 * Paints the ground (sea, beach, grass, fields, river, roads) for the rectangle
 * (x0, y0)–(x1, y1) of the world. ctx must be transformed so 1 unit = 1 metre.
 */
export const paintGround = (ctx: CanvasRenderingContext2D, w: World, pal: Palette, x0: number, y0: number, x1: number, y1: number, detail: boolean): void => {
  const W = x1 - x0;
  const H = y1 - y0;
  const noise = getNoiseTile();
  ctx.fillStyle = pal.deep;
  ctx.fillRect(x0, y0, W, H);
  // Waves far out.
  const waves = worldPattern(ctx, noise, 2.2, 13, 57);
  if (waves) {
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = waves;
    ctx.fillRect(x0, y0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  // Shallows, foam and beach.
  ctx.fillStyle = pal.shallow;
  for (const [off, a] of [
    [70, 0.3],
    [40, 0.45],
    [20, 0.6],
    [8, 0.85],
  ]) {
    ctx.globalAlpha = a;
    ctx.fill(coastPath(w, off));
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.6;
  ctx.stroke(coastPath(w, 3));
  ctx.fillStyle = pal.wetSand;
  ctx.fill(coastPath(w, 1.5));
  ctx.fillStyle = pal.sand;
  ctx.fill(coastPath(w, -4));
  ctx.fillStyle = rgba(pal.ground, 0.5);
  ctx.fill(coastPath(w, -11));
  ctx.fillStyle = pal.ground;
  ctx.fill(coastPath(w, -15));

  ctx.save();
  ctx.clip(coastPath(w, -6));
  // Large blotches of darker and lighter ground.
  const big = worldPattern(ctx, noise, 1.7, 37, 91);
  if (big) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = big;
    ctx.fillRect(x0, y0, W, H);
  }
  const mid = worldPattern(ctx, noise, 0.45, 211, 13);
  if (mid) {
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = mid;
    ctx.fillRect(x0, y0, W, H);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  // Patches of bare earth.
  const R = mulberry32(w.seed ^ 0xd1);
  ctx.fillStyle = rgba(pal.dirt, 0.3);
  for (let i = 0; i < 70; i++) {
    const a = R() * Math.PI * 2;
    const d = Math.sqrt(R()) * w.base * 0.9;
    const x = w.cx + Math.cos(a) * d;
    const y = w.cy + Math.sin(a) * d;
    const rx = 8 + R() * 30;
    const ry = 6 + R() * 18;
    const rot = R() * Math.PI;
    if (x + rx < x0 || x - rx > x1 || y + rx < y0 || y - rx > y1) continue;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
  }
  if (detail) {
    const fine = worldPattern(ctx, noise, 0.06, 5, 3);
    if (fine) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = fine;
      ctx.fillRect(x0, y0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    const grain = worldPattern(ctx, getGrainTile(), 0.05, 0, 0);
    if (grain) {
      ctx.fillStyle = grain;
      ctx.fillRect(x0, y0, W, H);
    }
  }
  // Fields with crop rows.
  for (const f of w.fields) {
    if (f.x1 < x0 || f.x0 > x1 || f.y1 < y0 || f.y0 > y1) continue;
    const [c1, c2] = pal.fields[f.tone % Math.max(1, pal.fields.length)] ?? ['#8a8a5a', '#77774c'];
    ctx.fillStyle = c1;
    ctx.fillRect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0);
    ctx.fillStyle = c2;
    const step = 1.6;
    if (f.rowsX) for (let y = f.y0; y < f.y1; y += step) ctx.fillRect(f.x0, y, f.x1 - f.x0, step * 0.45);
    else for (let x = f.x0; x < f.x1; x += step) ctx.fillRect(x, f.y0, step * 0.45, f.y1 - f.y0);
    ctx.strokeStyle = 'rgba(60,45,20,0.35)';
    ctx.lineWidth = 0.6;
    ctx.strokeRect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0);
  }
  ctx.restore();

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const r of w.rivers) {
    const p = polyPath(r.pts);
    ctx.strokeStyle = pal.bank;
    ctx.lineWidth = r.w + 5;
    ctx.stroke(p);
    ctx.strokeStyle = pal.water;
    ctx.lineWidth = r.w;
    ctx.stroke(p);
    ctx.strokeStyle = rgba(pal.waterLight, pal.lava ? 0.9 : 0.4);
    ctx.lineWidth = r.w * 0.35;
    ctx.stroke(p);
  }
  for (const rd of w.roads) {
    const p = polyPath(rd.pts);
    if (rd.paved) {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = rd.w + 1.6;
      ctx.stroke(p);
      ctx.strokeStyle = pal.road;
      ctx.lineWidth = rd.w;
      ctx.stroke(p);
      if (detail && rd.w >= 6) {
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = rgba(pal.roadLine, 0.75);
        ctx.lineWidth = 0.3;
        ctx.stroke(p);
        ctx.setLineDash([]);
      }
    } else {
      ctx.strokeStyle = rgba(pal.track, 0.9);
      ctx.lineWidth = rd.w;
      ctx.stroke(p);
      if (detail) {
        ctx.strokeStyle = 'rgba(40,28,12,0.22)';
        ctx.lineWidth = 0.7;
        for (const s of [-1, 1]) {
          ctx.save();
          ctx.translate(s * 0.9, s * 0.9);
          ctx.stroke(p);
          ctx.restore();
        }
      }
    }
  }
};

const pictureCache = new Map<string, HTMLCanvasElement>();
/** Just the ground of the whole island (no trees or roofs), as a backdrop while close-up terrain loads. */
export const groundPicture = (w: World, biome: Biome, px: number): HTMLCanvasElement => {
  const key = `g|${w.seed}|${w.size}|${px}`;
  const hit = pictureCache.get(key);
  if (hit) return hit;
  const [c, ctx] = makeCanvas(px, px);
  const s = px / w.size;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  paintGround(ctx, w, PAL[biome], 0, 0, w.size, w.size, false);
  pictureCache.set(key, c);
  return c;
};

/** A whole-island picture, `px` pixels square (for the minimap, map and menus). */
export const islandPicture = (w: World, biome: Biome, px: number): HTMLCanvasElement => {
  const key = `${w.seed}|${w.size}|${px}`;
  const hit = pictureCache.get(key);
  if (hit) return hit;
  const [c, ctx] = makeCanvas(px, px);
  const s = px / w.size;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  const pal = PAL[biome];
  paintGround(ctx, w, pal, 0, 0, w.size, w.size, false);
  for (const t of w.trees) {
    ctx.fillStyle = rgba(pal.trees[t.v % pal.trees.length], pal.treeKind === 'dead' ? 0.55 : 0.9);
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r * 1.25, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const b of w.bushes) {
    ctx.fillStyle = rgba(shade(pal.trees[b.v % pal.trees.length], 0.05), 0.75);
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const b of w.buildings) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(b.x0 + 1.5, b.y0 + 2, b.x1 - b.x0, b.y1 - b.y0);
    ctx.fillStyle = pal.snowRoofs ? '#eef2f5' : pal.roofs[b.roof % pal.roofs.length];
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  }
  for (const r of w.rocks) {
    ctx.fillStyle = pal.rock;
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (pictureCache.size > 8) pictureCache.clear();
  pictureCache.set(key, c);
  return c;
};

// ---------------------------------------------------------------- trees

const treeCache = new Map<string, HTMLCanvasElement>();
/** A top-down tree canopy, 128 px across (drawn at the tree's size). */
export const treeSprite = (pal: Palette, v: number): HTMLCanvasElement => {
  const key = `${pal.treeKind}|${pal.trees.join()}|${v}`;
  const hit = treeCache.get(key);
  if (hit) return hit;
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  const R = mulberry32(hashStr(key));
  const base = pal.trees[v % pal.trees.length];
  const cx = S / 2;
  const cy = S / 2;
  const kind = pal.treeKind;
  if (kind === 'pine' || kind === 'snow') {
    for (let L = 0; L < 4; L++) {
      const rr = (S / 2 - 4) * (1 - L * 0.22);
      const spikes = 11 + L * 2;
      const rot = R() * Math.PI;
      ctx.beginPath();
      for (let i = 0; i <= spikes * 2; i++) {
        const a = rot + (i / (spikes * 2)) * Math.PI * 2;
        const r = i % 2 === 0 ? rr : rr * (0.62 + R() * 0.08);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = shade(base, -0.08 + L * 0.06);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    if (kind === 'snow') {
      ctx.fillStyle = 'rgba(245,250,255,0.85)';
      for (let i = 0; i < 26; i++) {
        const a = R() * Math.PI * 2;
        const d = R() * (S / 2 - 14);
        ctx.beginPath();
        ctx.ellipse(cx + Math.cos(a) * d - 4, cy + Math.sin(a) * d - 4, 3 + R() * 6, 2 + R() * 4, a, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = shade(base, -0.15);
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'palm') {
    const fronds = 7 + Math.floor(R() * 3);
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * Math.PI * 2 + R() * 0.3;
      const len = S / 2 - 6 - R() * 10;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      const g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, shade(base, -0.08));
      g.addColorStop(1, shade(base, 0.08));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(len * 0.5, -len * 0.22, len, 0);
      ctx.quadraticCurveTo(len * 0.5, len * 0.22, 0, 0);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(len, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#6b4f2e';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'dead') {
    ctx.strokeStyle = base;
    ctx.lineCap = 'round';
    const branch = (x: number, y: number, a: number, len: number, wdt: number, depth: number) => {
      const x2 = x + Math.cos(a) * len;
      const y2 = y + Math.sin(a) * len;
      ctx.lineWidth = wdt;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (depth > 0) {
        branch(x2, y2, a - 0.5 + R() * 0.2, len * 0.65, wdt * 0.6, depth - 1);
        branch(x2, y2, a + 0.5 - R() * 0.2, len * 0.65, wdt * 0.6, depth - 1);
      }
    };
    const n = 5 + Math.floor(R() * 3);
    for (let i = 0; i < n; i++) branch(cx, cy, (i / n) * Math.PI * 2 + R(), S * 0.2, 5, 2);
    ctx.fillStyle = shade(base, -0.1);
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Broadleaf and willow: a shaded canopy made of many leaf clumps.
    const g = ctx.createRadialGradient(cx - 14, cy - 16, 8, cx, cy, S / 2);
    g.addColorStop(0, shade(base, 0.12));
    g.addColorStop(0.7, base);
    g.addColorStop(1, shade(base, -0.12));
    ctx.fillStyle = g;
    ctx.beginPath();
    for (let i = 0; i <= 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const r = (S / 2 - 6) * (0.86 + R() * 0.14);
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    for (let i = 0; i < 70; i++) {
      const a = R() * Math.PI * 2;
      const d = Math.sqrt(R()) * (S / 2 - 14);
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d;
      const lit = (cx - x + cy - y) / S;
      ctx.fillStyle = shade(base, lit * 0.25 + (R() - 0.5) * 0.08);
      ctx.beginPath();
      ctx.arc(x, y, 5 + R() * 9, 0, Math.PI * 2);
      ctx.fill();
    }
    if (kind === 'willow') {
      ctx.strokeStyle = rgba(shade(base, 0.15), 0.5);
      ctx.lineWidth = 1;
      for (let i = 0; i < 40; i++) {
        const a = R() * Math.PI * 2;
        const d = 10 + R() * (S / 2 - 14);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * d * 0.5, cy + Math.sin(a) * d * 0.5);
        ctx.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
        ctx.stroke();
      }
    }
  }
  treeCache.set(key, c);
  return c;
};

const bushCache = new Map<string, HTMLCanvasElement>();
/** A low bush or clump of tall grass from above, 96 px across. */
export const bushSprite = (pal: Palette, v: number): HTMLCanvasElement => {
  const key = `${pal.treeKind}|${pal.trees.join()}|${v}`;
  const hit = bushCache.get(key);
  if (hit) return hit;
  const S = 96;
  const [c, ctx] = makeCanvas(S, S);
  const R = mulberry32(hashStr(`bush${key}`));
  const kind = pal.treeKind;
  const cx = S / 2;
  const cy = S / 2;
  const base = kind === 'dead' ? '#4a4a32' : kind === 'palm' ? '#7a7a3c' : kind === 'snow' ? '#3d5a45' : shade(pal.trees[v % pal.trees.length], 0.06);
  if (kind === 'willow') {
    // Reeds: a dense clump (thick enough to hide in) with blades fanning out.
    const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, S / 2 - 12);
    core.addColorStop(0, shade(base, -0.28));
    core.addColorStop(0.75, shade(base, -0.12));
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, S / 2 - 12, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 150; i++) {
      const a = R() * Math.PI * 2;
      const len = 14 + R() * (S / 2 - 16);
      ctx.strokeStyle = shade(base, (R() - 0.4) * 0.25);
      ctx.lineWidth = 2 + R() * 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4);
      ctx.quadraticCurveTo(cx + Math.cos(a + 0.2) * len * 0.6, cy + Math.sin(a + 0.2) * len * 0.6, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 26; i++) {
      const a = R() * Math.PI * 2;
      const d = Math.sqrt(R()) * (S / 2 - 18);
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d;
      const lit = (cx - x + cy - y) / S;
      ctx.fillStyle = shade(base, lit * 0.3 + (R() - 0.5) * 0.1);
      ctx.beginPath();
      ctx.arc(x, y, 8 + R() * 9, 0, Math.PI * 2);
      ctx.fill();
    }
    // Leafy edge.
    ctx.fillStyle = shade(base, 0.08);
    for (let i = 0; i < 40; i++) {
      const a = R() * Math.PI * 2;
      const d = S / 2 - 12 + R() * 6;
      ctx.beginPath();
      ctx.ellipse(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 4 + R() * 3, 2 + R() * 2, a, 0, Math.PI * 2);
      ctx.fill();
    }
    if (kind === 'snow') {
      ctx.fillStyle = 'rgba(245,250,255,0.8)';
      for (let i = 0; i < 12; i++) {
        const a = R() * Math.PI * 2;
        const d = R() * (S / 2 - 20);
        ctx.beginPath();
        ctx.ellipse(cx + Math.cos(a) * d - 3, cy + Math.sin(a) * d - 3, 4 + R() * 5, 3 + R() * 3, a, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (kind === 'dead' || kind === 'palm') {
      ctx.strokeStyle = 'rgba(40,30,20,0.5)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 14; i++) {
        const a = R() * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * (S / 2 - 10), cy + Math.sin(a) * (S / 2 - 10));
        ctx.stroke();
      }
    }
  }
  bushCache.set(key, c);
  return c;
};

/** A grenade: a frag (round, olive) or a smoke canister (grey). ctx in metres. */
export const drawGrenade = (ctx: CanvasRenderingContext2D, x: number, y: number, kind: 'frag' | 'smoke', size: number, blink: boolean): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = kind === 'frag' ? '#4f5a2e' : '#9aa3aa';
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = size * 0.12;
  ctx.beginPath();
  if (kind === 'frag') ctx.ellipse(0, 0, size * 0.5, size * 0.42, 0, 0, Math.PI * 2);
  else ctx.roundRect(-size * 0.32, -size * 0.5, size * 0.64, size, size * 0.12);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#c9c9b8';
  ctx.fillRect(-size * 0.12, -size * 0.62, size * 0.24, size * 0.2);
  if (blink) {
    ctx.fillStyle = 'rgba(255,60,40,0.95)';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.18, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
};

// ---------------------------------------------------------------- buildings and rocks

/** The sun is up and to the left, so shadows fall down and to the right. */
export const SUN = { x: 0.42, y: 0.55 };

export const drawBuildingShadow = (ctx: CanvasRenderingContext2D, b: Building): void => {
  const dx = b.h * SUN.x * 0.55;
  const dy = b.h * SUN.y * 0.55;
  ctx.beginPath();
  ctx.moveTo(b.x1, b.y0);
  ctx.lineTo(b.x1 + dx, b.y0 + dy);
  ctx.lineTo(b.x1 + dx, b.y1 + dy);
  ctx.lineTo(b.x0 + dx, b.y1 + dy);
  ctx.lineTo(b.x0, b.y1);
  ctx.lineTo(b.x1, b.y1);
  ctx.closePath();
  ctx.fill();
};

/** Draws a building's roof (ctx in metres). */
export const drawRoof = (ctx: CanvasRenderingContext2D, b: Building, pal: Palette): void => {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  let base = pal.roofs[b.roof % pal.roofs.length];
  if (b.kind === 'warehouse') base = pal.flatRoofs ? '#b9ab90' : '#868c92';
  if (b.kind === 'barn' && !pal.flatRoofs) base = '#8e3b2f';
  if (b.kind === 'tower') base = '#8f8c86';
  if (b.kind === 'shed') base = shade(base, -0.12);
  const flat = pal.flatRoofs || b.kind === 'warehouse' || b.kind === 'shed' || b.kind === 'tower';
  if (flat) {
    ctx.fillStyle = base;
    ctx.fillRect(b.x0, b.y0, w, h);
    if (b.kind === 'warehouse') {
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      const along = w >= h;
      const step = 0.8;
      if (along) for (let x = b.x0; x < b.x1; x += step) ctx.fillRect(x, b.y0, step * 0.4, h);
      else for (let y = b.y0; y < b.y1; y += step) ctx.fillRect(b.x0, y, w, step * 0.4);
      ctx.fillStyle = 'rgba(190,220,235,0.35)';
      const n = Math.max(1, Math.floor((along ? w : h) / 7));
      for (let i = 0; i < n; i++) {
        const k = (i + 0.5) / n;
        if (along) ctx.fillRect(b.x0 + w * k - 0.9, b.y0 + h * 0.3, 1.8, h * 0.4);
        else ctx.fillRect(b.x0 + w * 0.3, b.y0 + h * k - 0.9, w * 0.4, 1.8);
      }
    } else {
      ctx.strokeStyle = shade(base, -0.18);
      ctx.lineWidth = 0.45;
      ctx.strokeRect(b.x0 + 0.25, b.y0 + 0.25, w - 0.5, h - 0.5);
      ctx.fillStyle = shade(base, -0.25);
      if (b.kind === 'tower') ctx.fillRect(b.x0 + w * 0.35, b.y0 + h * 0.35, w * 0.3, h * 0.3);
      else if (w > 5 && h > 5) {
        ctx.beginPath();
        ctx.arc(b.x0 + w * 0.72, b.y0 + h * 0.3, Math.min(w, h) * 0.12, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    const ridgeX = b.ridgeX;
    ctx.fillStyle = shade(base, 0.07);
    if (ridgeX) ctx.fillRect(b.x0, b.y0, w, h / 2);
    else ctx.fillRect(b.x0, b.y0, w / 2, h);
    ctx.fillStyle = shade(base, -0.1);
    if (ridgeX) ctx.fillRect(b.x0, b.y0 + h / 2, w, h / 2);
    else ctx.fillRect(b.x0 + w / 2, b.y0, w / 2, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.13)';
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    if (ridgeX)
      for (let y = b.y0 + 0.5; y < b.y1; y += 0.5) {
        ctx.moveTo(b.x0, y);
        ctx.lineTo(b.x1, y);
      }
    else
      for (let x = b.x0 + 0.5; x < b.x1; x += 0.5) {
        ctx.moveTo(x, b.y0);
        ctx.lineTo(x, b.y1);
      }
    ctx.stroke();
    if (pal.snowRoofs) {
      ctx.fillStyle = 'rgba(244,248,252,0.88)';
      ctx.fillRect(b.x0, b.y0, w, h);
      ctx.fillStyle = 'rgba(150,170,195,0.25)';
      if (ridgeX) ctx.fillRect(b.x0, b.y0 + h / 2, w, h / 2);
      else ctx.fillRect(b.x0 + w / 2, b.y0, w / 2, h);
    }
    ctx.strokeStyle = shade(base, 0.2);
    ctx.lineWidth = 0.3;
    ctx.beginPath();
    if (ridgeX) {
      ctx.moveTo(b.x0, b.y0 + h / 2);
      ctx.lineTo(b.x1, b.y0 + h / 2);
    } else {
      ctx.moveTo(b.x0 + w / 2, b.y0);
      ctx.lineTo(b.x0 + w / 2, b.y1);
    }
    ctx.stroke();
    if (b.kind === 'house' && b.roof % 2 === 0) {
      ctx.fillStyle = '#6e5b4d';
      ctx.fillRect(b.x0 + w * 0.7, b.y0 + h * 0.2, 0.9, 0.9);
    }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 0.2;
  ctx.strokeRect(b.x0, b.y0, w, h);
};

const rockCache = new Map<string, Path2D>();
export const rockPath = (x: number, y: number, r: number): Path2D => {
  const key = `${x}|${y}`;
  const hit = rockCache.get(key);
  if (hit) return hit;
  const R = mulberry32(hashStr(key));
  const p = new Path2D();
  const n = 7;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (0.8 + R() * 0.3);
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) p.moveTo(px, py);
    else p.lineTo(px, py);
  }
  p.closePath();
  if (rockCache.size > 2000) rockCache.clear();
  rockCache.set(key, p);
  return p;
};

// ---------------------------------------------------------------- people and planes

/** How a soldier looks. Bots use plain tier colours; players can pick a pattern, a hat and a parachute. */
export type Outfit = { body: string; helmet: string; pack: string; band: string | null; pattern?: Pattern | null; hat?: HatId; chute?: ChuteId; chuteColors?: string[] };
export const OUTFITS: Outfit[] = [
  { body: '#a8956b', helmet: '#7d7258', pack: '#5d5440', band: null },
  { body: '#6b7a45', helmet: '#4f5a35', pack: '#3f4729', band: null },
  { body: '#5d6b78', helmet: '#3d4752', pack: '#2f3740', band: null },
  { body: '#2a2d33', helmet: '#17191d', pack: '#121417', band: '#d23c3c' },
];
export const PLAYER_OUTFIT: Outfit = { body: '#e0582e', helmet: '#2a2e35', pack: '#4a3a2a', band: '#ffb020' };

/** The outfit for a player's chosen style. */
export const outfitFor = (st: Style): Outfit => {
  const s = suitDef(st.suit);
  const h = hatDef(st.hat);
  const c = chuteDef(st.chute);
  return { body: s.body, helmet: h.color, pack: s.pack, band: h.band, pattern: s.pattern, hat: h.id, chute: c.id, chuteColors: c.colors.length ? c.colors : [s.body, '#f1f1ee'] };
};

/** A suit's pattern, clipped to the body (an ellipse rx × ry at the origin, in body units). */
const drawPattern = (ctx: CanvasRenderingContext2D, pat: Pattern, rx: number, ry: number): void => {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = pat.color;
  ctx.strokeStyle = pat.color;
  if (pat.kind === 'spots') {
    for (const [x, y, r] of [
      [-0.11, -0.22, 0.09],
      [0.1, -0.06, 0.07],
      [-0.06, 0.16, 0.1],
      [0.14, 0.27, 0.06],
      [-0.2, 0.03, 0.06],
      [0.05, -0.33, 0.05],
    ]) {
      ctx.beginPath();
      ctx.ellipse((x * rx) / 0.27, (y * ry) / 0.42, r, r * 0.7, x * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pat.kind === 'stripes') {
    ctx.rotate(0.55);
    for (let i = -4; i <= 4; i++) ctx.fillRect(-0.6, i * 0.13 - 0.028, 1.2, 0.056);
  } else {
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx - 0.02, ry - 0.02, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.lineTo(rx, 0);
    ctx.stroke();
  }
  ctx.restore();
};

/** Shoulders and head only (no arms or gun), facing +x, for style previews. ctx is in body units. */
export const drawBust = (ctx: CanvasRenderingContext2D, o: Outfit): void => {
  ctx.fillStyle = o.pack;
  ctx.beginPath();
  ctx.roundRect(-0.52, -0.3, 0.3, 0.6, 0.08);
  ctx.fill();
  const g = ctx.createLinearGradient(-0.3, -0.4, 0.3, 0.4);
  g.addColorStop(0, shade(o.body, 0.12));
  g.addColorStop(1, shade(o.body, -0.12));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.27, 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  if (o.pattern) drawPattern(ctx, o.pattern, 0.27, 0.42);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 0.035;
  ctx.stroke();
  drawHead(ctx, o, 0.03, 0, 0.2);
};

/** A head from above (facing +x) wearing the outfit's hat, centred at (cx, cy) with radius r. */
export const drawHead = (ctx: CanvasRenderingContext2D, o: Outfit, cx: number, cy: number, r: number): void => {
  const hat = o.hat ?? 'classic';
  const disc = (fill: string | CanvasGradient, x = cx, y = cy, rr = r) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fill();
  };
  const shine = () => {
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, shade(o.helmet, 0.25));
    g.addColorStop(1, o.helmet);
    return g;
  };
  if (hat === 'horns') {
    // Ivory horns curving out past the shoulders, tips forward.
    ctx.fillStyle = '#f3ead2';
    ctx.strokeStyle = 'rgba(40,25,10,0.75)';
    ctx.lineWidth = r * 0.12;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.25, cy + side * r * 0.7);
      ctx.quadraticCurveTo(cx - r * 0.35, cy + side * r * 2.1, cx + r * 0.85, cy + side * r * 2.3);
      ctx.quadraticCurveTo(cx + r * 0.1, cy + side * r * 1.55, cx + r * 0.35, cy + side * r * 0.65);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  if (hat === 'ears') {
    for (const side of [-1, 1]) {
      ctx.fillStyle = o.helmet;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = r * 0.1;
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.5, cy + side * r * 0.5);
      ctx.lineTo(cx + r * 0.05, cy + side * r * 1.9);
      ctx.lineTo(cx - r * 0.5, cy + side * r * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff9ab8';
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.25, cy + side * r * 0.75);
      ctx.lineTo(cx + r * 0.05, cy + side * r * 1.45);
      ctx.lineTo(cx - r * 0.25, cy + side * r * 0.78);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (hat === 'bandana') {
    // Knot tails flapping behind.
    ctx.fillStyle = shade(o.helmet, -0.1);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.8, cy + side * r * 0.1);
      ctx.lineTo(cx - r * 1.65, cy + side * r * 0.55);
      ctx.lineTo(cx - r * 1.45, cy + side * r * 0.05);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (hat === 'beret') {
    disc(shine(), cx - r * 0.08, cy + r * 0.12, r * 1.08);
    disc('#ffc83d', cx + r * 0.62, cy - r * 0.05, r * 0.2);
    disc(shade(o.helmet, -0.2), cx - r * 0.1, cy + r * 0.1, r * 0.13);
    return;
  }
  if (hat === 'cap') {
    // The visor points forward.
    ctx.fillStyle = shade(o.helmet, -0.18);
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.75, cy, r * 0.62, r * 0.78, 0, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
  }
  disc(shine());
  if (hat === 'classic' && o.band) {
    ctx.strokeStyle = o.band;
    ctx.lineWidth = r * 0.25;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -1.2, 1.2);
    ctx.stroke();
  } else if (hat === 'beanie') {
    ctx.strokeStyle = shade(o.helmet, 0.18);
    ctx.lineWidth = r * 0.1;
    for (const k of [0.45, 0.75]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    disc('#ffffff', cx, cy, r * 0.32);
  } else if (hat === 'cap') {
    disc(shade(o.helmet, 0.3), cx - r * 0.1, cy, r * 0.16);
  } else if (hat === 'bandana') {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (const [dx, dy] of [
      [0.3, -0.35],
      [-0.25, 0.3],
      [0.1, 0.45],
      [-0.4, -0.2],
      [0.45, 0.2],
    ]) {
      ctx.beginPath();
      ctx.arc(cx + dx * r, cy + dy * r, r * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (hat === 'halo') {
    disc('#3b2a22', cx, cy, r * 0.82);
    ctx.strokeStyle = '#ffd84d';
    ctx.lineWidth = r * 0.22;
    ctx.shadowColor = 'rgba(255,220,90,0.9)';
    ctx.shadowBlur = r * 3;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.1, cy, r * 1.25, r * 1.15, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
  } else if (hat === 'crown') {
    ctx.fillStyle = '#ffd84d';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a - 0.3) * r * 0.85, cy + Math.sin(a - 0.3) * r * 0.85);
      ctx.lineTo(cx + Math.cos(a) * r * 1.4, cy + Math.sin(a) * r * 1.4);
      ctx.lineTo(cx + Math.cos(a + 0.3) * r * 0.85, cy + Math.sin(a + 0.3) * r * 0.85);
      ctx.closePath();
      ctx.fill();
    }
    disc('#d23c3c', cx, cy, r * 0.28);
  }
};

const GUN_LEN: Record<WeaponId, number> = { fists: 0, pistol: 0.35, smg: 0.6, shotgun: 0.85, rifle: 0.95, sniper: 1.25 };
/** People are drawn this much bigger than life so they read well on a phone. */
export const PERSON_SCALE = 2.8;

/** How a soldier is moving this frame (for walking, recoil and breathing). */
export type Pose = {
  /** Walk cycle, in radians (one full turn = two steps). */
  walk: number;
  /** 0 standing still … 1 full run. */
  move: number;
  /** Direction of travel. */
  moveAng: number;
  /** Recoil just after a shot, 1 → 0. */
  kick: number;
  /** Time, for breathing when idle. */
  t: number;
  /** Crouching: hunched lower and smaller. */
  crouch?: boolean;
  /** Celebration spin (radians to add) and bounce (0–1). */
  spin?: number;
  bounce?: number;
};

/** A soldier seen from above, facing `ang`. ctx is in metres. */
export const drawSoldier = (ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, o: Outfit, gun: WeaponId, flash: boolean, hurt: number, pose?: Pose): void => {
  const S = PERSON_SCALE;
  const move = pose?.move ?? 0;
  const walk = pose?.walk ?? 0;
  const kick = pose?.kick ?? 0;
  const stepK = Math.sin(walk);
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(0.4, 0.5, 0.5 * S, 0.42 * S, 0, 0, Math.PI * 2);
  ctx.fill();
  // Boots stepping in the direction of travel (or planted under the body).
  const ma = move > 0.05 && pose ? pose.moveAng : ang;
  const stride = 0.3 * move;
  for (const side of [-1, 1]) {
    const along = side * stepK * stride + (move > 0.05 ? 0 : 0.04);
    const lat = side * 0.15;
    const fx = (Math.cos(ma) * along - Math.sin(ma) * lat) * S;
    const fy = (Math.sin(ma) * along + Math.cos(ma) * lat) * S;
    ctx.fillStyle = '#2b2622';
    ctx.beginPath();
    ctx.ellipse(fx, fy, 0.12 * S, 0.075 * S, ma, 0, Math.PI * 2);
    ctx.fill();
  }
  const sway = stepK * 0.06 * move;
  const hunch = pose?.crouch ? 0.86 : 1;
  const bounce = 1 + (pose?.bounce ?? 0) * 0.25;
  const bob = (1 + Math.abs(stepK) * 0.035 * move + (move < 0.05 && pose ? Math.sin(pose.t * 2.2) * 0.012 : 0)) * hunch * bounce;
  ctx.rotate(ang + sway + (pose?.spin ?? 0));
  ctx.scale(S * bob, S * bob);
  // Recoil pushes the upper body back a little.
  ctx.translate(-kick * 0.07, 0);
  ctx.fillStyle = o.pack;
  ctx.beginPath();
  ctx.roundRect(-0.52, -0.3, 0.3, 0.6, 0.08);
  ctx.fill();
  const len = GUN_LEN[gun];
  ctx.strokeStyle = shade(o.body, -0.08);
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.16;
  ctx.beginPath();
  if (gun === 'fists') {
    // Arms swing with the stride.
    const sw = stepK * 0.14 * move;
    ctx.moveTo(0, -0.34);
    ctx.lineTo(0.38 + sw, -0.22);
    ctx.moveTo(0, 0.34);
    ctx.lineTo(0.38 - sw, 0.22);
  } else {
    ctx.moveTo(0.02, -0.34);
    ctx.lineTo(0.34, -0.06);
    ctx.moveTo(0.02, 0.34);
    ctx.lineTo(0.5 + len * 0.25, 0.05);
  }
  ctx.stroke();
  if (gun !== 'fists') {
    ctx.save();
    ctx.rotate(-kick * 0.06);
    ctx.fillStyle = '#1d1f22';
    ctx.fillRect(0.22, -0.045, len + 0.12, 0.09);
    if (gun === 'sniper') {
      ctx.fillStyle = '#34383d';
      ctx.fillRect(0.45, -0.07, 0.3, 0.14);
    }
    if (gun === 'rifle' || gun === 'smg') {
      ctx.fillStyle = '#2b2d30';
      ctx.fillRect(0.42, 0.04, 0.09, 0.14);
    }
    if (flash) {
      ctx.fillStyle = 'rgba(255,220,120,0.95)';
      ctx.beginPath();
      const fx = 0.34 + len + 0.05;
      ctx.moveTo(fx, 0);
      ctx.lineTo(fx + 0.35, -0.12);
      ctx.lineTo(fx + 0.55, 0);
      ctx.lineTo(fx + 0.35, 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,250,220,0.9)';
      ctx.beginPath();
      ctx.arc(fx + 0.12, 0, 0.07, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    const sw = stepK * 0.14 * move;
    ctx.fillStyle = shade(o.body, 0.15);
    ctx.beginPath();
    ctx.arc(0.4 + sw, -0.22, 0.08, 0, Math.PI * 2);
    ctx.arc(0.4 - sw, 0.22, 0.08, 0, Math.PI * 2);
    ctx.fill();
  }
  const g = ctx.createLinearGradient(-0.3, -0.4, 0.3, 0.4);
  g.addColorStop(0, shade(o.body, 0.12));
  g.addColorStop(1, shade(o.body, -0.12));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.27, 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  if (o.pattern) drawPattern(ctx, o.pattern, 0.27, 0.42);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 0.035;
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.27, 0.42, 0, 0, Math.PI * 2);
  ctx.stroke();
  drawHead(ctx, o, 0.03, 0, 0.2);
  if (hurt > 0) {
    ctx.fillStyle = `rgba(255,60,60,${Math.min(0.6, hurt)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.3, 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
};

/** A soldier falling over and lying still. `k` runs 0 (just hit) → 1 (gone). */
export const drawFallen = (ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, o: Outfit, k: number): void => {
  const S = PERSON_SCALE;
  ctx.save();
  ctx.translate(x, y);
  // Topple backwards over the first moment, then lie flat and fade.
  const tip = Math.min(1, k / 0.12);
  ctx.globalAlpha = k < 0.55 ? 1 : Math.max(0, 1 - (k - 0.55) / 0.45);
  ctx.rotate(ang + Math.PI);
  ctx.scale(S, S);
  ctx.translate(0.2 * tip, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(0.05, 0.12, 0.75 * tip + 0.3, 0.32, 0, 0, Math.PI * 2);
  ctx.fill();
  // Legs.
  ctx.strokeStyle = '#2b2622';
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.14;
  ctx.beginPath();
  ctx.moveTo(-0.15, -0.1);
  ctx.lineTo(-0.15 - 0.55 * tip, -0.2);
  ctx.moveTo(-0.15, 0.1);
  ctx.lineTo(-0.15 - 0.55 * tip, 0.18);
  ctx.stroke();
  // Arms flung out.
  ctx.strokeStyle = shade(o.body, -0.1);
  ctx.lineWidth = 0.13;
  ctx.beginPath();
  ctx.moveTo(0.2, -0.28);
  ctx.lineTo(0.35 + 0.2 * tip, -0.55);
  ctx.moveTo(0.2, 0.28);
  ctx.lineTo(0.42, 0.5 * tip + 0.2);
  ctx.stroke();
  ctx.fillStyle = shade(o.body, -0.05);
  ctx.beginPath();
  ctx.ellipse(0.05, 0, 0.32 + 0.1 * tip, 0.27, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = o.helmet;
  ctx.beginPath();
  ctx.arc(0.45 + 0.08 * tip, 0, 0.19, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

/** A loot crate: olive for a fallen player's gear, red cross for a supply drop. */
export const drawLootCrate = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, style: 'death' | 'supply'): void => {
  const h = size / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(x - h + size * 0.18, y - h + size * 0.24, size, size);
  const body = style === 'supply' ? '#8a5a2b' : '#5f6b3a';
  const g = ctx.createLinearGradient(x - h, y - h, x + h, y + h);
  g.addColorStop(0, shade(body, 0.1));
  g.addColorStop(1, shade(body, -0.08));
  ctx.fillStyle = g;
  ctx.fillRect(x - h, y - h, size, size);
  ctx.strokeStyle = shade(body, -0.22);
  ctx.lineWidth = size * 0.07;
  ctx.strokeRect(x - h, y - h, size, size);
  if (style === 'supply') {
    ctx.beginPath();
    ctx.moveTo(x - h, y - h);
    ctx.lineTo(x + h, y + h);
    ctx.moveTo(x + h, y - h);
    ctx.lineTo(x - h, y + h);
    ctx.stroke();
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(x - size * 0.2, y - size * 0.06, size * 0.4, size * 0.12);
    ctx.fillRect(x - size * 0.06, y - size * 0.2, size * 0.12, size * 0.4);
    ctx.fillStyle = '#d23c3c';
    ctx.fillRect(x - size * 0.15, y - size * 0.04, size * 0.3, size * 0.08);
    ctx.fillRect(x - size * 0.04, y - size * 0.15, size * 0.08, size * 0.3);
  } else {
    // Lid seam, latches and a stencilled star.
    ctx.lineWidth = size * 0.04;
    ctx.beginPath();
    ctx.moveTo(x - h, y - h * 0.15);
    ctx.lineTo(x + h, y - h * 0.15);
    ctx.stroke();
    ctx.fillStyle = '#b9b9a8';
    ctx.fillRect(x - h * 0.65, y - h * 0.3, size * 0.12, size * 0.16);
    ctx.fillRect(x + h * 0.4, y - h * 0.3, size * 0.12, size * 0.16);
    ctx.fillStyle = 'rgba(235,235,210,0.55)';
    ctx.font = `900 ${size * 0.42}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('★', x, y + h * 0.62);
  }
};

/** A map pin (for your landing marker or waypoint). */
export const drawPin = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(size * 0.15, size * 0.08, size * 0.35, size * 0.15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = size * 0.1;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-size * 0.55, -size * 0.6, -size * 0.5, -size * 1.35, 0, -size * 1.35);
  ctx.bezierCurveTo(size * 0.5, -size * 1.35, size * 0.55, -size * 0.6, 0, 0);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(0, -size * 0.9, size * 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

/** A Redditor's flag: a pole with a waving cloth in their suit colour, planted where they fell. */
export const drawFlag = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, cloth: string, t: number, crown: boolean): void => {
  ctx.save();
  ctx.translate(x, y);
  // Shadow of the pole and cloth on the ground.
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = size * 0.07;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size * SUN.x * 0.9, size * SUN.y * 0.9);
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(0, 0, size * 0.12, size * 0.07, 0, 0, Math.PI * 2);
  ctx.fill();
  // Pole.
  ctx.strokeStyle = crown ? '#ffe08a' : '#e7e2d6';
  ctx.lineWidth = size * 0.07;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -size);
  ctx.stroke();
  // Cloth, waving.
  const w = size * 0.72;
  const h = size * 0.42;
  const wave = (k: number) => Math.sin(t * 5 + k * 4 + x) * size * 0.05 * k;
  ctx.fillStyle = cloth;
  ctx.strokeStyle = shade(cloth, -0.3);
  ctx.lineWidth = size * 0.03;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  for (let k = 0.25; k <= 1.001; k += 0.25) ctx.lineTo(w * k, -size + wave(k));
  for (let k = 1; k >= -0.001; k -= 0.25) ctx.lineTo(w * k, -size + h + wave(k));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  if (crown) {
    ctx.fillStyle = '#ffd84d';
    ctx.font = `900 ${h * 0.8}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('👑', w * 0.5, -size + h * 0.5 + wave(0.5));
  }
  ctx.fillStyle = crown ? '#ffd84d' : '#ffffff';
  ctx.beginPath();
  ctx.arc(0, -size, size * 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

/** Yesterday's champion as a statue: their soldier, in their own style, on a pedestal with a glow. */
export const drawStatue = (ctx: CanvasRenderingContext2D, x: number, y: number, o: Outfit, t: number): void => {
  // A monument: everything a third bigger than life.
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.35, 1.35);
  ctx.translate(-x, -y);
  const r = 2.1;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x + 0.7, y + 0.9, r * 1.05, r * 0.95, 0, 0, Math.PI * 2);
  ctx.fill();
  const glow = 0.35 + 0.2 * Math.sin(t * 2.2);
  ctx.strokeStyle = `rgba(255,210,80,${glow})`;
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  ctx.arc(x, y, r + 0.45, 0, Math.PI * 2);
  ctx.stroke();
  const g = ctx.createRadialGradient(x - 0.6, y - 0.7, 0.2, x, y, r);
  g.addColorStop(0, '#c9c6bc');
  g.addColorStop(1, '#7c7a72');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5f5d57';
  ctx.lineWidth = 0.12;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 0.08;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  drawSoldier(ctx, x, y + 0.1, -Math.PI / 2, o, 'rifle', false, 0, { walk: 0, move: 0, moveAng: 0, kick: 0, t: 0 });
  // A crown floating over their head.
  const by = y - 2.6 + Math.sin(t * 2) * 0.15;
  ctx.font = '900 1.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('👑', x, by);
  ctx.restore();
};

const easeOutBack = (k: number): number => {
  const c = 1.7;
  const x = k - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
};

/**
 * A skydiver seen from above. In freefall: belly-down arch with bent arms around the helmet and
 * bent knees, limbs fluttering in the wind. Under canopy: a rectangular sport parachute with
 * cells and lines that inflates (`open` 0–1) and sways. `size` is roughly the body length in metres.
 */
export const drawJumper = (ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, o: Outfit, chute: boolean, size: number, alt: number, t: number, open = 1, seed = 0): void => {
  // Shadow on the ground, further away the higher they are.
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  const sx = x + alt * SUN.x * 0.12;
  const sy = y + alt * SUN.y * 0.12;
  ctx.ellipse(sx, sy, size * (chute ? 1.3 : 0.55), size * (chute ? 0.6 : 0.45), ang, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y);
  const sway = Math.sin(t * (chute ? 1.6 : 2.4) + seed) * (chute ? 0.06 : 0.05);
  ctx.rotate(ang + sway);
  const s = size * 0.5;
  if (!chute) {
    drawSkydiver(ctx, s, o, t, seed);
  } else {
    const k = Math.max(0, Math.min(1, open));
    // The diver hangs below and a little behind the canopy.
    ctx.save();
    ctx.translate(-s * 0.9, 0);
    drawHanging(ctx, s * 0.7, o, t, seed);
    ctx.restore();
    const grow = k < 1 ? easeOutBack(k) : 1 + Math.sin(t * 2.1 + seed) * 0.015;
    const span = size * 1.05 * Math.max(0.15, grow);
    const chord = size * 0.68 * Math.max(0.3, Math.min(1.1, grow));
    const cx = s * 0.15;
    // Lines from the canopy down to the diver.
    ctx.strokeStyle = 'rgba(40,40,40,0.45)';
    ctx.lineWidth = s * 0.025;
    ctx.beginPath();
    for (const f of [-0.9, -0.45, 0.45, 0.9]) {
      ctx.moveTo(cx - chord * 0.6, f * span);
      ctx.lineTo(-s * 0.9, f * s * 0.12);
    }
    ctx.stroke();
    ctx.globalAlpha = Math.min(1, 0.35 + k);
    // Canopy: a wing with cells, lighter in the middle, in the player's parachute design.
    const cells = 7;
    const cols = o.chuteColors ?? [o.body, '#f1f1ee'];
    const kind = o.chute ?? 'stripes';
    for (let i = 0; i < cells; i++) {
      const y0 = -span + (i * 2 * span) / cells;
      const y1 = y0 + (2 * span) / cells;
      const mid = Math.abs((y0 + y1) / 2) / span;
      const base = kind === 'melon' ? (i === 0 || i === cells - 1 ? cols[0] : cols[1]) : cols[i % cols.length];
      ctx.fillStyle = shade(base, 0.06 - mid * 0.14);
      ctx.beginPath();
      const bulge = chord * 0.12;
      ctx.moveTo(cx + chord * 0.55, y0);
      ctx.quadraticCurveTo(cx + chord * 0.55 + bulge, (y0 + y1) / 2, cx + chord * 0.55, y1);
      ctx.lineTo(cx - chord * 0.6, y1);
      ctx.lineTo(cx - chord * 0.6, y0);
      ctx.closePath();
      ctx.fill();
      if (kind === 'checker') {
        // A second row of squares, offset, makes a checkerboard.
        ctx.fillStyle = shade(cols[(i + 1) % cols.length], 0.06 - mid * 0.14);
        ctx.fillRect(cx - chord * 0.6, y0, chord * 0.58, y1 - y0);
      } else if (kind === 'melon' && i > 0 && i < cells - 1) {
        ctx.fillStyle = '#1d1d1d';
        for (const f of [0.2, -0.25]) {
          ctx.beginPath();
          ctx.ellipse(cx + chord * f, (y0 + y1) / 2 + (i % 2 ? 1 : -1) * (y1 - y0) * 0.15, chord * 0.05, chord * 0.03, 0.4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (kind === 'galaxy') {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        for (let k = 0; k < 3; k++) {
          const sx = cx - chord * 0.5 + ((i * 37 + k * 53) % 100) / 100 * chord;
          const sy = y0 + ((i * 61 + k * 29) % 100) / 100 * (y1 - y0);
          ctx.beginPath();
          ctx.arc(sx, sy, chord * 0.025, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = s * 0.03;
    ctx.beginPath();
    ctx.roundRect(cx - chord * 0.6, -span, chord * 1.15, span * 2, chord * 0.25);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
};

/** Belly-down freefall pose, head along +x. */
const drawSkydiver = (ctx: CanvasRenderingContext2D, s: number, o: Outfit, t: number, seed: number): void => {
  const fl = (ph: number, amt: number) => Math.sin(t * 9 + seed + ph) * amt * s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const limb = (pts: [number, number][], w: number, end: string) => {
    ctx.strokeStyle = shade(o.body, -0.06);
    ctx.lineWidth = w * s;
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();
    const [ex, ey] = pts[pts.length - 1];
    ctx.fillStyle = end;
    ctx.beginPath();
    ctx.arc(ex, ey, w * s * 0.62, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const side of [-1, 1]) {
    // Legs: knees bent, feet up behind.
    limb(
      [
        [-s * 0.42, side * s * 0.16],
        [-s * 0.86 + fl(1 + side, 0.03), side * s * 0.36],
        [-s * 1.22 + fl(2 + side, 0.05), side * s * 0.24 + fl(3, 0.03)],
      ],
      0.24,
      '#2a2a2a'
    );
    // Arms: elbows out, hands forward beside the helmet.
    limb(
      [
        [s * 0.32, side * s * 0.3],
        [s * 0.4 + fl(4 + side, 0.03), side * s * 0.74],
        [s * 0.84 + fl(5 + side, 0.05), side * s * 0.6 + fl(6, 0.03)],
      ],
      0.19,
      shade(o.body, -0.25)
    );
  }
  // Torso with the parachute container on the back.
  const g = ctx.createLinearGradient(-s * 0.5, -s * 0.4, s * 0.5, s * 0.4);
  g.addColorStop(0, shade(o.body, 0.12));
  g.addColorStop(1, shade(o.body, -0.12));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(-s * 0.02, 0, s * 0.52, s * 0.33, 0, 0, Math.PI * 2);
  ctx.fill();
  if (o.pattern) {
    ctx.save();
    ctx.translate(-s * 0.02, 0);
    ctx.scale(s / 1.25, s / 1.25);
    drawPattern(ctx, o.pattern, 0.52 * 1.25, 0.33 * 1.25);
    ctx.restore();
  }
  ctx.fillStyle = o.pack;
  ctx.beginPath();
  ctx.roundRect(-s * 0.36, -s * 0.22, s * 0.56, s * 0.44, s * 0.08);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = s * 0.03;
  ctx.beginPath();
  ctx.moveTo(-s * 0.3, 0);
  ctx.lineTo(s * 0.14, 0);
  ctx.stroke();
  drawHead(ctx, o, s * 0.64, 0, s * 0.2);
};

/** Hanging under a canopy: shoulders, helmet and dangling legs. */
const drawHanging = (ctx: CanvasRenderingContext2D, s: number, o: Outfit, t: number, seed: number): void => {
  const kick = Math.sin(t * 2.4 + seed) * 0.08 * s;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineCap = 'round';
  ctx.lineWidth = s * 0.22;
  ctx.beginPath();
  ctx.moveTo(-s * 0.1, -s * 0.15);
  ctx.lineTo(-s * 0.55 + kick, -s * 0.2);
  ctx.moveTo(-s * 0.1, s * 0.15);
  ctx.lineTo(-s * 0.55 - kick, s * 0.2);
  ctx.stroke();
  ctx.fillStyle = shade(o.body, -0.05);
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.28, s * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  drawHead(ctx, o, s * 0.05, 0, s * 0.2);
};

/** A round cargo parachute (supply drops). */
export const drawCargoChute = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, t: number): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(t * 1.3) * 0.08);
  const r = size;
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#d23c3c' : '#f2f2f2';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, (i / 10) * Math.PI * 2, ((i + 1) / 10) * Math.PI * 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.arc(-r * 0.25, -r * 0.25, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = r * 0.04;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
};

/** A canopy collapsing on the ground after landing (k: 0 just landed → 1 gone). */
export const drawCollapsedChute = (ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, color: string, size: number, k: number): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.globalAlpha = Math.max(0, 1 - k);
  const span = size * 1.1 * (1 - k * 0.5);
  const chord = size * 0.35 * (1 - k * 0.6);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-size * 0.9, -span);
  ctx.quadraticCurveTo(-size * 0.9 - chord, 0, -size * 0.9, span);
  ctx.quadraticCurveTo(-size * 0.9 + chord * 0.6, 0, -size * 0.9, -span);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
};

/** A four-engine cargo plane from above, nose along +x. ctx in metres. */
export const drawPlane = (ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, t: number, shadowOff: number): void => {
  const draw = (shadow: boolean) => {
    ctx.save();
    ctx.translate(x + (shadow ? shadowOff * SUN.x : 0), y + (shadow ? shadowOff * SUN.y : 0));
    ctx.rotate(ang);
    const body = shadow ? 'rgba(0,0,0,0.22)' : '#9aa3aa';
    ctx.fillStyle = shadow ? body : '#8c959c';
    ctx.beginPath();
    ctx.moveTo(4, -1);
    ctx.lineTo(-1, -21);
    ctx.lineTo(-5, -21);
    ctx.lineTo(-4, -1);
    ctx.lineTo(-4, 1);
    ctx.lineTo(-5, 21);
    ctx.lineTo(-1, 21);
    ctx.lineTo(4, 1);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-12, -1);
    ctx.lineTo(-16, -8);
    ctx.lineTo(-18, -8);
    ctx.lineTo(-17, -1);
    ctx.lineTo(-17, 1);
    ctx.lineTo(-18, 8);
    ctx.lineTo(-16, 8);
    ctx.lineTo(-12, 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.quadraticCurveTo(14, -2.3, 10, -2.4);
    ctx.lineTo(-14, -1.8);
    ctx.quadraticCurveTo(-18, -1, -18.5, 0);
    ctx.quadraticCurveTo(-18, 1, -14, 1.8);
    ctx.lineTo(10, 2.4);
    ctx.quadraticCurveTo(14, 2.3, 15, 0);
    ctx.closePath();
    ctx.fill();
    if (!shadow) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(-14, -0.9, 26, 0.8);
      ctx.fillStyle = '#2c3a46';
      ctx.beginPath();
      ctx.moveTo(14.2, -0.9);
      ctx.lineTo(12.4, -1.6);
      ctx.lineTo(12.4, 1.6);
      ctx.lineTo(14.2, 0.9);
      ctx.closePath();
      ctx.fill();
      for (const ey of [-13, -7, 7, 13]) {
        const ex = Math.abs(ey) * -0.12;
        ctx.fillStyle = '#6d767d';
        ctx.fillRect(-1.6 + ex, ey - 0.6, 4.4, 1.2);
        ctx.save();
        ctx.translate(3 + ex, ey);
        ctx.rotate(t * 40 + ey);
        ctx.fillStyle = 'rgba(30,30,30,0.35)';
        ctx.beginPath();
        ctx.ellipse(0, 0, 0.25, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#c8442f';
      ctx.fillRect(-17.5, -0.3, 2, 0.6);
    }
    ctx.restore();
  };
  draw(true);
  draw(false);
};

// ---------------------------------------------------------------- loot and icons

export const LOOT_COLOR: Record<LootKind, string> = {
  pistol: '#d5dbe1',
  smg: '#7cc7ff',
  shotgun: '#ffb86b',
  rifle: '#8dff8a',
  sniper: '#ff7ad9',
  vest1: '#a9bfff',
  vest2: '#6f8cff',
  bandage: '#ffffff',
  medkit: '#ff5a6a',
  energy: '#ffd23f',
  radar: '#4fe3ff',
  drop: '#ff4f4f',
  crate: '#d8b47a',
  frag: '#ff8a3d',
  smoke: '#c9d3dc',
};

/** Icons on a 24×24 grid (HUD buttons and loot). */
export const ICON_PATHS = {
  pistol: 'M3 8.5 H17.5 V11.5 H12.5 L11.4 16.5 H7.4 L8.4 11.5 H3 Z',
  smg: 'M2 9 H20.5 V12 H14.5 L14 16.5 H11 V12 H9.5 L8.5 14.5 H5.5 L6 12 H2 Z',
  shotgun: 'M1 10 H23 V12.6 H9.5 L7.5 15.8 H2.2 L3.2 12.6 H1 Z',
  rifle: 'M1 10 H22.5 V12.2 H15.5 L14.6 15.6 H11.6 V12.2 H6.5 L4.2 15.4 H1 Z',
  sniper: 'M1 11.2 H23 V12.8 H12.5 L11.6 15.4 H8.6 L9 12.8 H5.2 L3.2 15.4 H1 Z M9.5 8 H16.5 V10.4 H9.5 Z',
  fists: 'M6 9 C6 7.5 7.5 7 8.5 7.5 C9 6.3 10.8 6.3 11.4 7.4 C12 6.4 13.8 6.5 14.2 7.8 C15 7.2 16.6 7.6 16.6 9 V14 C16.6 17 14.5 19 11.5 19 C8.5 19 6 17 6 14 Z',
  vest: 'M8 3 L12 5 L16 3 L20 6 V20 H4 V6 Z',
  bandage: 'M4 9 H20 V15 H4 Z',
  medkit: 'M9 3 H15 V9 H21 V15 H15 V21 H9 V15 H3 V9 H9 Z',
  energy: 'M7 3 H17 V21 H7 Z M13 6 L9.5 12.5 H12 L10.5 18 L15 11 H12.5 L14 6 Z',
  radar: 'M12 3 A9 9 0 1 1 3 12 H6 A6 6 0 1 0 12 6 Z M12 9 A3 3 0 1 1 9 12 H12 Z',
  drop: 'M4 9 H20 V20 H4 Z M4 9 L8 4 H16 L20 9 Z',
  trap: 'M2 15 L4 9 L6.5 14 L9 9 L11.5 14 L12 13 L12.5 14 L15 9 L17.5 14 L20 9 L22 15 V18 H2 Z',
  reload: 'M12 4 A8 8 0 1 0 20 12 H17 A5 5 0 1 1 12 7 V10.5 L16.5 5.5 L12 1 Z',
  heal: 'M9 3 H15 V9 H21 V15 H15 V21 H9 V15 H3 V9 H9 Z',
  skull: 'M12 2 C6.5 2 3 6 3 10.5 C3 13.5 4.6 15.5 6.5 16.5 V20 H9 V18 H11 V20 H13 V18 H15 V20 H17.5 V16.5 C19.4 15.5 21 13.5 21 10.5 C21 6 17.5 2 12 2 Z M8.5 9 A2 2 0 1 0 8.5 13 A2 2 0 1 0 8.5 9 Z M15.5 9 A2 2 0 1 0 15.5 13 A2 2 0 1 0 15.5 9 Z',
  person: 'M12 3 A4 4 0 1 1 12 11 A4 4 0 1 1 12 3 Z M4 21 C4 16 7.5 13 12 13 C16.5 13 20 16 20 21 Z',
  storm: 'M6 14 C3 14 2 12 2 10.5 C2 8 4 6.5 6 6.5 C7 4 9.5 2.5 12 2.5 C15.5 2.5 17.5 5 18 7.5 C20.5 7.8 22 9.6 22 11.5 C22 13.4 20.5 14 18.5 14 Z M11 15 L8 21 L11.5 19 L10.5 23 L15 16.5 L12 18 L13.5 15 Z',
  crown: 'M3 8 L7.5 12 L12 4 L16.5 12 L21 8 L19 19 H5 Z',
  plane: 'M21.5 12 L14 9.2 L13 2.5 H11 L10.4 9 L3 10.8 L2 8 H1 V16 H2 L3 13.2 L10.4 15 L11 21.5 H13 L14 14.8 Z',
  bolt: 'M13 2 L4 14 H11 L9.5 22 L20 9 H13 Z',
  map: 'M3 6 L9 3.5 L15 6 L21 3.5 V18 L15 20.5 L9 18 L3 20.5 Z',
  shield: 'M12 2 L20 5 V11 C20 16 16.5 20 12 22 C7.5 20 4 16 4 11 V5 Z',
  chute: 'M2 11 C2 5.5 6.5 2 12 2 C17.5 2 22 5.5 22 11 L12 19 Z',
  swap: 'M4 8 H17 L14 5 M20 16 H7 L10 19',
  frag: 'M12 6 C16.4 6 19 9.2 19 13.5 C19 18 16 21 12 21 C8 21 5 18 5 13.5 C5 9.2 7.6 6 12 6 Z M10 2.5 H14 V6 H10 Z M14 3 L18 5 L17.4 6.2 L14 4.6 Z',
  smoke: 'M8 8 H16 V21 H8 Z M9 4 H15 V7 H9 Z M5 3 C3.5 1.5 6 0.5 7 2 C8 0 11 1 10 3 Z',
  run: 'M15.5 1.8 A2.2 2.2 0 1 1 15.49 1.8 Z M11.6 6.4 L14.2 6.6 L17 9 L18.6 7.4 L19.8 8.6 L17.2 11.2 L14.6 9.2 L13.2 12.6 L15.8 15.2 L15 21 H12.9 L13.5 16.4 L11.2 14.4 L9.4 18 L4.2 19.6 L3.6 17.6 L7.6 16.4 L9.2 12.4 L10.2 9.2 L8.4 10.6 L6.6 13.2 L4.8 12.2 L7.2 8.8 Z',
  crouch: 'M12 2.5 A2.6 2.6 0 1 1 11.99 2.5 Z M8.5 9 H14 L15.5 14 H19 V16.5 H13.5 L12.5 13.5 L11 17 L13 21 H10.2 L8 16.5 L9.5 12.5 L7 14 L5.5 12.2 Z',
  eye: 'M2 12 C5 6.5 8.5 4 12 4 C15.5 4 19 6.5 22 12 C19 17.5 15.5 20 12 20 C8.5 20 5 17.5 2 12 Z M12 8.5 A3.5 3.5 0 1 0 12.01 8.5 Z',
  target: 'M12 2 V7 M12 17 V22 M2 12 H7 M17 12 H22 M12 7.5 A4.5 4.5 0 1 0 12.01 7.5 Z',
};
export type IconName = keyof typeof ICON_PATHS;

export const lootIcon = (k: LootKind): IconName => (k === 'vest1' || k === 'vest2' ? 'vest' : k === 'crate' ? 'drop' : k);

const lootCache = new Map<string, HTMLCanvasElement>();
/** A pickup on the ground: a coloured glow with the item icon, `px` pixels across. */
export const lootSprite = (k: LootKind, px: number): HTMLCanvasElement => {
  const key = `${k}|${px}`;
  const hit = lootCache.get(key);
  if (hit) return hit;
  const [c, ctx] = makeCanvas(px, px);
  const col = LOOT_COLOR[k];
  const r = px / 2;
  const g = ctx.createRadialGradient(r, r, r * 0.2, r, r, r);
  g.addColorStop(0, rgba(col, 0.5));
  g.addColorStop(1, rgba(col, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = 'rgba(12,14,18,0.85)';
  ctx.beginPath();
  ctx.arc(r, r, r * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(1, px * 0.045);
  ctx.stroke();
  ctx.save();
  const s = (px * 0.6) / 24;
  ctx.translate(r - 12 * s, r - 12 * s);
  ctx.scale(s, s);
  ctx.fillStyle = col;
  ctx.fill(new Path2D(ICON_PATHS[lootIcon(k)]), 'evenodd');
  if (k === 'bandage') {
    ctx.fillStyle = '#d33';
    ctx.fillRect(10.5, 9, 3, 6);
  }
  ctx.restore();
  lootCache.set(key, c);
  return c;
};
