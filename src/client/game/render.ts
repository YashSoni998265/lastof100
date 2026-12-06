// Draws a match: terrain, buildings, trees, people, effects, storm, weather and lighting.
import type { Flag } from '../../shared/api';
import { type Agent, DT, type Match, type MatchEvent, STRIKE_R, TRAP_R } from '../../shared/match';
import { PLANE_ALT, nextShrink, planeAt, zoneAt } from '../../shared/day';
import { clamp, mulberry32 } from '../../shared/rng';
import { NADE, type NadeKind, WEAPONS, type WeaponId } from '../../shared/weapons';
import { type World, inRiver, onRoad } from '../../shared/world';
import {
  OUTFITS,
  type Outfit,
  PAL,
  PERSON_SCALE,
  PLAYER_OUTFIT,
  type Palette,
  SUN,
  bushSprite,
  drawBuildingShadow,
  drawCargoChute,
  drawCollapsedChute,
  drawFallen,
  drawFlag,
  drawGrenade,
  drawJumper,
  drawLootCrate,
  drawPin,
  drawPlane,
  drawRoof,
  drawStatue,
  drawSoldier,
  getGrainTile,
  getNoiseTile,
  groundPicture,
  islandPicture,
  lootSprite,
  makeCanvas,
  paintGround,
  rockPath,
  treeSprite,
} from './art';
import type { Surface } from './audio';
import { type Overlay, STICK_R, type View } from './view';

const CHUNK = 64;
const MAX_CHUNKS = 30;
/** Metres across the short side of the screen on the ground. */
export const GROUND_VIEW = 48;
const PLANE_VIEW = 720;
/** One full walk cycle (two steps) covers this many metres. */
const STRIDE = 1.5;

type Tracer = { x0: number; y0: number; x1: number; y1: number; t: number; mine: boolean; heavy: boolean };
type Floater = { x: number; y: number; t: number; text: string; color: string };
type Bolt = { x: number; y: number; t: number; seed: number };
type Mark = { x: number; y: number; t: number };
type PartKind = 'dust' | 'smoke' | 'spark' | 'chip' | 'drop' | 'casing' | 'ring';
type Part = { kind: PartKind; x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; color: string; rot: number; vr: number };
type Anim = { phase: number; lx: number; ly: number; move: number; ang: number };

export type { Overlay } from './view';

const GUN_REACH: Record<WeaponId, number> = { fists: 0.5, pistol: 0.75, smg: 1, shotgun: 1.2, rifle: 1.3, sniper: 1.6 };
const SHOT_SHAKE: Record<WeaponId, number> = { fists: 0.02, pistol: 0.06, smg: 0.035, shotgun: 0.22, rifle: 0.05, sniper: 0.3 };

export class Renderer implements View {
  /** The classic top-down view. */
  readonly tpp = false;
  looking = false;
  steering = false;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly m: Match;
  readonly w: World;
  readonly pal: Palette;
  dpr = 1;
  W = 1;
  H = 1;
  camX: number;
  camY: number;
  view = PLANE_VIEW;
  /** Smooth graphics for slower phones. */
  low = false;
  shakeOn = true;
  /** Where you want to land (or go), set by tapping the map. */
  marker: { x: number; y: number } | null = null;
  /** Bots heading to each town (same order as the world's towns). */
  heat: number[] = [];
  /** Called on every footstep near you, for sound. */
  onStep: ((q: Agent, surface: Surface, dist: number) => void) | null = null;
  /** You, in your chosen style. */
  you: Outfit = PLAYER_OUTFIT;
  /** Flags where today's Redditors fell (with their outfits), and yesterday's champion as a statue. */
  flags: { f: Flag; o: Outfit }[] = [];
  statue: { x: number; y: number; u: string; kills: number; no: number; o: Outfit } | null = null;
  /** Boot camp: something to point at, and a loot item that glows. */
  coach: { x: number; y: number; label: string } | null = null;
  glowLoot = -1;
  /** Where you're aiming a grenade, while you drag the grenade button. */
  nadeAim: { x: number; y: number; kind: NadeKind } | null = null;
  /** Who the camera follows after you fall (−1 = you). */
  focus = -1;
  /** When you won (render clock), for the victory moment. */
  victoryAt: number | null = null;
  /** The heartbeat in the final few: 0 none, 1, 2. */
  tension = 0;
  private confetti: { x: number; y: number; vx: number; vy: number; rot: number; vr: number; color: string; w: number; h: number }[] = [];
  private overview: HTMLCanvasElement;
  private backdrop: HTMLCanvasElement;
  private chunks = new Map<string, { c: HTMLCanvasElement; used: number }>();
  private chunkRes = 8;
  private frameNo = 0;
  private light: HTMLCanvasElement | null = null;
  private tracers: Tracer[] = [];
  private floaters: Floater[] = [];
  private bolts: Bolt[] = [];
  private scorches: Mark[] = [];
  private snaps: Mark[] = [];
  private prints: { x: number; y: number; ang: number; t: number }[] = [];
  private parts: Part[] = [];
  private deaths: { x: number; y: number; ang: number; o: Outfit; t: number }[] = [];
  private hurtFlash = new Map<number, number>();
  private chuteAt = new Map<number, number>();
  private anim = new Map<number, Anim>();
  private lastFx = new Map<number, number>();
  private landings: { x: number; y: number; t: number; ang: number; color: string; size: number }[] = [];
  private trauma = 0;
  private now = 0;
  private lastNow = 0;
  private snapNext = false;
  /** A smooth pan when the camera switches to someone else. */
  private focusWas = -1;
  private panFrom: [number, number] | null = null;
  private panT = 0;

  constructor(canvas: HTMLCanvasElement, m: Match) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2d canvas unavailable');
    this.ctx = ctx;
    this.m = m;
    this.w = m.cfg.world;
    this.pal = PAL[m.cfg.biome];
    this.overview = islandPicture(this.w, m.cfg.biome, 1024);
    this.backdrop = groundPicture(this.w, m.cfg.biome, 1536);
    const [px, py] = planeAt(m.cfg, 0);
    this.camX = px;
    this.camY = py;
    this.resize();
  }

  get overviewImage(): HTMLCanvasElement {
    return this.overview;
  }

  /** Top-down: up on the screen is always north. */
  yaw(): number {
    return -Math.PI / 2;
  }

  turn(): void {
    /* the top-down camera doesn't turn */
  }

  assist(): void {
    /* nothing to swing */
  }

  destroy(): void {
    this.chunks.clear();
  }

  setLow(low: boolean): void {
    if (low === this.low) return;
    this.low = low;
    this.resize();
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = this.low ? 1 : Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(1, r.width);
    this.H = Math.max(1, r.height);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    const groundScale = (Math.min(this.W, this.H) / GROUND_VIEW) * this.dpr;
    const res = clamp(Math.round(groundScale * 0.6), 6, this.low ? 7 : 12);
    if (res !== this.chunkRes) {
      this.chunkRes = res;
      this.chunks.clear();
    }
    this.light = null;
  }

  /** Pixels (CSS) per metre right now. */
  get scale(): number {
    return Math.min(this.W, this.H) / this.view;
  }

  toScreen(x: number, y: number): [number, number] {
    const s = this.scale;
    return [(x - this.camX) * s + this.W / 2, (y - this.camY) * s + this.H / 2];
  }

  toWorld(sx: number, sy: number): [number, number] {
    const s = this.scale;
    return [(sx - this.W / 2) / s + this.camX, (sy - this.H / 2) / s + this.camY];
  }

  /** The win: zoom in, spin, and a shower of confetti. */
  celebrate(now: number): void {
    this.victoryAt = now;
    const cols = ['#ffc83d', '#ff4fa3', '#2ee6c5', '#8b3dff', '#ffffff', '#ff7a3d'];
    for (let i = 0; i < (this.low ? 70 : 160); i++) {
      this.confetti.push({
        x: this.W / 2 + (Math.random() - 0.5) * this.W * 0.3,
        y: this.H * 0.35 + (Math.random() - 0.5) * 40,
        vx: (Math.random() - 0.5) * 900,
        vy: -300 - Math.random() * 500,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 16,
        color: cols[i % cols.length],
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 8,
      });
    }
  }

  /** Shake the camera (0–1, it adds up and fades). */
  addShake(v: number): void {
    this.trauma = Math.min(1, this.trauma + v);
  }

  // ---------------------------------------------------------------- particles

  private part(kind: PartKind, x: number, y: number, vx: number, vy: number, life: number, size: number, color: string, vr = 0): void {
    const cap = this.low ? 140 : 520;
    if (this.parts.length >= cap) this.parts.shift();
    this.parts.push({ kind, x, y, vx, vy, age: 0, life, size, color, rot: Math.random() * Math.PI * 2, vr });
  }

  private puff(x: number, y: number, n: number, color: string, speed: number, size: number, life = 0.6): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.part('dust', x, y, Math.cos(a) * v, Math.sin(a) * v, life * (0.7 + Math.random() * 0.6), size * (0.7 + Math.random() * 0.6), color);
    }
  }

  private dustColor(): string {
    const b = this.m.cfg.biome;
    return b === 'frost' ? 'rgba(240,246,252,0.8)' : b === 'dune' ? 'rgba(225,200,150,0.75)' : b === 'ember' ? 'rgba(90,82,76,0.75)' : b === 'marsh' ? 'rgba(120,110,80,0.6)' : 'rgba(150,135,100,0.55)';
  }

  surfaceAt(x: number, y: number): Surface {
    if (inRiver(this.w, x, y)) return 'water';
    if (onRoad(this.w, x, y)) return 'road';
    const b = this.m.cfg.biome;
    return b === 'frost' ? 'snow' : b === 'dune' ? 'sand' : b === 'ember' ? 'ash' : 'grass';
  }

  // ---------------------------------------------------------------- events

  onEvent(e: MatchEvent): void {
    const t = this.now;
    const p = this.m.player;
    const near = (x: number, y: number, extra = 0) => {
      const r = (this.view * Math.max(this.W, this.H)) / Math.min(this.W, this.H) + extra;
      return Math.abs(x - this.camX) < r && Math.abs(y - this.camY) < r;
    };
    if (e.k === 'shot') {
      if (!near(e.x0, e.y0)) return;
      this.tracers.push({ x0: e.x0, y0: e.y0, x1: e.x1, y1: e.y1, t, mine: e.a === p.id, heavy: e.w === 'sniper' });
      if (this.tracers.length > 120) this.tracers.splice(0, this.tracers.length - 120);
      const q = this.m.agents[e.a];
      // Once per trigger pull: smoke at the muzzle, a casing flying out, a kick for you.
      if (t - (this.lastFx.get(e.a) ?? -1) > 0.03) {
        this.lastFx.set(e.a, t);
        const reach = GUN_REACH[e.w] * PERSON_SCALE * 0.55;
        const mx = q.x + Math.cos(q.face) * reach;
        const my = q.y + Math.sin(q.face) * reach;
        if (e.w !== 'fists') {
          if (!this.low) this.part('smoke', mx, my, Math.cos(q.face) * 1.5, Math.sin(q.face) * 1.5, 0.5, 0.35, 'rgba(210,210,210,0.35)');
          const side = q.face + Math.PI / 2;
          const sp = 3 + Math.random() * 2;
          this.part('casing', q.x + Math.cos(q.face) * 0.6, q.y + Math.sin(q.face) * 0.6, Math.cos(side) * sp, Math.sin(side) * sp, 1.6, e.w === 'shotgun' ? 0.22 : 0.15, e.w === 'shotgun' ? '#c0392b' : '#d4a73a', 18);
        }
        if (e.a === p.id) this.addShake(SHOT_SHAKE[e.w]);
      }
      // Where the bullet stopped: chips off a wall or rock, or a puff of dirt.
      if (!e.hit) {
        const len = Math.hypot(e.x1 - e.x0, e.y1 - e.y0);
        if (len < WEAPONS[e.w].range - 0.3) {
          for (let i = 0; i < (this.low ? 2 : 4); i++) {
            const a = Math.atan2(e.y0 - e.y1, e.x0 - e.x1) + (Math.random() - 0.5) * 1.6;
            this.part('chip', e.x1, e.y1, Math.cos(a) * (4 + Math.random() * 4), Math.sin(a) * (4 + Math.random() * 4), 0.45, 0.12, Math.random() < 0.5 ? '#9a8f80' : '#5c544a', 12);
          }
          this.part('spark', e.x1, e.y1, 0, 0, 0.12, 0.35, 'rgba(255,230,150,0.9)');
        } else this.puff(e.x1, e.y1, this.low ? 1 : 2, this.dustColor(), 1.2, 0.35, 0.5);
      }
    } else if (e.k === 'hit') {
      this.hurtFlash.set(e.v, t);
      const v = this.m.agents[e.v];
      if (e.cause === 'gun' && near(v.x, v.y)) {
        const col = e.armor ? 'rgba(160,210,255,0.95)' : 'rgba(255,120,80,0.95)';
        for (let i = 0; i < (this.low ? 2 : 4); i++) {
          const a = Math.random() * Math.PI * 2;
          this.part('spark', v.x, v.y, Math.cos(a) * 5, Math.sin(a) * 5, 0.18, 0.22, col);
        }
      }
      if (e.v === p.id && e.cause !== 'storm') this.addShake(e.cause === 'lightning' ? 0.55 : 0.28);
      if (e.a === p.id && e.v !== p.id) this.floaters.push({ x: v.x + (Math.random() - 0.5) * 2, y: v.y - 2.2, t, text: String(Math.max(1, Math.round(e.dmg))), color: e.armor ? '#9fd2ff' : '#ffffff' });
    } else if (e.k === 'kill') {
      const v = this.m.agents[e.v];
      if (near(v.x, v.y, 20)) {
        this.deaths.push({ x: v.x, y: v.y, ang: v.face, o: v === p ? this.you : OUTFITS[Math.max(0, v.tier)], t });
        if (this.deaths.length > 24) this.deaths.shift();
        this.puff(v.x, v.y, this.low ? 3 : 6, this.dustColor(), 2.2, 0.6, 0.8);
      }
    } else if (e.k === 'strike') {
      this.bolts.push({ x: e.x, y: e.y, t, seed: Math.floor(Math.random() * 1e9) });
      this.scorches.push({ x: e.x, y: e.y, t });
      if (this.scorches.length > 40) this.scorches.shift();
      if (near(e.x, e.y)) {
        this.part('ring', e.x, e.y, 0, 0, 0.6, STRIKE_R, 'rgba(255,240,200,0.8)');
        this.puff(e.x, e.y, this.low ? 4 : 10, 'rgba(70,60,55,0.6)', 5, 1, 1.1);
      }
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (p.stage === 'ground') this.addShake(d < 15 ? 0.6 : d < 45 ? 0.25 : 0);
    } else if (e.k === 'trap') {
      this.snaps.push({ x: e.x, y: e.y, t });
      if (e.v === p.id) this.addShake(0.45);
    } else if (e.k === 'boom') {
      if (near(e.x, e.y, 30)) {
        this.part('ring', e.x, e.y, 0, 0, 0.45, NADE.blast, 'rgba(255,235,190,0.9)');
        for (let i = 0; i < (this.low ? 6 : 14); i++) {
          const an = Math.random() * Math.PI * 2;
          const v = 3 + Math.random() * 6;
          this.part('smoke', e.x, e.y, Math.cos(an) * v, Math.sin(an) * v, 0.35 + Math.random() * 0.3, 0.9 + Math.random() * 0.8, Math.random() < 0.5 ? 'rgba(255,170,60,0.9)' : 'rgba(255,230,120,0.85)');
        }
        this.puff(e.x, e.y, this.low ? 5 : 10, 'rgba(60,55,50,0.7)', 3.5, 1.3, 1.6);
        for (let i = 0; i < (this.low ? 4 : 10); i++) {
          const an = Math.random() * Math.PI * 2;
          this.part('chip', e.x, e.y, Math.cos(an) * (8 + Math.random() * 8), Math.sin(an) * (8 + Math.random() * 8), 0.7, 0.16, '#4a4036', 14);
        }
        this.scorches.push({ x: e.x, y: e.y, t });
      }
      const d = Math.hypot(e.x - this.camX, e.y - this.camY);
      this.addShake(d < 12 ? 0.8 : d < 35 ? 0.35 : d < 70 ? 0.12 : 0);
    } else if (e.k === 'smoke') {
      if (near(e.x, e.y, 20)) this.puff(e.x, e.y, this.low ? 4 : 8, 'rgba(230,232,236,0.8)', 4, 1.6, 1.4);
    } else if (e.k === 'chute') {
      this.chuteAt.set(e.a, t);
    } else if (e.k === 'land') {
      const q = this.m.agents[e.a];
      if (Math.abs(q.x - this.camX) < 200 && Math.abs(q.y - this.camY) < 200) {
        this.landings.push({ x: q.x, y: q.y, t, ang: q.face, color: q === p ? (this.you.chuteColors?.[0] ?? this.you.body) : OUTFITS[Math.max(0, q.tier)].body, size: q === p ? 3 : 2.6 });
        if (this.landings.length > 30) this.landings.shift();
        this.puff(q.x, q.y, this.low ? 3 : 7, this.dustColor(), 3, 0.7, 0.9);
      }
      if (q === p) this.addShake(0.22);
    }
  }

  // ---------------------------------------------------------------- terrain

  private chunk(cx: number, cy: number, allowBake: boolean): HTMLCanvasElement | null {
    const key = `${cx},${cy}`;
    const hit = this.chunks.get(key);
    if (hit) {
      hit.used = this.frameNo;
      return hit.c;
    }
    if (!allowBake) return null;
    const res = this.chunkRes;
    const [c, ctx] = makeCanvas(CHUNK * res, CHUNK * res);
    const x0 = cx * CHUNK;
    const y0 = cy * CHUNK;
    ctx.setTransform(res, 0, 0, res, -x0 * res, -y0 * res);
    paintGround(ctx, this.w, this.pal, x0, y0, x0 + CHUNK, y0 + CHUNK, true);
    this.chunks.set(key, { c, used: this.frameNo });
    if (this.chunks.size > MAX_CHUNKS) {
      let oldK = '';
      let oldU = Infinity;
      for (const [k, v] of this.chunks)
        if (v.used < oldU) {
          oldU = v.used;
          oldK = k;
        }
      this.chunks.delete(oldK);
    }
    return c;
  }

  /** Bakes a few chunks ahead of time (call while falling). */
  prewarm(x: number, y: number, radius: number, max: number): void {
    if (this.chunks.size >= MAX_CHUNKS - 6) return;
    let n = 0;
    const r = Math.ceil(radius / CHUNK);
    const gx = Math.floor(x / CHUNK);
    const gy = Math.floor(y / CHUNK);
    for (let d = 0; d <= r && n < max; d++)
      for (let j = gy - d; j <= gy + d && n < max; j++)
        for (let i = gx - d; i <= gx + d && n < max; i++) {
          if (Math.max(Math.abs(i - gx), Math.abs(j - gy)) !== d) continue;
          if (this.chunks.has(`${i},${j}`)) continue;
          this.chunk(i, j, true);
          n++;
        }
  }

  /** Jump the camera straight to where it should be (after fast-forwarding). */
  snap(): void {
    this.snapNext = true;
  }

  /** How far this frame sits between the last two game updates (0..1). */
  private al = 1;

  private ialt(q: Agent): number {
    return Math.max(0, q.palt + (q.alt - q.palt) * this.al);
  }

  private iface(q: Agent): number {
    const d = q.face - q.pface;
    return q.pface + Math.atan2(Math.sin(d), Math.cos(d)) * this.al;
  }

  private viewTarget(): number {
    const m = this.m;
    const p = m.player;
    if (this.victoryAt !== null) return GROUND_VIEW * 0.62;
    if (this.focus >= 0) return GROUND_VIEW * 1.15;
    if (p.stage === 'plane') return PLANE_VIEW;
    if (p.stage === 'fall' || p.stage === 'chute') {
      const k = clamp(this.ialt(p) / PLANE_ALT, 0, 1);
      return GROUND_VIEW + (PLANE_VIEW * 0.75 - GROUND_VIEW) * Math.pow(k, 1.4);
    }
    if (!p.alive) return GROUND_VIEW * 1.1;
    const wpn = m.weapon(p);
    if (wpn === 'sniper') return GROUND_VIEW * 1.35;
    if (wpn === 'rifle') return GROUND_VIEW * 1.12;
    return GROUND_VIEW;
  }

  /** Advances walk cycles; footsteps kick up dust, splash water and leave prints. */
  private animate(q: Agent, x: number, y: number, dt: number): Anim {
    let an = this.anim.get(q.id);
    if (!an) {
      an = { phase: 0, lx: x, ly: y, move: 0, ang: q.face };
      this.anim.set(q.id, an);
    }
    const dx = x - an.lx;
    const dy = y - an.ly;
    const d = Math.hypot(dx, dy);
    an.lx = x;
    an.ly = y;
    if (d > 3) return an; // teleport (landing): skip
    const speed = dt > 0 ? d / dt : 0;
    const target = clamp(speed / 6.5, 0, 1.2);
    an.move += (target - an.move) * Math.min(1, dt * 10);
    if (d > 0.01) an.ang = Math.atan2(dy, dx);
    const before = Math.floor(an.phase / Math.PI);
    an.phase += (d / STRIDE) * Math.PI * 2;
    if (Math.floor(an.phase / Math.PI) !== before && an.move > 0.25) {
      const side = Math.floor(an.phase / Math.PI) % 2 === 0 ? 1 : -1;
      const fx = x + Math.cos(an.ang + Math.PI / 2) * side * 0.4;
      const fy = y + Math.sin(an.ang + Math.PI / 2) * side * 0.4;
      const surface = q.bush >= 0 ? 'bush' : this.surfaceAt(x, y);
      if (surface === 'bush') {
        // Leaves shake; no dust.
      } else if (surface === 'water') {
        this.part('ring', fx, fy, 0, 0, 0.7, 1.4, 'rgba(220,240,255,0.7)');
        if (!this.low) for (let i = 0; i < 3; i++) this.part('drop', fx, fy, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, 0.35, 0.12, 'rgba(220,240,255,0.85)');
      } else {
        const loose = surface === 'sand' || surface === 'snow' || surface === 'ash';
        if (an.move > 0.6 || loose) this.puff(fx, fy, this.low ? 1 : loose ? 2 : 1, this.dustColor(), 0.7, loose ? 0.2 : 0.14, 0.45);
        if (!this.low && (surface === 'snow' || surface === 'sand')) {
          this.prints.push({ x: fx, y: fy, ang: an.ang, t: this.now });
          if (this.prints.length > 240) this.prints.shift();
        }
      }
      // Heard from wherever the camera is: you, or whoever you're watching.
      const ear = this.focus >= 0 ? this.m.agents[this.focus] : this.m.player;
      const dist = Math.hypot(x - ear.x, y - ear.y);
      if (this.onStep && (q === ear || dist < 22)) this.onStep(q, surface, dist);
    }
    return an;
  }

  // ---------------------------------------------------------------- frame

  /** Draws one frame. `a` blends between the previous and current tick (0–1). */
  frame(a: number, now: number, ov: Overlay): void {
    this.now = now;
    this.frameNo++;
    const m = this.m;
    const p = m.player;
    const ctx = this.ctx;
    // The game updates 30 times a second; everything that moves is drawn part-way between its
    // last two updates (and timed effects at the matching moment), or it would jump in steps.
    this.al = clamp(a, 0, 1);
    const rt = Math.max(0, m.t - DT * (1 - this.al));
    const lerp = (q: Agent): [number, number] => [q.px + (q.x - q.px) * a, q.py + (q.y - q.py) * a];
    const altOf = (q: Agent): number => this.ialt(q);
    // After you fall, the camera follows whoever it's watching.
    const fa = this.focus >= 0 ? m.agents[this.focus] : p;
    const [px, py] = lerp(fa);

    // Camera, with a little shake when things get rough.
    const target = this.viewTarget();
    const dt = clamp(now - this.lastNow, 0, 0.1);
    this.lastNow = now;
    const ease = 1 - Math.exp(-dt * (p.stage === 'ground' ? 5 : 7));
    const snapping = this.snapNext;
    this.view += (target - this.view) * (snapping ? 1 : ease);
    this.snapNext = false;
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.scale;
    const shk = this.shakeOn ? this.trauma * this.trauma * 11 : 0;
    if (this.focus !== this.focusWas) {
      this.focusWas = this.focus;
      this.panFrom = snapping ? null : [this.camX, this.camY];
      this.panT = now;
    }
    let cx = px;
    let cy = py;
    if (this.panFrom) {
      const k = clamp((now - this.panT) / 0.9, 0, 1);
      const e = k * k * (3 - 2 * k);
      cx = this.panFrom[0] + (px - this.panFrom[0]) * e;
      cy = this.panFrom[1] + (py - this.panFrom[1]) * e;
      if (k >= 1) this.panFrom = null;
    }
    this.camX = cx + (shk ? (Math.sin(now * 71) + Math.sin(now * 37)) * 0.5 * shk : 0) / s;
    this.camY = cy + (shk ? (Math.cos(now * 63) + Math.sin(now * 29)) * 0.5 * shk : 0) / s;

    const dpr = this.dpr;
    const W = this.W;
    const H = this.H;
    const x0 = this.camX - W / 2 / s;
    const y0 = this.camY - H / 2 / s;
    const x1 = this.camX + W / 2 / s;
    const y1 = this.camY + H / 2 / s;
    const toWorld = () => ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (W / 2 - this.camX * s), dpr * (H / 2 - this.camY * s));
    const toScreenSpace = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Ground.
    toScreenSpace();
    ctx.fillStyle = this.pal.deep;
    ctx.fillRect(0, 0, W, H);
    toWorld();
    const ws = this.w.size;
    ctx.imageSmoothingEnabled = true;
    const pxPerM = s * dpr;
    ctx.drawImage(pxPerM > 1.2 ? this.backdrop : this.overview, 0, 0, ws, ws);
    const gx0 = Math.max(0, Math.floor(x0 / CHUNK));
    const gy0 = Math.max(0, Math.floor(y0 / CHUNK));
    const gx1 = Math.min(Math.floor(ws / CHUNK), Math.floor(x1 / CHUNK));
    const gy1 = Math.min(Math.floor(ws / CHUNK), Math.floor(y1 / CHUNK));
    const visible = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);
    // Close-up terrain only when zoomed in enough, and never more tiles than the cache holds.
    if (pxPerM > 2.6 && visible <= MAX_CHUNKS - 4) {
      const t0 = performance.now();
      let baked = 0;
      for (let cy = gy0; cy <= gy1; cy++)
        for (let cx = gx0; cx <= gx1; cx++) {
          const can = baked < 3 && performance.now() - t0 < 8;
          const had = this.chunks.has(`${cx},${cy}`);
          const c = this.chunk(cx, cy, can);
          if (!had && c) baked++;
          if (c) ctx.drawImage(c, cx * CHUNK, cy * CHUNK, CHUNK, CHUNK);
        }
      if (pxPerM > 6 && !this.low) {
        const grain = ctx.createPattern(getGrainTile(), 'repeat');
        if (grain) {
          grain.setTransform(new DOMMatrix([0.06, 0, 0, 0.06, 0, 0]));
          ctx.globalAlpha = 0.55;
          ctx.fillStyle = grain;
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
          ctx.globalAlpha = 1;
        }
      }
    }
    const pad = 12;
    const inView = (x: number, y: number, r: number) => x + r > x0 - pad && x - r < x1 + pad && y + r > y0 - pad && y - r < y1 + pad;
    const detail = pxPerM > 2.5;

    // Marks on the ground: lightning scorches and footprints.
    for (const sc of this.scorches) {
      const age = now - sc.t;
      if (age > 25 || !inView(sc.x, sc.y, 5)) continue;
      ctx.fillStyle = `rgba(20,15,10,${0.45 * (1 - age / 25)})`;
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (detail) {
      const pc = this.m.cfg.biome === 'frost' ? '140,160,185' : '120,95,60';
      for (const fp of this.prints) {
        const age = now - fp.t;
        if (age > 10 || !inView(fp.x, fp.y, 1)) continue;
        ctx.fillStyle = `rgba(${pc},${0.35 * (1 - age / 10)})`;
        ctx.beginPath();
        ctx.ellipse(fp.x, fp.y, 0.28, 0.16, fp.ang, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Touchdowns: the canopy settling on the ground.
    for (const ld of this.landings) {
      const age = now - ld.t;
      if (age > 1.2 || !inView(ld.x, ld.y, 6)) continue;
      drawCollapsedChute(ctx, ld.x, ld.y, ld.ang, ld.color, ld.size, age / 1.2);
    }

    // Shadows of buildings, trees and rocks.
    if (detail) {
      ctx.fillStyle = 'rgba(0,0,0,0.26)';
      for (const b of this.w.buildings) if (b.x1 > x0 - pad && b.x0 < x1 + pad && b.y1 > y0 - pad && b.y0 < y1 + pad) drawBuildingShadow(ctx, b);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      for (const t of this.w.trees) {
        if (!inView(t.x, t.y, t.r + 4)) continue;
        ctx.beginPath();
        ctx.ellipse(t.x + t.r * SUN.x * 0.9, t.y + t.r * SUN.y * 0.9, t.r * 0.95, t.r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const r of this.w.rocks) {
        if (!inView(r.x, r.y, r.r + 2)) continue;
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fill(rockPath(r.x + r.r * 0.35, r.y + r.r * 0.45, r.r));
        const g = ctx.createLinearGradient(r.x - r.r, r.y - r.r, r.x + r.r, r.y + r.r);
        g.addColorStop(0, this.pal.rockLight);
        g.addColorStop(1, this.pal.rock);
        ctx.fillStyle = g;
        ctx.fill(rockPath(r.x, r.y, r.r));
      }
    }

    // Loot: items glow on the ground; fallen players leave a crate.
    if (detail) {
      for (const l of m.loot) {
        if (l.taken || !inView(l.x, l.y, 2)) continue;
        if (l.item === 'drop') continue;
        if (l.item === 'crate') {
          drawLootCrate(ctx, l.x, l.y, 1.9, 'death');
          continue;
        }
        const bob = Math.sin(now * 3 + l.id) * 0.08;
        const size = 2.3;
        if (l.id === this.glowLoot) {
          // Boot camp: this one glows so you can't miss it.
          const k = 0.5 + 0.5 * Math.sin(now * 5);
          const g = ctx.createRadialGradient(l.x, l.y, 0.2, l.x, l.y, 2.6 + k * 0.6);
          g.addColorStop(0, 'rgba(255,230,120,0.85)');
          g.addColorStop(1, 'rgba(255,230,120,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(l.x, l.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(255,215,80,${0.6 + 0.4 * k})`;
          ctx.lineWidth = 0.18;
          ctx.beginPath();
          ctx.arc(l.x, l.y, 1.8 + k * 0.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.drawImage(lootSprite(l.item, 64), l.x - size / 2, l.y - size / 2 + bob, size, size);
      }
      // Redditors' flags where they fell today, and yesterday's champion on a pedestal.
      for (const fl of this.flags) {
        if (!inView(fl.f.x, fl.f.y, 4)) continue;
        drawFlag(ctx, fl.f.x, fl.f.y, 2.6, fl.f.won ? '#ffc83d' : fl.o.body, now, fl.f.won);
      }
      const st = this.statue;
      if (st && inView(st.x, st.y, 6)) drawStatue(ctx, st.x, st.y, st.o, now);
    }

    // Traps: you can spot one when you are close.
    if (detail && p.stage === 'ground') {
      const seeAll = m.t < p.radarEnd;
      for (const tr of m.traps) {
        if (tr.used || !inView(tr.x, tr.y, 2)) continue;
        const d = Math.hypot(tr.x - px, tr.y - py);
        const mine = tr.ownerId === p.id;
        const vis = mine || seeAll ? 1 : d < 9 ? 1 - d / 9 : 0;
        if (vis <= 0.02) continue;
        ctx.globalAlpha = 0.25 + vis * 0.75;
        drawTrap(ctx, tr.x, tr.y, mine ? '#ffb020' : '#c9c9c9');
        ctx.globalAlpha = 1;
      }
      for (const sn of this.snaps) {
        const age = now - sn.t;
        if (age > 0.8) continue;
        ctx.strokeStyle = `rgba(255,255,255,${1 - age / 0.8})`;
        ctx.lineWidth = 0.2;
        ctx.beginPath();
        ctx.arc(sn.x, sn.y, TRAP_R + age * 4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Lightning warnings on the ground.
    for (const st of m.strikes) {
      if (st.done || !inView(st.x, st.y, STRIKE_R)) continue;
      const k = clamp((rt - st.t0) / (st.t1 - st.t0), 0, 1);
      ctx.fillStyle = `rgba(255,70,50,${0.1 + k * 0.25})`;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(255,${120 - k * 80},80,${0.7 + 0.3 * Math.sin(now * 30)})`;
      ctx.lineWidth = 0.25;
      ctx.stroke();
      ctx.fillStyle = `rgba(255,220,200,${0.5 * k})`;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r * k, 0, Math.PI * 2);
      ctx.fill();
    }

    // Particles on the ground: dust, splashes, casings and chips (under people).
    this.stepParts(dt);
    this.drawParts(true, inView);

    // People who just fell.
    for (const dd of this.deaths) {
      const age = now - dd.t;
      if (age > 1.8 || !inView(dd.x, dd.y, 4)) continue;
      drawFallen(ctx, dd.x, dd.y, dd.ang, dd.o, age / 1.8);
    }

    // People on the ground, walking, shooting, breathing.
    const outfit = (q: Agent) => (q === p ? this.you : OUTFITS[Math.max(0, q.tier)]);
    const rustle = new Map<number, number>();
    const vt = this.victoryAt !== null ? now - this.victoryAt : -1;
    for (const q of m.agents) {
      if (!q.alive || q.stage !== 'ground') continue;
      const [qx, qy] = q === p ? [px, py] : lerp(q);
      if (!inView(qx, qy, 3)) {
        this.anim.delete(q.id);
        continue;
      }
      const an = this.animate(q, qx, qy, dt);
      const hf = this.hurtFlash.get(q.id);
      const hurt = hf !== undefined && now - hf < 0.15 ? 0.6 : 0;
      const sinceShot = m.t - q.shotT;
      const flash = sinceShot < 0.06;
      const kick = sinceShot < 0.12 ? 1 - sinceShot / 0.12 : 0;
      if (q === p) {
        ctx.strokeStyle = 'rgba(255,176,32,0.8)';
        ctx.lineWidth = 0.18;
        ctx.beginPath();
        ctx.arc(qx, qy, 1.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (q.bush >= 0) rustle.set(q.bush, Math.max(rustle.get(q.bush) ?? 0, an.move));
      const cheer = q === p && vt >= 0;
      const spin = cheer ? Math.PI * 4 * (1 - Math.pow(1 - Math.min(1, vt / 1.4), 3)) : 0;
      const bounce = cheer ? Math.abs(Math.sin(vt * 7)) * Math.max(0, 1 - vt / 2.5) : 0;
      if (q.id === this.focus) {
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 0.16;
        ctx.beginPath();
        ctx.arc(qx, qy, 1.7, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawSoldier(ctx, qx, qy, this.iface(q), outfit(q), m.weapon(q), flash, hurt, { walk: an.phase, move: an.move, moveAng: an.ang, kick, t: now + q.id, crouch: q.crouch, spin, bounce });
      if (q.healKind) {
        ctx.strokeStyle = '#5dff8a';
        ctx.lineWidth = 0.22;
        ctx.beginPath();
        const k = 1 - (q.healEnd - rt) / (q.healKind === 'medkit' ? 5 : 2.5);
        ctx.arc(qx, qy, 1.9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(k, 0, 1));
        ctx.stroke();
      }
      if (m.t < q.rootEnd) drawTrap(ctx, qx, qy + 0.5, '#d9d9d9');
    }

    // Bushes cover whoever is inside; yours turns see-through so you can see yourself.
    if (detail) {
      for (let i = 0; i < this.w.bushes.length; i++) {
        const b = this.w.bushes[i];
        if (!inView(b.x, b.y, b.r + 1)) continue;
        const mine = fa.alive && fa.stage === 'ground' && fa.bush === i;
        const shake = rustle.get(i) ?? 0;
        const wob = shake > 0.05 ? Math.sin(now * 23 + i) * 0.14 * shake : 0;
        const size = b.r * 2.35;
        ctx.save();
        ctx.translate(b.x + wob, b.y);
        ctx.rotate(wob * 0.3);
        ctx.globalAlpha = mine ? 0.55 : 0.97;
        ctx.drawImage(bushSprite(this.pal, b.v), -size / 2, -size / 2, size, size);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    // Grenades flying and on the ground.
    for (const n of m.nades) {
      if (n.done || !inView(n.x1, n.y1, 30)) continue;
      const fl = clamp((rt - n.t0) / Math.max(0.01, n.tLand - n.t0), 0, 1);
      const gx = n.x0 + (n.x1 - n.x0) * fl;
      const gy = n.y0 + (n.y1 - n.y0) * fl;
      const h = fl < 1 ? 4 * (1.2 + Math.hypot(n.x1 - n.x0, n.y1 - n.y0) * 0.1) * fl * (1 - fl) : 0;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(gx + h * 0.15, gy + h * 0.2, 0.3, 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      if (fl >= 1 && n.kind === 'frag') {
        // A warning ring so people can get away: it tightens and pulses faster as the fuse runs out.
        const left = clamp((n.tBoom - rt) / NADE.fuse, 0, 1);
        const pulse = 0.5 + 0.5 * Math.sin(now * (14 + (1 - left) * 16));
        ctx.fillStyle = `rgba(255,110,40,${0.1 + 0.12 * pulse})`;
        ctx.strokeStyle = `rgba(255,90,40,${0.65 + 0.3 * pulse})`;
        ctx.lineWidth = 0.28;
        ctx.beginPath();
        ctx.arc(n.x1, n.y1, NADE.blast * (1 - left * 0.12), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      drawGrenade(ctx, gx, gy - h, n.kind, 0.85 * (1 + h * 0.06), fl >= 1 && n.kind === 'frag' && Math.sin(now * 20) > 0);
    }

    // Smoke and sparks float above people.
    this.drawParts(false, inView);

    // Roofs.
    for (const b of this.w.buildings) if (b.x1 > x0 - pad && b.x0 < x1 + pad && b.y1 > y0 - pad && b.y0 < y1 + pad) drawRoof(ctx, b, this.pal);

    // Tree canopies (see-through right where you stand).
    if (detail) {
      for (const t of this.w.trees) {
        if (!inView(t.x, t.y, t.r + 2)) continue;
        const d = Math.hypot(t.x - px, t.y - py);
        ctx.globalAlpha = p.stage === 'ground' && d < t.r + 1.2 ? 0.42 : 0.97;
        const size = t.r * 2.3;
        ctx.drawImage(treeSprite(this.pal, t.v), t.x - size / 2, t.y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    }

    // Smoke clouds.
    for (let i = 0; i < m.smokes.length; i++) {
      const sm = m.smokes[i];
      if (rt >= sm.t1 || rt < sm.t0 || !inView(sm.x, sm.y, sm.r + 4)) continue;
      const k = Math.min(1, (rt - sm.t0) / 1.5) * Math.min(1, (sm.t1 - rt) / 2);
      const R = mulberry32(i * 977 + 3);
      for (let j = 0; j < (this.low ? 9 : 16); j++) {
        const an = R() * Math.PI * 2 + now * 0.05 * (R() - 0.5);
        const dd = Math.sqrt(R()) * sm.r * 0.75 * k;
        const rr = (2.4 + R() * 2) * (0.5 + k * 0.5);
        ctx.fillStyle = `rgba(${215 + Math.floor(R() * 20)},${218 + Math.floor(R() * 20)},${222 + Math.floor(R() * 15)},${0.42 * k})`;
        ctx.beginPath();
        ctx.arc(sm.x + Math.cos(an) * dd, sm.y + Math.sin(an) * dd, rr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Labels, health bars and the aim-assist reticle over bots near you; names on crates.
    if (detail && p.stage === 'ground') {
      const tgt = m.target >= 0 ? m.agents[m.target] : null;
      ctx.textAlign = 'center';
      for (const q of m.agents) {
        if (!q.alive || q.stage !== 'ground' || q === p) continue;
        const [qx, qy] = lerp(q);
        if (!inView(qx, qy, 3)) continue;
        const recent = m.t - q.hurtT < 3 && q.hurtBy === p.id;
        if (recent || q === tgt) {
          const w = 2.6;
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(qx - w / 2, qy - 2.4, w, 0.35);
          ctx.fillStyle = q.hp > 50 ? '#5dff8a' : q.hp > 25 ? '#ffd23f' : '#ff5a5a';
          ctx.fillRect(qx - w / 2, qy - 2.4, (w * q.hp) / 100, 0.35);
          if (q.armor > 0) {
            ctx.fillStyle = '#7fb2ff';
            ctx.fillRect(qx - w / 2, qy - 2.0, (w * q.armor) / 80, 0.18);
          }
        }
        if (q === tgt) {
          ctx.strokeStyle = 'rgba(255,80,80,0.95)';
          ctx.lineWidth = 0.14;
          const r = 1.7;
          for (let i = 0; i < 4; i++) {
            const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
            ctx.beginPath();
            ctx.arc(qx, qy, r, an - 0.35, an + 0.35);
            ctx.stroke();
          }
        }
        if (q.tier === 3 && Math.hypot(qx - px, qy - py) < 30) {
          ctx.font = `700 ${1.1}px system-ui, sans-serif`;
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillText(`★ ${q.name}`, qx + 0.06, qy - 2.85 + 0.06);
          ctx.fillStyle = '#ff9a9a';
          ctx.fillText(`★ ${q.name}`, qx, qy - 2.85);
        }
      }
      // Names over the champion's statue, flags and crates, nearest first, skipping any that would overlap.
      const boxes: [number, number, number, number][] = [];
      const label = (text: string, x: number, y: number, size: number, color: string, alpha: number): boolean => {
        ctx.font = `800 ${size}px system-ui, sans-serif`;
        const half = ctx.measureText(text).width / 2 + 0.2;
        const box: [number, number, number, number] = [x - half, y - size, x + half, y + 0.25];
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
        boxes.push(box);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillText(text, x + 0.06, y + 0.06);
        ctx.fillStyle = color;
        ctx.fillText(text, x, y);
        ctx.globalAlpha = 1;
        return true;
      };
      const st = this.statue;
      if (st && p.alive && this.victoryAt === null) {
        const d = Math.hypot(st.x - px, st.y - py);
        if (d < 40 && inView(st.x, st.y, 6)) {
          const a = d < 28 ? 1 : (40 - d) / 12;
          label(`u/${st.u}`, st.x, st.y - 5.2, 1.3, '#ffd84d', a);
          label(`Champion of Island #${st.no} · ${st.kills} kills`, st.x, st.y + 4.3, 0.95, '#f3ecd2', a);
        }
      }
      if (p.alive && this.victoryAt === null) {
        const fl = this.flags
          .map((x) => ({ x, d: Math.hypot(x.f.x - px, x.f.y - py) }))
          .filter((x) => x.d < 16 && inView(x.x.f.x, x.x.f.y, 4))
          .sort((a, b) => a.d - b.d);
        for (const { x, d } of fl) {
          const f = x.f;
          const how = f.won ? '👑 won here' : `#${f.place}${f.by ? ` · ${f.bt === 3 ? '★ ' : ''}${f.by}` : f.cause === 'storm' ? ' · storm' : f.cause === 'lightning' ? ' · lightning' : f.cause === 'trap' ? ' · trap' : ''}`;
          const who = f.u === p.name ? 'Your best today' : `u/${f.u}`;
          label(`${who} · ${how}`, f.x + 0.9, f.y - 3.05, 0.9, f.won ? '#ffd84d' : '#ffffff', d < 10 ? 1 : (16 - d) / 6);
        }
      }
      // Crate names, nearest first.
      const near: { i: number; d: number }[] = [];
      if (p.alive && this.victoryAt === null) {
        m.loot.forEach((l, i) => {
          if (l.item !== 'crate' || l.taken || !l.owner || !inView(l.x, l.y, 2)) return;
          const d = Math.hypot(l.x - px, l.y - py);
          if (d <= 16) near.push({ i, d });
        });
        near.sort((a, b) => a.d - b.d);
      }
      ctx.font = `800 ${0.95}px system-ui, sans-serif`;
      for (const { i, d } of near) {
        const l = m.loot[i];
        const text = `${l.owner}'s crate`;
        const half = ctx.measureText(text).width / 2 + 0.2;
        const items = d < 7 && l.contents ? l.contents.slice(0, 5) : [];
        const box: [number, number, number, number] = [l.x - half, items.length ? l.y - 3 : l.y - 2.2, l.x + half, l.y - 0.9];
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        boxes.push(box);
        ctx.globalAlpha = d < 10 ? 1 : (16 - d) / 6;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(text, l.x + 0.05, l.y - 1.25 + 0.05);
        ctx.fillStyle = '#f3ecd2';
        ctx.fillText(text, l.x, l.y - 1.25);
        // Close up, show what's inside.
        if (items.length) {
          const size = 1.05;
          const startX = l.x - ((items.length - 1) * size * 1.1) / 2;
          items.forEach((c, k) => ctx.drawImage(lootSprite(c.item, 48), startX + k * size * 1.1 - size / 2, l.y - 2.9, size, size));
        }
        ctx.globalAlpha = 1;
      }
    }

    // Bullets.
    for (const tr of this.tracers) {
      const age = now - tr.t;
      const life = tr.heavy ? 0.25 : 0.1;
      if (age > life) continue;
      const k = 1 - age / life;
      const g = ctx.createLinearGradient(tr.x0, tr.y0, tr.x1, tr.y1);
      const c = tr.mine ? '255,230,140' : '255,200,150';
      g.addColorStop(0, `rgba(${c},0)`);
      g.addColorStop(0.6, `rgba(${c},${0.55 * k})`);
      g.addColorStop(1, `rgba(255,255,240,${0.95 * k})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = tr.heavy ? 0.22 : 0.12;
      ctx.beginPath();
      ctx.moveTo(tr.x0, tr.y0);
      ctx.lineTo(tr.x1, tr.y1);
      ctx.stroke();
    }

    // Supply drops: falling under a parachute, then red smoke.
    for (const l of m.loot) {
      if (l.item !== 'drop' || l.taken) continue;
      const left = l.spawnT - rt;
      if (!inView(l.x, l.y, 30)) continue;
      if (left > 0) {
        const alt = left * 18;
        drawLootCrate(ctx, l.x + alt * 0.05, l.y - alt * 0.12, 1.6 + alt * 0.01, 'supply');
        drawCargoChute(ctx, l.x + alt * 0.05, l.y - alt * 0.12 - 0.5, 3.2 + alt * 0.02, now);
        ctx.strokeStyle = 'rgba(255,80,80,0.6)';
        ctx.lineWidth = 0.2;
        ctx.setLineDash([0.6, 0.6]);
        ctx.beginPath();
        ctx.arc(l.x, l.y, 3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        drawLootCrate(ctx, l.x, l.y, 1.6, 'supply');
        const R = mulberry32(l.id * 31 + 7);
        for (let i = 0; i < (this.low ? 7 : 14); i++) {
          const ph = (now * 0.35 + R()) % 1;
          ctx.fillStyle = `rgba(230,60,60,${0.32 * (1 - ph)})`;
          ctx.beginPath();
          ctx.arc(l.x + ph * 7 + Math.sin(now + i) * 0.6, l.y - ph * 9, 0.8 + ph * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // People in the air, then the plane.
    for (const q of m.agents) {
      if (!q.alive || (q.stage !== 'fall' && q.stage !== 'chute')) continue;
      const [qx, qy] = q === p ? [px, py] : lerp(q);
      const size = q === p ? 3 : 2.6;
      // Closer to the camera looks bigger.
      const qa = altOf(q);
      const scaleUp = 1 + (qa / PLANE_ALT) * 4;
      if (!inView(qx, qy, size * scaleUp * 2)) continue;
      const opened = this.chuteAt.get(q.id);
      const open = opened === undefined ? 1 : clamp((now - opened) / 0.7, 0, 1);
      drawJumper(ctx, qx, qy, this.iface(q), outfit(q), q.stage === 'chute', size * scaleUp, qa, now, open, q.id);
      if (q === p) {
        ctx.strokeStyle = 'rgba(255,176,32,0.9)';
        ctx.lineWidth = 0.25 * scaleUp;
        ctx.beginPath();
        ctx.arc(qx, qy, size * scaleUp * 1.6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (rt < m.cfg.plane.dur + 3) {
      // Past the end of its route the plane flies on, rather than stopping in mid-air.
      const pl = m.cfg.plane;
      const pk = rt / pl.dur;
      const ax = pl.ax + (pl.bx - pl.ax) * pk;
      const ay = pl.ay + (pl.by - pl.ay) * pk;
      const ang = Math.atan2(pl.by - pl.ay, pl.bx - pl.ax);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.scale(3.2, 3.2);
      drawPlane(ctx, 0, 0, ang, now, 22);
      ctx.restore();
      if (p.stage === 'plane') {
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([12, 10]);
        ctx.beginPath();
        ctx.moveTo(pl.ax, pl.ay);
        ctx.lineTo(pl.bx, pl.by);
        ctx.stroke();
        ctx.setLineDash([]);
        // Where you could reach if you jumped now.
        ctx.strokeStyle = 'rgba(255,176,32,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ax, ay, 380, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Falling fast: streaks of air rushing past you.
    if (p.stage === 'fall' && p.alive) {
      toScreenSpace();
      const [cxs, cys] = this.toScreen(px, py);
      const Rw = mulberry32(7);
      ctx.lineCap = 'round';
      for (let i = 0; i < (this.low ? 10 : 22); i++) {
        const an = Rw() * Math.PI * 2;
        const ph = (now * (0.9 + Rw() * 0.6) + Rw()) % 1;
        const r0 = 40 + ph * Math.max(W, H) * 0.6;
        const len = 18 + ph * 60;
        ctx.strokeStyle = `rgba(255,255,255,${0.35 * Math.sin(ph * Math.PI)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cxs + Math.cos(an) * r0, cys + Math.sin(an) * r0);
        ctx.lineTo(cxs + Math.cos(an) * (r0 + len), cys + Math.sin(an) * (r0 + len));
        ctx.stroke();
      }
      toWorld();
    }

    // Floating damage numbers.
    ctx.textAlign = 'center';
    for (const f of this.floaters) {
      const age = now - f.t;
      if (age > 0.7) continue;
      ctx.globalAlpha = 1 - age / 0.7;
      ctx.font = `800 ${1.3}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(f.text, f.x + 0.07, f.y - age * 2.5 + 0.07);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y - age * 2.5);
    }
    ctx.globalAlpha = 1;
    if (this.floaters.length > 40) this.floaters = this.floaters.filter((f) => now - f.t < 0.7);

    // The storm: everything outside the circle is lost in a churning wall of weather.
    const z = zoneAt(m.cfg, rt);
    toScreenSpace();
    const [zx, zy] = this.toScreen(z.x, z.y);
    const zr = z.r * s;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.arc(zx, zy, Math.max(0, zr), 0, Math.PI * 2, true);
    ctx.clip('evenodd');
    ctx.fillStyle = 'rgba(70,40,150,0.42)';
    ctx.fillRect(0, 0, W, H);
    const swirl = this.low ? null : ctx.createPattern(getNoiseTile(), 'repeat');
    if (swirl) {
      // One noise tile spans about 90 m and drifts slowly with the wind.
      const k = (90 * s) / 256;
      swirl.setTransform(new DOMMatrix([k, 0, 0, k, W / 2 - (this.camX - now * 6) * s, H / 2 - (this.camY - now * 2.5) * s]));
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = swirl;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    if (zr > 1) {
      ctx.strokeStyle = 'rgba(160,120,255,0.55)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(zx, zy, zr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const ns = nextShrink(m.cfg, rt);
    if (ns && ns.to.r > 0) {
      const [nx, ny] = this.toScreen(ns.to.x, ns.to.y);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 7]);
      ctx.beginPath();
      ctx.arc(nx, ny, ns.to.r * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Town names while you're high up, with how many bots are heading there.
    const labels = clamp((this.view - 120) / 90, 0, 1);
    if (labels > 0.02) this.drawTownLabels(labels);

    // Your landing marker or waypoint.
    if (this.marker) this.drawMarker(px, py, now);

    // Boot camp: a bouncing green pointer at whatever the step is about.
    if (this.coach && p.alive) {
      const c = this.coach;
      const [cx, cy] = this.toScreen(c.x, c.y);
      if (cx > 24 && cx < W - 24 && cy > 70 && cy < H - 210) {
        const bob = Math.sin(now * 6) * 6;
        const k = 0.5 + 0.5 * Math.sin(now * 4);
        ctx.strokeStyle = `rgba(93,255,138,${0.5 + 0.4 * k})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, 18 + k * 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#5dff8a';
        ctx.strokeStyle = '#0b2a14';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 26 + bob);
        ctx.lineTo(cx - 13, cy - 44 + bob);
        ctx.lineTo(cx + 13, cy - 44 + bob);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        if (c.label) {
          ctx.font = '900 14px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillText(c.label, cx + 1, cy - 51 + bob);
          ctx.fillStyle = '#d6ffe2';
          ctx.fillText(c.label, cx, cy - 52 + bob);
        }
      } else this.edgeArrow(Math.atan2(cy - H / 2, cx - W / 2), 'rgba(93,255,138,0.95)', c.label || null);
    }

    // Aiming a grenade: the arc and where it will land.
    if (this.nadeAim && p.alive && p.stage === 'ground') {
      const na = this.nadeAim;
      const [sx0, sy0] = this.toScreen(px, py);
      const [sx1, sy1] = this.toScreen(na.x, na.y);
      const col = na.kind === 'frag' ? '255,150,70' : '230,235,240';
      ctx.strokeStyle = `rgba(${col},0.9)`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.quadraticCurveTo((sx0 + sx1) / 2, (sy0 + sy1) / 2 - Math.hypot(sx1 - sx0, sy1 - sy0) * 0.35, sx1, sy1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(${col},0.16)`;
      ctx.beginPath();
      ctx.arc(sx1, sy1, (na.kind === 'frag' ? NADE.blast : NADE.smokeR) * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Lightning bolts and the flash.
    let flash = ov.flash;
    for (const b of this.bolts) {
      const age = now - b.t;
      if (age > 0.35) continue;
      const [bx, by] = this.toScreen(b.x, b.y);
      if (bx < -200 || bx > W + 200 || by < -200 || by > H + 200) continue;
      const near = Math.hypot(b.x - px, b.y - py) < 60;
      if (near) flash = Math.max(flash, 0.55 * (1 - age / 0.35));
      const R = mulberry32(b.seed);
      const k = 1 - age / 0.35;
      ctx.strokeStyle = `rgba(220,235,255,${k})`;
      ctx.shadowColor = 'rgba(160,200,255,0.9)';
      ctx.shadowBlur = this.low ? 0 : 18;
      ctx.lineWidth = 3.2 * k + 1;
      ctx.beginPath();
      let x = bx + (R() - 0.5) * 120;
      let y = -20;
      ctx.moveTo(x, y);
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const f = i / steps;
        x += (bx - x) / (steps - i + 1) + (R() - 0.5) * 26 * (1 - f);
        y = -20 + (by + 20) * f;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = `rgba(255,255,255,${0.7 * k})`;
      ctx.beginPath();
      ctx.arc(bx, by, STRIKE_R * s * 0.8 * k, 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.bolts.length > 20) this.bolts = this.bolts.filter((b) => now - b.t < 0.4);

    // Night and fog.
    const tw = m.cfg.twist;
    if (tw === 'night' || tw === 'fog') this.drawWeather(px, py, fa, now);

    // Damage vignette, hit marker, hit directions, joystick.
    toScreenSpace();
    // Low health is yours alone; the storm tint follows whoever the camera is on.
    const hpK = p.alive ? clamp(p.hp / 100, 0, 1) : 1;
    const stormy = fa.alive && fa.stage === 'ground' && fa.inStorm;
    if ((p.alive && p.stage === 'ground' && hpK < 0.35) || stormy) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      const c = stormy ? '90,30,200' : '200,20,30';
      g.addColorStop(0, `rgba(${c},0)`);
      g.addColorStop(1, `rgba(${c},${stormy ? 0.45 : 0.35 + (0.35 - hpK) * 0.8})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    for (const h of ov.hits) {
      const age = now - h.t;
      if (age > 1) continue;
      ctx.strokeStyle = `rgba(255,50,50,${0.85 * (1 - age)})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, Math.min(W, H) * 0.22, h.ang - 0.3, h.ang + 0.3);
      ctx.stroke();
    }
    const hm = now - ov.hitMarker.t;
    if (hm < 0.18 && m.target >= 0) {
      const tq = m.agents[m.target];
      const [hx, hy] = this.toScreen(tq.x, tq.y);
      ctx.strokeStyle = ov.hitMarker.kill ? '#ff4040' : '#ffffff';
      ctx.lineWidth = 2.5;
      const r1 = 6;
      const r2 = 13;
      ctx.beginPath();
      for (const [dx, dy] of [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ]) {
        ctx.moveTo(hx + dx * r1, hy + dy * r1);
        ctx.lineTo(hx + dx * r2, hy + dy * r2);
      }
      ctx.stroke();
    }
    if (flash > 0.01) {
      ctx.fillStyle = `rgba(235,240,255,${flash})`;
      ctx.fillRect(0, 0, W, H);
    }
    // Arrows to threats off screen.
    if (p.stage === 'ground' && p.alive) {
      for (const q of m.agents) {
        if (!q.alive || q === p || q.stage !== 'ground' || !q.brain) continue;
        const onMe = q.brain.tgt === p.id && m.t - q.brain.lastSeen < 1.5;
        if (!onMe) continue;
        const [qx, qy] = this.toScreen(q.x, q.y);
        if (qx > 20 && qx < W - 20 && qy > 70 && qy < H - 20) continue;
        this.edgeArrow(Math.atan2(qy - H / 2, qx - W / 2), 'rgba(255,60,60,0.95)', null);
      }
    }
    // Inside smoke you can barely see.
    if (fa.alive && fa.stage === 'ground' && m.inSmoke(fa.x, fa.y)) {
      ctx.fillStyle = 'rgba(215,220,226,0.55)';
      ctx.fillRect(0, 0, W, H);
    }
    // The final few: the edges pulse with your heartbeat.
    if (this.tension > 0 && p.alive) {
      const period = this.tension >= 2 ? 0.62 : 0.85;
      const pulse = Math.exp(-((now % period) / 0.11));
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(200,20,40,0)');
      g.addColorStop(1, `rgba(200,20,40,${0.12 * this.tension * pulse})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    // Confetti when you win.
    if (this.confetti.length) {
      for (const c of this.confetti) {
        c.vy += 260 * dt;
        c.vx *= 1 - dt * 0.6;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.rot += c.vr * dt;
        if (c.y > H + 30) continue;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.rot);
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h * Math.abs(Math.cos(c.rot * 1.7)));
        ctx.restore();
      }
      if (this.frameNo % 60 === 0) this.confetti = this.confetti.filter((c) => c.y < H + 30);
    }
    const js = ov.joystick;
    if (js.active) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(js.ox, js.oy, STICK_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const dx = js.x - js.ox;
      const dy = js.y - js.oy;
      const d = Math.hypot(dx, dy);
      const k = d > STICK_R ? STICK_R / d : 1;
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.arc(js.ox + dx * k, js.oy + dy * k, 24, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private stepParts(dt: number): void {
    for (const pt of this.parts) {
      pt.age += dt;
      if (pt.age >= pt.life) continue;
      const drag = pt.kind === 'casing' || pt.kind === 'chip' ? 5 : 2.5;
      pt.vx *= Math.max(0, 1 - drag * dt);
      pt.vy *= Math.max(0, 1 - drag * dt);
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.rot += pt.vr * dt * (1 - pt.age / pt.life);
    }
    if (this.frameNo % 30 === 0) this.parts = this.parts.filter((pt) => pt.age < pt.life);
  }

  /** Draws particles: the ground layer (under people) or the air layer (smoke and sparks). */
  private drawParts(ground: boolean, inView: (x: number, y: number, r: number) => boolean): void {
    const ctx = this.ctx;
    for (const pt of this.parts) {
      if (pt.age >= pt.life) continue;
      const air = pt.kind === 'smoke' || pt.kind === 'spark';
      if (air === ground || !inView(pt.x, pt.y, 2)) continue;
      const k = pt.age / pt.life;
      if (pt.kind === 'casing' || pt.kind === 'chip') {
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.rot);
        ctx.globalAlpha = k > 0.75 ? (1 - k) * 4 : 1;
        ctx.fillStyle = pt.color;
        ctx.fillRect(-pt.size, -pt.size * 0.45, pt.size * 2, pt.size * 0.9);
        ctx.restore();
      } else if (pt.kind === 'ring') {
        ctx.strokeStyle = pt.color.replace(/[\d.]+\)$/, `${(1 - k) * 0.8})`);
        ctx.lineWidth = 0.18;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (0.3 + k), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const grow = pt.kind === 'dust' || pt.kind === 'smoke' ? 1 + k * 1.4 : 1;
        ctx.globalAlpha = 1 - k;
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * grow, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** An arrow at the edge of the screen pointing at something off screen. */
  private edgeArrow(ang: number, color: string, text: string | null): void {
    const ctx = this.ctx;
    const W = this.W;
    const H = this.H;
    // Keep arrows inside the play area, clear of the top bar and the buttons at the bottom.
    const top = 150;
    const bottom = H - 200;
    const cy = (top + bottom) / 2;
    const rx = W / 2 - 28;
    const ry = Math.max(40, (bottom - top) / 2);
    const t2 = Math.min(Math.abs(rx / Math.cos(ang)), Math.abs(ry / Math.sin(ang)));
    const ex = W / 2 + Math.cos(ang) * t2;
    const ey = cy + Math.sin(ang) * t2;
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(-6, -9);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-6, 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    if (text) {
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      const tx = ex - Math.cos(ang) * 22;
      const ty = ey - Math.sin(ang) * 22 + 4;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillText(text, tx + 1, ty + 1);
      ctx.fillStyle = '#ffd27a';
      ctx.fillText(text, tx, ty);
    }
  }

  private drawTownLabels(alpha: number): void {
    const ctx = this.ctx;
    const towns = this.w.towns;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < towns.length; i++) {
      const t = towns[i];
      const [sx, sy] = this.toScreen(t.x, t.y);
      if (sx < -80 || sx > this.W + 80 || sy < -30 || sy > this.H + 30) continue;
      const n = this.heat[i] ?? 0;
      const tag = n >= 10 ? `🔥 ${n} bots` : n <= 3 ? '🌿 quiet' : `${n} bots`;
      ctx.font = '900 12.5px system-ui, sans-serif';
      const w1 = ctx.measureText(t.name).width;
      ctx.font = '800 11px system-ui, sans-serif';
      const w2 = ctx.measureText(tag).width;
      const w = Math.max(w1, w2) + 16;
      ctx.fillStyle = 'rgba(10,13,34,0.72)';
      ctx.beginPath();
      ctx.roundRect(sx - w / 2, sy - 17, w, 34, 9);
      ctx.fill();
      ctx.strokeStyle = n >= 10 ? 'rgba(255,110,80,0.8)' : n <= 3 ? 'rgba(90,220,140,0.7)' : 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.font = '900 12.5px system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(t.name, sx, sy - 6);
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.fillStyle = n >= 10 ? '#ff9a7a' : n <= 3 ? '#8ff0b0' : '#cfd6ff';
      ctx.fillText(tag, sx, sy + 8);
    }
    ctx.restore();
  }

  private drawMarker(px: number, py: number, now: number): void {
    const mk = this.marker;
    if (!mk) return;
    const ctx = this.ctx;
    const p = this.m.player;
    const [mx, my] = this.toScreen(mk.x, mk.y);
    const [sx, sy] = this.toScreen(px, py);
    const dist = Math.hypot(mk.x - px, mk.y - py);
    const W = this.W;
    const H = this.H;
    const onScreen = mx > 10 && mx < W - 10 && my > 10 && my < H - 10;
    if (p.stage !== 'ground') {
      // A dashed guide from you to the marker.
      ctx.strokeStyle = 'rgba(255,176,32,0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -now * 30;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(mx, my);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }
    if (onScreen) {
      const pulse = 10 + Math.sin(now * 4) * 3;
      ctx.strokeStyle = 'rgba(255,176,32,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, my, pulse, 0, Math.PI * 2);
      ctx.stroke();
      drawPin(ctx, mx, my, 22, '#ffb020');
      if (dist > 15) {
        ctx.font = '800 12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(`${Math.round(dist)} m`, mx + 1, my + 17);
        ctx.fillStyle = '#ffe2a6';
        ctx.fillText(`${Math.round(dist)} m`, mx, my + 16);
      }
    } else this.edgeArrow(Math.atan2(my - H / 2, mx - W / 2), 'rgba(255,176,32,0.95)', `${Math.round(dist)} m`);
  }

  private drawWeather(px: number, py: number, p: Agent, now: number): void {
    const W = this.W;
    const H = this.H;
    const dpr = this.low ? 0.5 : this.dpr;
    if (!this.light || this.light.width !== Math.round(W * dpr) || this.light.height !== Math.round(H * dpr)) this.light = makeCanvas(W * dpr, H * dpr)[0];
    const lc = this.light.getContext('2d');
    if (!lc) return;
    const s = this.scale;
    const m = this.m;
    const night = m.cfg.twist === 'night';
    lc.setTransform(dpr, 0, 0, dpr, 0, 0);
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, W, H);
    lc.fillStyle = night ? 'rgba(4,8,22,0.86)' : 'rgba(205,212,218,0.9)';
    lc.fillRect(0, 0, W, H);
    lc.globalCompositeOperation = 'destination-out';
    const [sx, sy] = this.toScreen(px, py);
    const hole = (x: number, y: number, r: number, strength: number) => {
      const g = lc.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(0,0,0,${strength})`);
      g.addColorStop(0.55, `rgba(0,0,0,${strength * 0.8})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lc.fillStyle = g;
      lc.beginPath();
      lc.arc(x, y, r, 0, Math.PI * 2);
      lc.fill();
    };
    if (night) {
      hole(sx, sy, 11 * s, 1);
      if (p.stage === 'ground') {
        // Flashlight cone.
        const a = p.face;
        const len = 34 * s;
        const g = lc.createRadialGradient(sx, sy, 0, sx, sy, len);
        g.addColorStop(0, 'rgba(0,0,0,0.95)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        lc.fillStyle = g;
        lc.beginPath();
        lc.moveTo(sx, sy);
        lc.arc(sx, sy, len, a - 0.42, a + 0.42);
        lc.closePath();
        lc.fill();
      } else hole(sx, sy, 120 * s, 0.9);
      for (const q of m.agents) {
        if (!q.alive || q.stage !== 'ground' || m.t - q.shotT > 0.08) continue;
        const [qx, qy] = this.toScreen(q.x, q.y);
        hole(qx, qy, 7 * s, 1);
      }
      for (const l of m.loot) {
        if (l.item !== 'drop' || l.taken) continue;
        const [qx, qy] = this.toScreen(l.x, l.y);
        hole(qx, qy, 9 * s, 0.9);
      }
      for (const b of this.bolts) {
        if (now - b.t > 0.4) continue;
        lc.fillStyle = 'rgba(0,0,0,0.9)';
        lc.fillRect(0, 0, W, H);
      }
    } else hole(sx, sy, m.cfg.sight * 0.9 * s, 1);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(this.light, 0, 0, this.canvas.width, this.canvas.height);
  }
}

const drawTrap = (ctx: CanvasRenderingContext2D, x: number, y: number, col: string): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = col;
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.arc(0, 0, 0.75, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ctx.moveTo(Math.cos(a) * 0.75, Math.sin(a) * 0.75);
    ctx.lineTo(Math.cos(a) * 0.45, Math.sin(a) * 0.45);
  }
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(0, 0, 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

