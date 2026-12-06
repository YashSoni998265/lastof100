// The 3D view: the same match, seen from behind your shoulder. Movement and aim follow the camera;
// drag on the right side of the screen to look around. A 2D overlay on top draws names, health bars,
// arrows, the joystick and screen effects.
import * as THREE from 'three';
import type { Flag } from '../../../shared/api';
import { PLANE_ALT, nextShrink, planeAt, zoneAt } from '../../../shared/day';
import { type Agent, DT, type Match, type MatchEvent, STRIKE_R, TRAP_R } from '../../../shared/match';
import { clamp } from '../../../shared/rng';
import { type LootKind, NADE, type NadeKind, WEAPONS } from '../../../shared/weapons';
import { type World, inRiver, onRoad, raycast } from '../../../shared/world';
import { LOOT_COLOR, OUTFITS, type Outfit, PLAYER_OUTFIT, islandPicture, lootSprite, makeCanvas } from '../art';
import type { Surface } from '../audio';
import { type Overlay, STICK_R, type View } from '../view';
import { Beams, Billboards, Decals, Icons, rgbaOf } from './gl';
import { Island, canopyOf } from './island';
import { Crowd, GUN_LEN, Hero, type Pose3, buildPlane } from './people';

type Particle = { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; grow: number; r: number; g: number; b: number; a: number; add: boolean; drag: number; grav: number };
type Tracer = { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; t: number; life: number; w: number; mine: boolean };
type Anim = { phase: number; lx: number; ly: number; move: number };
type Mark = { x: number; y: number; t: number };
type Floater = { x: number; y: number; t: number; text: string; color: string };

const LOOT_CELLS: LootKind[] = ['pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'vest1', 'vest2', 'bandage', 'medkit', 'energy', 'radar', 'frag', 'smoke', 'drop', 'crate'];
const ATLAS_COLS = 4;
const SHOT_SHAKE: Record<string, number> = { fists: 0.02, pistol: 0.05, smg: 0.03, shotgun: 0.2, rifle: 0.045, sniper: 0.28 };

const NO_TREES: number[] = [];
const FPSLOG = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('fpslog');
const colCache = new Map<string, [number, number, number, number]>();
/** A CSS colour as linear RGBA (cached: the same few colours are used over and over). */
const col = (css: string): [number, number, number, number] => {
  let c = colCache.get(css);
  if (!c) {
    c = rgbaOf(css, [0, 0, 0, 1]);
    if (colCache.size < 400) colCache.set(css, c);
  }
  return c;
};

export class View3D implements View {
  readonly tpp = true;
  looking = false;
  steering = false;
  marker: { x: number; y: number } | null = null;
  heat: number[] = [];
  onStep: ((q: Agent, surface: Surface, dist: number) => void) | null = null;
  you: Outfit = PLAYER_OUTFIT;
  flags: { f: Flag; o: Outfit }[] = [];
  statue: { x: number; y: number; u: string; kills: number; no: number; o: Outfit } | null = null;
  coach: { x: number; y: number; label: string } | null = null;
  glowLoot = -1;
  nadeAim: { x: number; y: number; kind: NadeKind } | null = null;
  focus = -1;
  victoryAt: number | null = null;
  tension = 0;
  shakeOn = true;

  private m: Match;
  private w: World;
  private canvas: HTMLCanvasElement;
  private over: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam: THREE.PerspectiveCamera;
  private island: Island;
  private crowd: Crowd;
  private hero: Hero | null = null;
  private heroOutfit: Outfit | null = null;
  private statueHero: Hero | null = null;
  private statueKey = '';
  private plane: { group: THREE.Group; props: THREE.Mesh[] };
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private torch: THREE.SpotLight | null = null;
  private storm: THREE.Mesh;
  private stormTex: THREE.CanvasTexture;
  private alpha: Billboards;
  private add: Billboards;
  private beams: Beams;
  private decals: Decals;
  private icons: Icons;
  private crates: THREE.InstancedMesh;
  private nades: THREE.Mesh[] = [];
  private dropChutes: THREE.Mesh[] = [];
  private flagPoles: THREE.InstancedMesh | null = null;
  private flagCloth: THREE.InstancedMesh | null = null;
  private flagCount = 0;
  private pedestal: THREE.Mesh | null = null;
  private overview: HTMLCanvasElement;
  private fog: THREE.Fog;
  private skyCol: THREE.Color;
  private fogCol: THREE.Color;
  private stormCol = new THREE.Color('#5b2d9c');
  private low = false;
  private W = 1;
  private H = 1;
  private dpr = 1;
  private now = 0;
  private lastNow = 0;
  private frameNo = 0;
  private yawV = -Math.PI / 2;
  private pitchV = 0;
  private lastLook = -9;
  private camPos = new THREE.Vector3();
  /** Trees in the way of the camera this frame. */
  private blockers: number[] = [];
  private camLook = new THREE.Vector3();
  private snapNext = true;
  /** How far this frame sits between the last two game updates (0..1), and the matching game time. */
  private al = 1;
  private rt = 0;
  /** The camera rides exactly with whoever it follows; only its angle and distance glide. */
  private offPos = new THREE.Vector3();
  private offLook = new THREE.Vector3();
  private panOff = new THREE.Vector3();
  private lastAnchor = new THREE.Vector3();
  private anchorKey = '';
  /** On the ground, how much closer and lower than usual the camera sits to stay clear of walls,
   *  trunks and leaves. Both grow at once when something's in the way, and shrink back slowly. */
  private pull = 0;
  private duck = 0;
  private v3 = new THREE.Vector3();
  private trauma = 0;
  private parts: Particle[] = [];
  private tracers: Tracer[] = [];
  private bolts: { x: number; y: number; t: number; seed: number }[] = [];
  private scorches: Mark[] = [];
  private snaps: Mark[] = [];
  private rings: { x: number; y: number; t: number; r: number; life: number }[] = [];
  private floaters: Floater[] = [];
  private deaths = new Map<number, number>();
  private chuteAt = new Map<number, number>();
  private anim = new Map<number, Anim>();
  private lastFx = new Map<number, number>();
  private confetti: { x: number; y: number; vx: number; vy: number; rot: number; vr: number; color: string; w: number; h: number }[] = [];
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private ray = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private ndc = new THREE.Vector2();
  private dummyM = new THREE.Matrix4();
  /** Trees by 16 m cell, to keep the camera out of their leaves. */
  private treeHash = new Map<number, number[]>();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();

  constructor(canvas: HTMLCanvasElement, over: HTMLCanvasElement, m: Match, low = false) {
    this.m = m;
    this.low = low;
    this.w = m.cfg.world;
    this.canvas = canvas;
    this.over = over;
    const octx = over.getContext('2d');
    if (!octx) throw new Error('overlay canvas unavailable');
    this.octx = octx;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: !low, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    const sky = Island.sky(m.cfg.biome, m.cfg.twist);
    this.skyCol = new THREE.Color(sky.sky);
    this.fogCol = new THREE.Color(sky.fog);
    this.scene.background = this.skyCol.clone();
    this.fog = new THREE.Fog(this.fogCol.clone(), 60, 200);
    this.scene.fog = this.fog;
    this.cam = new THREE.PerspectiveCamera(65, 1, 0.3, 5000);
    const night = m.cfg.twist === 'night';
    const ember = m.cfg.biome === 'ember';
    this.hemi = new THREE.HemisphereLight(night ? 0x6a7cb0 : ember ? 0xffc7a0 : 0xdfeeff, night ? 0x141a2a : 0x5a5040, night ? 0.8 : 1.25);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(night ? 0x9fb3e6 : ember ? 0xffb37a : 0xfff4e2, night ? 0.5 : 1.7);
    this.sun.position.set(-0.42, 1.25, -0.55).multiplyScalar(100);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    if (night) {
      this.torch = new THREE.SpotLight(0xfff3d6, 110, 60, 0.62, 0.5, 1.1);
      this.scene.add(this.torch);
      this.scene.add(this.torch.target);
    }

    this.island = new Island(this.w, m.cfg.biome, low, Math.min(low ? 2 : 8, this.gl.capabilities.getMaxAnisotropy()));
    this.w.trees.forEach((t, i) => {
      const k = Math.floor(t.y / 16) * 1000 + Math.floor(t.x / 16);
      const list = this.treeHash.get(k);
      if (list) list.push(i);
      else this.treeHash.set(k, [i]);
    });
    this.scene.add(this.island.group);
    this.overview = islandPicture(this.w, m.cfg.biome, 1024);

    this.crowd = new Crowd(110);
    this.scene.add(this.crowd.group);
    this.plane = buildPlane();
    this.scene.add(this.plane.group);

    // The storm: a glowing wall at the edge of the safe zone.
    const [sc, sctx] = makeCanvas(256, 128);
    const g = sctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(160,110,255,0.0)');
    g.addColorStop(0.35, 'rgba(150,90,255,0.55)');
    g.addColorStop(1, 'rgba(110,50,220,0.85)');
    sctx.fillStyle = g;
    sctx.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 70; i++) {
      sctx.fillStyle = `rgba(255,255,255,${0.04 + Math.random() * 0.12})`;
      sctx.fillRect(Math.random() * 256, 0, 1 + Math.random() * 3, 128);
    }
    this.stormTex = new THREE.CanvasTexture(sc);
    this.stormTex.wrapS = THREE.RepeatWrapping;
    this.stormTex.repeat.set(10, 1);
    this.stormTex.colorSpace = THREE.SRGBColorSpace;
    this.storm = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 96, 1, true), new THREE.MeshBasicMaterial({ map: this.stormTex, transparent: true, opacity: night ? 0.6 : 1, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    this.storm.renderOrder = 8;
    this.scene.add(this.storm);

    this.alpha = new Billboards(900, false);
    this.add = new Billboards(500, true);
    this.beams = new Beams(260);
    this.decals = new Decals(700);
    this.scene.add(this.alpha.mesh, this.add.mesh, this.beams.mesh, this.decals.mesh);

    // Loot icons from one picture with every item on it.
    const [ac, actx] = makeCanvas(64 * ATLAS_COLS, 64 * ATLAS_COLS);
    LOOT_CELLS.forEach((k, i) => actx.drawImage(lootSprite(k, 64), (i % ATLAS_COLS) * 64, Math.floor(i / ATLAS_COLS) * 64, 64, 64));
    const atlas = new THREE.CanvasTexture(ac);
    atlas.colorSpace = THREE.SRGBColorSpace;
    this.icons = new Icons(260, atlas, ATLAS_COLS);
    this.scene.add(this.icons.mesh);
    this.crates = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.75, 0.8).translate(0, 0.375, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), 140);
    this.crates.count = 0;
    this.crates.frustumCulled = false;
    this.scene.add(this.crates);
    for (let i = 0; i < 12; i++) {
      const n = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshLambertMaterial({ color: 0x4f5a3a }));
      n.visible = false;
      this.nades.push(n);
      this.scene.add(n);
    }
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.SphereGeometry(3.2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xd23c3c, side: THREE.DoubleSide }));
      c.visible = false;
      this.dropChutes.push(c);
      this.scene.add(c);
    }
    const [px, py] = planeAt(m.cfg, 0);
    this.camPos.set(px - 160, PLANE_ALT + 120, py);
    this.camLook.set(px, 0, py);
    this.resize();
  }

  get overviewImage(): HTMLCanvasElement {
    return this.overview;
  }

  setLow(low: boolean): void {
    if (low === this.low) return;
    this.low = low;
    this.island.setLow(low);
    this.resize();
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.W = Math.max(1, r.width);
    this.H = Math.max(1, r.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.gl.setPixelRatio(this.low ? 1 : Math.min(1.6, this.dpr));
    this.gl.setSize(this.W, this.H, false);
    this.over.width = Math.round(this.W * this.dpr);
    this.over.height = Math.round(this.H * this.dpr);
    this.cam.aspect = this.W / this.H;
    this.cam.updateProjectionMatrix();
  }

  snap(): void {
    this.snapNext = true;
  }

  yaw(): number {
    return this.yawV;
  }

  turn(dx: number, dy: number): void {
    this.yawV += dx * 0.0062;
    this.pitchV = clamp(this.pitchV + dy * 0.0035, -0.45, 0.6);
    this.lastLook = this.now;
  }

  assist(ang: number, dt: number, rate: number): void {
    let d = ang - this.yawV;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const step = rate * dt;
    this.yawV += clamp(d, -step, step);
  }

  // The game updates 30 times a second and the screen 60 or more, so everything that moves is
  // drawn part-way between its last two updates. Anything drawn straight from the game state
  // would jump in steps and show up twice, as a faint ghost, against the smooth camera.
  private ix(q: Agent): number {
    return q.px + (q.x - q.px) * this.al;
  }

  private iy(q: Agent): number {
    return q.py + (q.y - q.py) * this.al;
  }

  private ialt(q: Agent): number {
    return Math.max(0, q.palt + (q.alt - q.palt) * this.al);
  }

  private iface(q: Agent): number {
    const d = q.face - q.pface;
    return q.pface + Math.atan2(Math.sin(d), Math.cos(d)) * this.al;
  }

  /** The plane, which keeps flying past the end of its route after the last jumper leaves. */
  private planeXY(t: number): [number, number] {
    const p = this.m.cfg.plane;
    const k = Math.max(0, t) / p.dur;
    return [p.ax + (p.bx - p.ax) * k, p.ay + (p.by - p.ay) * k];
  }

  celebrate(now: number): void {
    this.victoryAt = now;
    const cols = ['#ffc83d', '#ff4fa3', '#2ee6c5', '#8b3dff', '#ffffff', '#ff7a3d'];
    for (let i = 0; i < (this.low ? 70 : 160); i++) {
      this.confetti.push({ x: this.W / 2 + (Math.random() - 0.5) * this.W * 0.3, y: this.H * 0.35 + (Math.random() - 0.5) * 40, vx: (Math.random() - 0.5) * 900, vy: -300 - Math.random() * 500, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 16, color: cols[i % cols.length], w: 6 + Math.random() * 6, h: 8 + Math.random() * 8 });
    }
  }

  addShake(k: number): void {
    this.trauma = Math.min(1, this.trauma + k);
  }

  prewarm(x: number, y: number, radius: number, max: number): void {
    this.island.prewarm(x, y, radius, max);
  }

  /** Where a tap on the screen lands on the ground. */
  toWorld(sx: number, sy: number): [number, number] {
    this.ndc.set((sx / this.W) * 2 - 1, -(sy / this.H) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.cam);
    const hit = this.ray.ray.intersectPlane(this.groundPlane, this.v1);
    if (hit) return [hit.x, hit.z];
    return [this.camLook.x, this.camLook.z];
  }

  toScreen(x: number, y: number): [number, number] {
    return this.project(x, 0, y) ?? [-9999, -9999];
  }

  /** Screen position of a world point (h metres up), or null when it's behind the camera. */
  private project(x: number, h: number, y: number): [number, number] | null {
    this.v2.set(x, h, y).project(this.cam);
    if (this.v2.z > 1) return null;
    return [(this.v2.x * 0.5 + 0.5) * this.W, (-this.v2.y * 0.5 + 0.5) * this.H];
  }

  // ---------------------------------------------------------------- particles

  private part(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, grow: number, css: string, add: boolean, drag = 2, grav = 0): void {
    if (this.parts.length > (this.low ? 700 : 1300)) return;
    const [r, g, b, a] = col(css);
    this.parts.push({ x, y, z, vx, vy, vz, age: 0, life, size, grow, r, g, b, a, add, drag, grav });
  }

  private puff(x: number, z: number, n: number, css: string, spread: number, size: number, life: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = spread * (0.4 + Math.random() * 0.8);
      this.part(x, 0.25, z, Math.cos(a) * sp, 0.4 + Math.random() * 0.6, Math.sin(a) * sp, life * (0.7 + Math.random() * 0.6), size * (0.7 + Math.random() * 0.6), size * 0.8, css, false, 2.2, -0.2);
    }
  }

  private dust(): string {
    const b = this.m.cfg.biome;
    return b === 'frost' ? 'rgba(240,246,252,0.8)' : b === 'dune' ? 'rgba(225,200,150,0.7)' : b === 'ember' ? 'rgba(90,82,76,0.7)' : b === 'marsh' ? 'rgba(120,110,80,0.55)' : 'rgba(150,135,100,0.5)';
  }

  private surfaceAt(x: number, y: number): Surface {
    if (inRiver(this.w, x, y)) return 'water';
    if (onRoad(this.w, x, y)) return 'road';
    const b = this.m.cfg.biome;
    return b === 'frost' ? 'snow' : b === 'dune' ? 'sand' : b === 'ember' ? 'ash' : 'grass';
  }

  // ---------------------------------------------------------------- events

  onEvent(e: MatchEvent): void {
    const t = this.now;
    const m = this.m;
    const p = m.player;
    const near = (x: number, y: number, r = 120) => Math.abs(x - this.camLook.x) < r && Math.abs(y - this.camLook.z) < r;
    if (e.k === 'shot') {
      if (!near(e.x0, e.y0)) return;
      const q = m.agents[e.a];
      const len = GUN_LEN[e.w] + 0.3;
      const mx = q.x + Math.cos(q.face) * len;
      const my = q.y + Math.sin(q.face) * len;
      const h = q.crouch ? 0.9 : 1.22;
      const heavy = e.w === 'sniper';
      this.tracers.push({ x0: mx, y0: h, z0: my, x1: e.x1, y1: e.hit ? 1.1 : 0.9, z1: e.y1, t, life: heavy ? 0.22 : 0.09, w: heavy ? 0.09 : 0.05, mine: e.a === p.id });
      if (this.tracers.length > 160) this.tracers.splice(0, this.tracers.length - 160);
      if (t - (this.lastFx.get(e.a) ?? -1) > 0.03 && e.w !== 'fists') {
        this.lastFx.set(e.a, t);
        this.part(mx, h, my, 0, 0, 0, 0.06, e.w === 'shotgun' ? 0.75 : 0.5, 1.5, 'rgba(255,220,120,0.95)', true, 0);
        if (!this.low) this.part(mx, h, my, Math.cos(q.face) * 1.2, 0.3, Math.sin(q.face) * 1.2, 0.5, 0.25, 0.8, 'rgba(210,210,210,0.3)', false, 2.5, -0.3);
        if (e.a === p.id) this.addShake(SHOT_SHAKE[e.w] ?? 0.04);
      }
      if (!e.hit) {
        const d = Math.hypot(e.x1 - e.x0, e.y1 - e.y0);
        if (d < WEAPONS[e.w].range - 0.3) for (let i = 0; i < (this.low ? 2 : 4); i++) this.part(e.x1, 1, e.y1, (Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4, 0.5, 0.09, 0, '#5b5248', false, 1, 9);
        else this.puff(e.x1, e.y1, 2, this.dust(), 0.8, 0.35, 0.5);
      }
    } else if (e.k === 'hit') {
      const v = m.agents[e.v];
      if (e.cause === 'gun' && near(v.x, v.y)) {
        const c = e.armor ? 'rgba(160,210,255,0.95)' : 'rgba(255,150,90,0.95)';
        for (let i = 0; i < (this.low ? 2 : 4); i++) this.part(v.x, 1.2, v.y, (Math.random() - 0.5) * 5, Math.random() * 3, (Math.random() - 0.5) * 5, 0.2, 0.12, 0, c, true, 1, 6);
      }
      if (e.v === p.id && e.cause !== 'storm') this.addShake(e.cause === 'lightning' ? 0.55 : 0.25);
      if (e.a === p.id && e.v !== p.id) this.floaters.push({ x: v.x + (Math.random() - 0.5), y: v.y, t, text: String(Math.max(1, Math.round(e.dmg))), color: e.armor ? '#9fd2ff' : '#ffffff' });
    } else if (e.k === 'kill') {
      this.deaths.set(e.v, t);
      const v = m.agents[e.v];
      if (near(v.x, v.y)) this.puff(v.x, v.y, this.low ? 3 : 6, this.dust(), 1.6, 0.8, 0.8);
    } else if (e.k === 'strike') {
      this.bolts.push({ x: e.x, y: e.y, t, seed: Math.floor(Math.random() * 1e9) });
      this.scorches.push({ x: e.x, y: e.y, t });
      if (this.scorches.length > 40) this.scorches.shift();
      this.rings.push({ x: e.x, y: e.y, t, r: STRIKE_R, life: 0.6 });
      if (near(e.x, e.y)) this.puff(e.x, e.y, this.low ? 4 : 10, 'rgba(70,60,55,0.6)', 4, 1.6, 1.1);
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (p.stage === 'ground') this.addShake(d < 15 ? 0.6 : d < 45 ? 0.25 : 0);
    } else if (e.k === 'trap') {
      this.snaps.push({ x: e.x, y: e.y, t });
      if (e.v === p.id) this.addShake(0.45);
    } else if (e.k === 'boom') {
      if (near(e.x, e.y, 160)) {
        this.rings.push({ x: e.x, y: e.y, t, r: NADE.blast, life: 0.45 });
        for (let i = 0; i < (this.low ? 7 : 16); i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 2 + Math.random() * 5;
          this.part(e.x, 0.8, e.y, Math.cos(a) * sp, 2 + Math.random() * 4, Math.sin(a) * sp, 0.35 + Math.random() * 0.3, 1.4 + Math.random() * 1.4, 2.5, Math.random() < 0.5 ? 'rgba(255,170,60,0.95)' : 'rgba(255,230,120,0.9)', true, 3, -1);
        }
        for (let i = 0; i < (this.low ? 5 : 12); i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 1 + Math.random() * 3;
          this.part(e.x, 1, e.y, Math.cos(a) * sp, 1.5 + Math.random() * 2.5, Math.sin(a) * sp, 1.6 + Math.random() * 1.2, 2 + Math.random() * 2, 3, 'rgba(70,64,58,0.65)', false, 1.2, -0.4);
        }
        for (let i = 0; i < (this.low ? 4 : 10); i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 6 + Math.random() * 8;
          this.part(e.x, 0.5, e.y, Math.cos(a) * sp, 3 + Math.random() * 5, Math.sin(a) * sp, 0.8, 0.16, 0, '#4a4036', false, 0.6, 14);
        }
        this.scorches.push({ x: e.x, y: e.y, t });
      }
      const d = Math.hypot(e.x - this.camLook.x, e.y - this.camLook.z);
      this.addShake(d < 12 ? 0.8 : d < 35 ? 0.35 : d < 70 ? 0.12 : 0);
    } else if (e.k === 'smoke') {
      if (near(e.x, e.y)) this.puff(e.x, e.y, this.low ? 4 : 8, 'rgba(230,232,236,0.8)', 3, 2, 1.4);
    } else if (e.k === 'chute') {
      this.chuteAt.set(e.a, t);
    } else if (e.k === 'land') {
      const q = m.agents[e.a];
      if (near(q.x, q.y)) this.puff(q.x, q.y, this.low ? 3 : 7, this.dust(), 2.4, 0.9, 0.9);
      if (q === p) this.addShake(0.22);
    }
  }

  // ---------------------------------------------------------------- frame

  frame(a: number, now: number, ov: Overlay): void {
    this.now = now;
    this.frameNo++;
    const dt = clamp(now - this.lastNow, 0, 0.1);
    this.lastNow = now;
    const m = this.m;
    const p = m.player;
    this.al = clamp(a, 0, 1);
    this.rt = Math.max(0, m.t - DT * (1 - this.al));
    const fa = this.focus >= 0 ? m.agents[this.focus] : p;
    const fx = this.ix(fa);
    const fy = this.iy(fa);
    this.trauma = Math.max(0, this.trauma - dt * 1.6);

    this.rig(fa, fx, fy, dt, now);

    // Fog and light change with height: far views from the plane, close fog on the ground.
    const twist = m.cfg.twist;
    const gNear = twist === 'fog' ? 6 : twist === 'night' ? 14 : this.low ? 45 : 70;
    const gFar = twist === 'fog' ? 62 : twist === 'night' ? 105 : this.low ? 160 : 240;
    const hk = clamp((this.camPos.y - 15) / 260, 0, 1);
    const inStorm = fa.alive && fa.stage === 'ground' && fa.inStorm;
    this.fog.near = gNear + (650 - gNear) * hk;
    this.fog.far = (gFar + (3300 - gFar) * hk) * (inStorm ? 0.55 : 1);
    this.fog.color.copy(this.fogCol).lerp(this.stormCol, inStorm ? 0.55 : 0);
    if (this.scene.background instanceof THREE.Color) this.scene.background.copy(this.skyCol).lerp(this.stormCol, inStorm ? 0.5 : 0);

    // Trees and bushes: just the map cells near you when you're low, the whole island from high up.
    const high = this.camPos.y > 85;
    this.island.setView(this.camLook.x, this.camLook.z, high, Math.min(this.fog.far, this.low ? 260 : 380));
    // Sharp ground near the camera.
    const groundK = clamp((180 - this.camPos.y) / 140, 0, 1);
    if (groundK > 0) this.island.updateChunks(this.camLook.x, this.camLook.z, 70 + 60 * groundK, this.low ? 1 : 2);
    this.island.openBushAt(fa.alive && fa.stage === 'ground' && fa === p ? fa.bush : -1);
    // Trees between the camera and whoever it follows are drawn see-through, so leaves never fill
    // the screen (landing next to a pine, walking past a forest edge).
    if (!high && fa.stage !== 'plane') this.island.seeThroughTrees(this.treesBetween(this.camPos.x, this.camPos.y, this.camPos.z, fx, this.ialt(fa) + 1.5, fy, this.blockers));
    else this.island.seeThroughTrees(NO_TREES);

    // Night: a torch in your hand.
    if (this.torch) {
      const tp = fa.alive ? fa : p;
      const tf = this.iface(tp);
      this.torch.position.set(this.ix(tp), 1.5, this.iy(tp));
      this.torch.target.position.set(this.ix(tp) + Math.cos(tf) * 10, 0, this.iy(tp) + Math.sin(tf) * 10);
      this.torch.visible = tp.stage === 'ground';
    }

    // The plane.
    const [plx, ply] = this.planeXY(this.rt);
    const pl = m.cfg.plane;
    const flying = this.rt < pl.dur + 6;
    this.plane.group.visible = flying;
    if (flying) {
      this.plane.group.position.set(plx, PLANE_ALT, ply);
      this.plane.group.rotation.set(0, -Math.atan2(pl.by - pl.ay, pl.bx - pl.ax), 0);
      for (const pr of this.plane.props) pr.rotation.x = now * 40;
    }

    const tA = performance.now();
    this.drawPeople(now, dt, fx, fy);
    const tB = performance.now();
    this.drawWorldFx(now, dt, fx, fy);
    const tC = performance.now();

    // The storm wall.
    const z = zoneAt(m.cfg, this.rt);
    this.storm.visible = z.r > 0.5;
    this.storm.scale.set(Math.max(1, z.r), 420, Math.max(1, z.r));
    this.storm.position.set(z.x, 190, z.y);
    this.stormTex.offset.x = (now * 0.02) % 1;

    // Camera shake.
    if (this.shakeOn && this.trauma > 0) {
      const k = this.trauma * this.trauma * 0.35;
      this.cam.position.x += (Math.sin(now * 71) + Math.sin(now * 37)) * 0.5 * k;
      this.cam.position.y += (Math.cos(now * 63) + Math.sin(now * 29)) * 0.5 * k;
    }
    this.gl.render(this.scene, this.cam);
    const tD = performance.now();
    this.drawOverlay(ov, now, dt, fa, fx, fy);
    if (FPSLOG) {
      const tE = performance.now();
      this.prof[0] += tB - tA;
      this.prof[1] += tC - tB;
      this.prof[2] += tD - tC;
      this.prof[3] += tE - tD;
      this.prof[4]++;
      if (this.prof[4] >= 20) {
        const n = this.prof[4];
        console.log(`[3d] people ${(this.prof[0] / n).toFixed(1)} fx ${(this.prof[1] / n).toFixed(1)} render ${(this.prof[2] / n).toFixed(1)} overlay ${(this.prof[3] / n).toFixed(1)} ms · victory ${this.victoryAt !== null} parts ${this.parts.length} calls ${this.gl.info.render.calls} tris ${this.gl.info.render.triangles}`);
        this.prof = [0, 0, 0, 0, 0];
      }
    }
  }

  private prof = [0, 0, 0, 0, 0];

  /** Places the camera: behind the plane, above you as you fall, or over your shoulder on the ground. */
  private rig(fa: Agent, fx: number, fy: number, dt: number, now: number): void {
    const m = this.m;
    const portrait = this.H > this.W * 1.05;
    const idle = !this.looking && now - this.lastLook > 1.2;
    const wantPos = this.v1;
    const wantLook = this.v2;
    const anchor = this.v3;
    let fov = portrait ? 72 : 62;
    if (fa.stage !== 'ground') {
      this.pull = 0;
      this.duck = 0;
    }
    if (fa.stage === 'plane') {
      const pl = m.cfg.plane;
      const hd = Math.atan2(pl.by - pl.ay, pl.bx - pl.ax);
      if (idle) this.assist(hd, dt, 0.8);
      const [plx, ply] = this.planeXY(this.rt);
      anchor.set(plx, PLANE_ALT, ply);
      const c = Math.cos(this.yawV);
      const s = Math.sin(this.yawV);
      const back = 150 - this.pitchV * 60;
      wantPos.set(plx - c * back, PLANE_ALT + 95 + this.pitchV * 120, ply - s * back);
      wantLook.set(plx + c * 230, PLANE_ALT * 0.3, ply + s * 230);
      fov += 6;
    } else if (fa.stage === 'fall' || fa.stage === 'chute') {
      const sp = Math.hypot(fa.vx, fa.vy);
      // Gliding to your marker the camera turns the way you're heading; while you steer yourself it
      // stays put (the stick is relative to the camera, so a following camera would spiral).
      if (idle && !this.steering && sp > 2) this.assist(Math.atan2(fa.vy, fa.vx), dt, 1.2);
      const c = Math.cos(this.yawV);
      const s = Math.sin(this.yawV);
      const chute = fa.stage === 'chute';
      const back = chute ? 9.5 : 14;
      const up = (chute ? 5 : 10) + this.pitchV * 8;
      const alt = this.ialt(fa);
      anchor.set(fx, alt, fy);
      wantPos.set(fx - c * back, alt + up, fy - s * back);
      wantLook.set(fx + c * (chute ? 10 : 16), Math.max(0, alt - (chute ? 8 : 22)), fy + s * (chute ? 10 : 16));
      fov += 4;
    } else {
      // On the ground: over your shoulder. With nobody steering, the camera eases in behind
      // whoever it follows (you when you run forwards, or the bot you're watching).
      const watching = fa !== m.player;
      const cheer = this.victoryAt !== null && !watching;
      anchor.set(fx, 0, fy);
      // You won: the camera circles you slowly.
      if (cheer) this.yawV += dt * 0.55;
      // Watching someone else: look the way they face. Your own running never turns the camera: the
      // stick moves you relative to the camera, so a camera that chased your movement would turn the
      // slightest sideways push into running in circles. You turn it by dragging the right side.
      else if (idle && watching) this.assist(this.iface(fa), dt, 1.6);
      const c = Math.cos(this.yawV);
      const s = Math.sin(this.yawV);
      const rx = -s;
      const ry = c;
      const pk = cheer ? 0.05 : this.pitchV;
      const back = cheer ? 6.2 : (portrait ? 7.2 : 5.6) * (1 - pk * 0.12);
      const side = cheer ? 0 : portrait ? 0.45 : 0.75;
      const crouch = fa.crouch && fa.alive ? -0.55 : 0;
      const height = cheer ? 4.6 : (portrait ? 3.9 : 2.6) + pk * 4.5 + crouch;
      // Keep the camera out of walls, trunks and leaves. Under a tree it ducks below the leaves;
      // it only moves in closer for a wall, a trunk, or leaves too low to get under. Either
      // happens at once and eases back slowly, so walking past trees and corners doesn't make
      // the camera pump in and out.
      const room = raycast(this.w, fx, fy, -c, -s, back + 0.6);
      let b = Math.max(1.4, Math.min(back, room - 0.45));
      let h = height;
      for (let i = 0; i < 6; i++) {
        const top = this.clearance(fx - c * b + rx * side, height, fy - s * b + ry * side);
        if (top >= height) break;
        if (top >= 2.4) {
          h = top;
          break;
        }
        // Leaves too low to get under don't push the camera in any more: trees in the way are drawn
        // see-through. Only a trunk right where the camera would be does.
        if (top > 0 || b <= 1.4) break;
        b = Math.max(1.4, b * 0.78);
      }
      const ease = 1 - Math.exp(-dt * 2.2);
      const pull = back - b;
      const duck = height - h;
      this.pull = pull > this.pull || this.snapNext ? pull : this.pull + (pull - this.pull) * ease;
      this.duck = duck > this.duck || this.snapNext ? duck : this.duck + (duck - this.duck) * ease;
      b = back - this.pull;
      h = height - this.duck;
      wantPos.set(fx - c * b + rx * side, h, fy - s * b + ry * side);
      if (cheer) wantLook.set(fx, 1.2, fy);
      else wantLook.set(fx + c * 7 + rx * side * 0.5, 1.35 + crouch - pk * 2.2, fy + s * 7 + ry * side * 0.5);
      const g = m.weapon(fa);
      if (g === 'sniper' && fa === m.player) fov -= 8;
    }
    // The camera is pinned to its anchor, so the person it follows never wobbles on screen, however
    // uneven the frame times. Only the offset from the anchor glides (when you look around, jump or
    // land). Switching to someone else, or from the plane to your own body, starts a pan from where
    // the camera was.
    wantPos.sub(anchor);
    wantLook.sub(anchor);
    const key = `${this.focus}:${fa.stage === 'plane' ? 'plane' : 'body'}`;
    if (this.snapNext) {
      this.offPos.copy(wantPos);
      this.offLook.copy(wantLook);
      this.panOff.set(0, 0, 0);
      this.snapNext = false;
    } else {
      if (key !== this.anchorKey) this.panOff.add(this.lastAnchor).sub(anchor);
      const k = 1 - Math.exp(-dt * (fa.stage === 'ground' ? 13 : 6));
      this.offPos.lerp(wantPos, k);
      this.offLook.lerp(wantLook, k);
      this.panOff.multiplyScalar(Math.exp(-dt * 3.2));
    }
    this.anchorKey = key;
    this.lastAnchor.copy(anchor);
    this.camPos.copy(anchor).add(this.panOff).add(this.offPos);
    this.camLook.copy(anchor).add(this.panOff).add(this.offLook);
    if (Math.abs(this.cam.fov - fov) > 0.1) {
      this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 6);
      this.cam.updateProjectionMatrix();
    }
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
  }

  /** How high a camera at (x, y) can sit, up to h, to stay under the leaves of every tree over it
   *  (0 when it would be inside a trunk). */
  private clearance(x: number, h: number, y: number): number {
    const kind = this.island.pal.treeKind;
    const gx = Math.floor(x / 16);
    const gy = Math.floor(y / 16);
    let top = h;
    for (let cy = gy - 1; cy <= gy + 1; cy++)
      for (let cx = gx - 1; cx <= gx + 1; cx++) {
        const list = this.treeHash.get(cy * 1000 + cx);
        if (!list) continue;
        for (const i of list) {
          const t = this.w.trees[i];
          const d = Math.hypot(t.x - x, t.y - y);
          if (d < 0.7) return 0;
          const c = canopyOf(kind, t.r);
          if (c && d < c.r && h <= c.hi && top > c.lo - 0.3) top = c.lo - 0.3;
        }
      }
    return top;
  }

  /**
   * Trees whose leaves sit between the camera and the person it follows (at most a few), so they can
   * be drawn see-through instead of filling the screen.
   */
  private treesBetween(ax: number, ah: number, ay: number, bx: number, bh: number, by: number, out: number[]): number[] {
    out.length = 0;
    const kind = this.island.pal.treeKind;
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(4, Math.min(14, Math.ceil(len / 1.2)));
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const sx = ax + (bx - ax) * f;
      const sy = ay + (by - ay) * f;
      const sh = ah + (bh - ah) * f;
      const gx = Math.floor(sx / 16);
      const gy = Math.floor(sy / 16);
      for (let cy = gy - 1; cy <= gy + 1; cy++)
        for (let cx = gx - 1; cx <= gx + 1; cx++) {
          const list = this.treeHash.get(cy * 1000 + cx);
          if (!list) continue;
          for (const i of list) {
            if (out.includes(i)) continue;
            const t = this.w.trees[i];
            const c = canopyOf(kind, t.r);
            if (!c || sh < c.lo - 0.2 || sh > c.hi) continue;
            // Pines narrow towards the top.
            const cone = kind === 'pine' || kind === 'snow' ? 1 - ((sh - c.lo) / (c.hi - c.lo)) * 0.8 : 1;
            // At the camera itself, also trees just beside the lens (they'd cover a third of the screen).
            if (Math.hypot(t.x - sx, t.y - sy) < c.r * Math.max(0.25, cone) + (k === 0 ? 1.6 : 0.25)) {
              out.push(i);
              if (out.length >= 6) return out;
            }
          }
        }
    }
    return out;
  }

  /** Walk cycles and footsteps. */
  private animate(q: Agent, x: number, y: number, dt: number): Anim {
    let an = this.anim.get(q.id);
    if (!an) {
      an = { phase: 0, lx: x, ly: y, move: 0 };
      this.anim.set(q.id, an);
    }
    const d = Math.hypot(x - an.lx, y - an.ly);
    an.lx = x;
    an.ly = y;
    const speed = dt > 0 ? d / dt : 0;
    an.move += (clamp(speed / 5.2, 0, 1) - an.move) * Math.min(1, dt * 10);
    const before = Math.floor(an.phase / Math.PI);
    an.phase += d * 2.6;
    if (Math.floor(an.phase / Math.PI) !== before && an.move > 0.25) {
      const surface = q.bush >= 0 ? 'bush' : this.surfaceAt(x, y);
      const p = this.m.player;
      const ear = this.focus >= 0 ? this.m.agents[this.focus] : p;
      const dist = Math.hypot(x - ear.x, y - ear.y);
      if (dist < 40 && !this.low) {
        if (surface === 'water') this.rings.push({ x, y, t: this.now, r: 0.9, life: 0.6 });
        else if (surface !== 'bush' && (an.move > 0.6 || surface === 'sand' || surface === 'snow' || surface === 'ash')) this.puff(x, y, 1, this.dust(), 0.6, 0.3, 0.45);
      }
      if (this.onStep && (q === ear || dist < 22)) this.onStep(q, surface, dist);
    }
    return an;
  }

  private drawPeople(now: number, dt: number, fx: number, fy: number): void {
    const m = this.m;
    const p = m.player;
    const camHigh = this.camPos.y > 60;
    const range = camHigh ? 700 : 230;
    this.crowd.begin();
    this.decals.begin();
    const vt = this.victoryAt !== null ? now - this.victoryAt : -1;
    for (const q of m.agents) {
      if (q.stage === 'plane') continue;
      const dAt = this.deaths.get(q.id);
      const deadK = q.alive ? -1 : dAt !== undefined ? (now - dAt) / 1.8 : 2;
      if (deadK > 1) continue;
      const x = this.ix(q);
      const y = this.iy(q);
      if (Math.abs(x - fx) > range || Math.abs(y - fy) > range) {
        this.anim.delete(q.id);
        continue;
      }
      const an = q.stage === 'ground' ? this.animate(q, x, y, dt) : { phase: 0, lx: x, ly: y, move: 0 };
      const kickAge = now - (this.lastFx.get(q.id) ?? -9);
      const cheer = q === p && vt >= 0;
      const ps: Pose3 = {
        x,
        y,
        alt: this.ialt(q),
        face: q.stage === 'ground' ? this.iface(q) : Math.atan2(q.vy, q.vx) || this.iface(q),
        walk: an.phase,
        move: an.move,
        crouch: q.crouch,
        kick: kickAge < 0.12 ? 1 - kickAge / 0.12 : 0,
        dead: deadK,
        mode: q.stage === 'ground' ? 'ground' : q.stage === 'fall' ? 'fall' : 'chute',
        gun: m.weapon(q),
        t: now + q.id,
        spin: cheer ? Math.PI * 4 * (1 - Math.pow(1 - Math.min(1, vt / 1.4), 3)) : 0,
        bounce: cheer ? Math.abs(Math.sin(vt * 7)) * Math.max(0, 1 - vt / 2.5) : 0,
      };
      const chute = q.stage === 'chute' ? Math.min(1, (now - (this.chuteAt.get(q.id) ?? now - 1)) / 0.6) : 0;
      if (q === p) {
        if (!this.hero || this.heroOutfit !== this.you) {
          if (this.hero) {
            this.scene.remove(this.hero.root);
            this.hero.dispose();
          }
          this.hero = new Hero(this.you, 0);
          this.heroOutfit = this.you;
          this.scene.add(this.hero.root);
        }
        this.hero.root.visible = true;
        this.hero.update(ps, chute);
      } else this.crowd.add(ps, OUTFITS[Math.max(0, q.tier)], q.id, chute);
      // A soft shadow underneath (fainter the higher up they are).
      const h = ps.alt;
      if (h < 120) this.decals.push(x + h * 0.05, 0.05, y + h * 0.07, q.stage === 'chute' ? 2.2 : 0.62, 2, 0, 0, 0, 0.35 * (1 - h / 120));
    }
    if (this.hero && (!p.alive && (now - (this.deaths.get(p.id) ?? now)) > 1.8)) this.hero.root.visible = false;
    if (this.hero && p.stage === 'plane') this.hero.root.visible = false;
    this.crowd.end();
  }

  private drawWorldFx(now: number, dt: number, fx: number, fy: number): void {
    const m = this.m;
    const p = m.player;
    const D = this.decals;
    const near = (x: number, y: number, r: number) => Math.abs(x - fx) < r && Math.abs(y - fy) < r;
    this.alpha.begin();
    this.add.begin();
    this.beams.begin();

    // Loot: floating icons with a coloured glow underneath; crates and supply drops as boxes.
    this.icons.begin();
    let nc = 0;
    const cc = new THREE.Color();
    const crate = (x: number, h: number, y: number, rot: number, big: boolean, color: string) => {
      if (nc >= 140) return;
      this.dummyM.compose(this.v1.set(x, h, y), this.q.setFromEuler(this.e.set(0, rot, 0)), this.v2.set(big ? 1.4 : 1, big ? 1.3 : 1, big ? 1.4 : 1));
      this.crates.setMatrixAt(nc, this.dummyM);
      this.crates.setColorAt(nc, cc.set(color));
      nc++;
    };
    if (this.camPos.y < 120) {
      m.forLootNear(fx, fy, 90, (l) => {
        if (l.spawnT > this.rt) return;
        if (l.item === 'crate' || l.item === 'drop') {
          crate(l.x, 0, l.y, l.id * 1.7, l.item === 'drop', l.item === 'drop' ? '#8a5a2b' : '#5f6b3a');
          if (l.item === 'drop' && !this.low && this.frameNo % 3 === 0) this.part(l.x + 1, 0.6, l.y, (Math.random() - 0.5) * 0.8, 2.2, (Math.random() - 0.5) * 0.8, 3.2, 1.2, 2.2, 'rgba(225,60,50,0.55)', false, 0.6, -0.15);
          return;
        }
        const cell = LOOT_CELLS.indexOf(l.item);
        const bob = Math.sin(now * 3 + l.id) * 0.08;
        this.icons.push(l.x, 0.72 + bob, l.y, 0.95, cell < 0 ? 0 : cell);
        const [r, g, b] = col(LOOT_COLOR[l.item] ?? '#ffffff');
        D.push(l.x, 0.06, l.y, 0.7, 2, r, g, b, 0.45);
        if (l.id === this.glowLoot) {
          const k = 0.5 + 0.5 * Math.sin(now * 5);
          D.push(l.x, 0.07, l.y, 1.6 + k * 0.5, 0.18, 1, 0.85, 0.3, 0.9);
          this.beams.push(l.x, 0, l.y, l.x, 9, l.y, 0.5, 1, 0.85, 0.35, 0.55);
        }
      });
    }
    // Supply drops on the way down: a crate under a red canopy.
    let di = 0;
    for (const l of m.loot) {
      if (l.item !== 'drop' || l.taken || l.spawnT <= this.rt) continue;
      const left = l.spawnT - this.rt;
      if (left > 10 || !near(l.x, l.y, 600)) continue;
      const h = left * 9;
      crate(l.x, h, l.y, 0, true, '#8a5a2b');
      const chute = this.dropChutes[di++];
      if (chute) {
        chute.visible = true;
        chute.position.set(l.x, h + 4.2, l.y);
        chute.rotation.y = now * 0.4;
      }
      D.push(l.x, 0.06, l.y, 2.5, 0.12, 1, 0.3, 0.25, 0.8);
    }
    for (; di < this.dropChutes.length; di++) this.dropChutes[di].visible = false;
    this.icons.end();
    this.crates.count = nc;
    this.crates.instanceMatrix.needsUpdate = true;
    if (this.crates.instanceColor) this.crates.instanceColor.needsUpdate = true;

    // Flags where today's Redditors fell, and yesterday's champion on a pedestal.
    this.ensureFlags();
    if (this.flagCloth && this.flagCount > 0) {
      const cloth = this.flagCloth;
      this.flags.forEach((fl, i) => {
        const wave = Math.sin(now * 4 + i) * 0.22;
        this.dummyM.compose(this.v1.set(fl.f.x, 2.45, fl.f.y), this.q.setFromEuler(this.e.set(0, wave, 0)), this.v2.set(1, 1, 1));
        cloth.setMatrixAt(i, this.dummyM);
      });
      cloth.instanceMatrix.needsUpdate = true;
    }
    this.ensureStatue(now);

    // Lightning warnings, grenade rings, scorch marks, snapped traps, shock waves.
    for (const st of m.strikes) {
      if (st.done || !near(st.x, st.y, 160)) continue;
      const k = clamp((this.rt - st.t0) / (st.t1 - st.t0), 0, 1);
      D.push(st.x, 0.08, st.y, st.r, 1, 1, 0.27, 0.2, 0.12 + k * 0.25);
      D.push(st.x, 0.09, st.y, st.r, 0.07, 1, 0.3, 0.2, 0.7 + 0.3 * Math.sin(now * 20));
    }
    for (const sc of this.scorches) {
      const age = now - sc.t;
      if (age > 30 || !near(sc.x, sc.y, 160)) continue;
      D.push(sc.x, 0.05, sc.y, 2.6, 2, 0.07, 0.06, 0.05, 0.55 * (1 - age / 30));
    }
    this.rings = this.rings.filter((r) => now - r.t < r.life);
    for (const r of this.rings) {
      const k = (now - r.t) / r.life;
      D.push(r.x, 0.1, r.y, Math.max(0.2, r.r * (0.3 + k * 0.9)), 0.12, 1, 0.95, 0.85, 0.85 * (1 - k));
    }
    for (const sn of this.snaps) {
      const age = now - sn.t;
      if (age < 0.8) D.push(sn.x, 0.1, sn.y, TRAP_R + age * 4, 0.15, 1, 1, 1, 1 - age / 0.8);
    }
    if (this.snaps.length > 20) this.snaps.shift();
    // Traps you can spot (close up, or with radar).
    if (p.stage === 'ground') {
      const seeAll = m.t < p.radarEnd;
      for (const tr of m.traps) {
        if (tr.used || !near(tr.x, tr.y, 40)) continue;
        const d = Math.hypot(tr.x - fx, tr.y - fy);
        const mine = tr.ownerId === p.id;
        const vis = mine || seeAll ? 1 : d < 9 ? 1 - d / 9 : 0;
        if (vis <= 0.02) continue;
        D.push(tr.x, 0.07, tr.y, 0.75, 0.45, mine ? 1 : 0.7, mine ? 0.7 : 0.7, mine ? 0.15 : 0.7, 0.3 + vis * 0.6);
      }
    }
    // Grenades in the air and on the ground (frags ring a warning while the fuse burns).
    let ni = 0;
    for (const n of m.nades) {
      if (n.done || !near(n.x1, n.y1, 120)) continue;
      const fl = clamp((this.rt - n.t0) / Math.max(0.01, n.tLand - n.t0), 0, 1);
      const gx = n.x0 + (n.x1 - n.x0) * fl;
      const gy = n.y0 + (n.y1 - n.y0) * fl;
      const arc = 4 * (1.6 + Math.hypot(n.x1 - n.x0, n.y1 - n.y0) * 0.12) * fl * (1 - fl);
      const mesh = this.nades[ni++];
      if (mesh) {
        mesh.visible = true;
        mesh.position.set(gx, 1.2 * (1 - fl) + 0.15 + arc, gy);
        const blink = fl >= 1 && n.kind === 'frag' && Math.sin(now * 20) > 0;
        const mm = mesh.material;
        if (mm instanceof THREE.MeshLambertMaterial) mm.emissive.set(blink ? '#ff3020' : n.kind === 'smoke' ? '#202428' : '#000000');
      }
      if (fl >= 1 && n.kind === 'frag') {
        const left = clamp((n.tBoom - this.rt) / NADE.fuse, 0, 1);
        const pulse = 0.5 + 0.5 * Math.sin(now * (14 + (1 - left) * 16));
        D.push(n.x1, 0.08, n.y1, NADE.blast * (1 - left * 0.12), 1, 1, 0.45, 0.15, 0.1 + 0.12 * pulse);
        D.push(n.x1, 0.09, n.y1, NADE.blast * (1 - left * 0.12), 0.05, 1, 0.4, 0.15, 0.65 + 0.3 * pulse);
      }
    }
    for (; ni < this.nades.length; ni++) this.nades[ni].visible = false;

    // Smoke clouds: big soft puffs that hide everyone in them.
    m.smokes.forEach((sm, i) => {
      if (this.rt >= sm.t1 || this.rt < sm.t0 || !near(sm.x, sm.y, 160)) return;
      const k = Math.min(1, (this.rt - sm.t0) / 1.5) * Math.min(1, (sm.t1 - this.rt) / 2);
      for (let j = 0; j < (this.low ? 9 : 16); j++) {
        const ang = j * 2.4 + i + now * 0.05 * (j % 2 ? 1 : -1);
        const d = ((j * 37) % 10) / 10;
        const rr = Math.sqrt(d) * sm.r * 0.8 * k;
        this.alpha.push(sm.x + Math.cos(ang) * rr, 1 + (j % 3) * 1.1 * k, sm.y + Math.sin(ang) * rr, (4 + (j % 4)) * (0.5 + k * 0.5), 0.74, 0.76, 0.79, 0.6 * k);
      }
    });

    // The next safe zone, a white ring on the ground; your marker, a pillar of light.
    const ns = nextShrink(m.cfg, this.rt);
    if (ns && ns.to.r > 0) D.push(ns.to.x, 0.12, ns.to.y, ns.to.r, Math.min(1, 1.1 / ns.to.r), 1, 1, 1, 0.75);
    if (this.marker) {
      const mk = this.marker;
      D.push(mk.x, 0.12, mk.y, 3 + Math.sin(now * 4), 0.25, 1, 0.69, 0.13, 0.9);
      this.beams.push(mk.x, 0, mk.y, mk.x, p.stage === 'ground' ? 30 : 420, mk.y, p.stage === 'ground' ? 0.6 : 7, 1, 0.65, 0.15, 0.55);
    }

    // Tracers and lightning bolts.
    for (const tr of this.tracers) {
      const age = now - tr.t;
      if (age > tr.life) continue;
      const k = 1 - age / tr.life;
      this.beams.push(tr.x0, tr.y0, tr.z0, tr.x1, tr.y1, tr.z1, tr.w, 1, tr.mine ? 0.92 : 0.82, tr.mine ? 0.6 : 0.55, 0.9 * k);
    }
    if (this.frameNo % 60 === 0) this.tracers = this.tracers.filter((tr) => now - tr.t < tr.life);
    for (const b of this.bolts) {
      const age = now - b.t;
      if (age > 0.25) continue;
      let seed = b.seed;
      const rnd = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
      };
      let px = b.x + (rnd() - 0.5) * 6;
      let py = 160;
      let pz = b.y + (rnd() - 0.5) * 6;
      const k = 1 - age / 0.25;
      for (let i = 0; i < 9; i++) {
        const nyv = 160 - ((i + 1) / 9) * 160;
        const nx = i === 8 ? b.x : b.x + (rnd() - 0.5) * 10 * (1 - i / 9);
        const nz = i === 8 ? b.y : b.y + (rnd() - 0.5) * 10 * (1 - i / 9);
        this.beams.push(px, py, pz, nx, nyv, nz, 0.7, 0.85, 0.9, 1, k);
        px = nx;
        py = nyv;
        pz = nz;
      }
    }
    if (this.bolts.length > 10) this.bolts = this.bolts.filter((b) => now - b.t < 0.3);

    // Particles.
    for (const pt of this.parts) {
      pt.age += dt;
      if (pt.age >= pt.life) continue;
      const dk = Math.max(0, 1 - pt.drag * dt);
      pt.vx *= dk;
      pt.vz *= dk;
      pt.vy = pt.vy * dk - pt.grav * dt;
      pt.x += pt.vx * dt;
      pt.y = Math.max(0.05, pt.y + pt.vy * dt);
      pt.z += pt.vz * dt;
      const k = pt.age / pt.life;
      const size = pt.size + pt.grow * k;
      const al = pt.a * (pt.life < 0.1 ? 1 : 1 - k);
      (pt.add ? this.add : this.alpha).push(pt.x, pt.y, pt.z, size, pt.r, pt.g, pt.b, al);
    }
    if (this.frameNo % 10 === 0) this.parts = this.parts.filter((pt) => pt.age < pt.life);
    this.alpha.end();
    this.add.end();
    this.beams.end();
    this.decals.end();
  }

  private ensureFlags(): void {
    if (this.flagPoles || this.flags.length === 0) return;
    const n = this.flags.length;
    this.flagCount = n;
    this.flagPoles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.05, 3, 5).translate(0, 1.5, 0), new THREE.MeshLambertMaterial({ color: 0xe7e2d6 }), n);
    this.flagCloth = new THREE.InstancedMesh(new THREE.BoxGeometry(0.85, 0.5, 0.03).translate(0.45, 0, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const c = new THREE.Color();
    this.flags.forEach((fl, i) => {
      this.dummyM.makeTranslation(fl.f.x, 0, fl.f.y);
      this.flagPoles?.setMatrixAt(i, this.dummyM);
      this.flagCloth?.setColorAt(i, c.set(fl.f.won ? '#ffc83d' : fl.o.body));
    });
    this.flagPoles.frustumCulled = false;
    this.flagCloth.frustumCulled = false;
    this.scene.add(this.flagPoles, this.flagCloth);
  }

  private ensureStatue(now: number): void {
    const st = this.statue;
    if (!st) return;
    const key = `${st.u}|${st.x}|${st.y}`;
    if (this.statueKey !== key) {
      this.statueKey = key;
      if (this.statueHero) {
        this.scene.remove(this.statueHero.root);
        this.statueHero.dispose();
      }
      this.statueHero = new Hero(st.o, 1);
      this.scene.add(this.statueHero.root);
      if (!this.pedestal) {
        this.pedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.4, 1.1, 20).translate(0, 0.55, 0), new THREE.MeshLambertMaterial({ color: 0xa9a69c }));
        this.scene.add(this.pedestal);
      }
      this.pedestal.position.set(st.x, 0, st.y);
    }
    if (this.statueHero) {
      this.statueHero.update({ x: st.x, y: st.y, alt: 1.1, face: -Math.PI / 2, walk: 0, move: 0, crouch: false, kick: 0, dead: -1, mode: 'ground', gun: 'rifle', t: 0, spin: 0, bounce: 0 }, 0);
      // Make it larger than life (scale around its feet).
      const r = this.statueHero.root;
      r.matrix.multiply(this.dummyM.makeScale(1.6, 1.6, 1.6));
      this.decals.push(st.x, 0.06, st.y, 3 + Math.sin(now * 2.2) * 0.2, 0.15, 1, 0.83, 0.3, 0.7);
    }
  }

  // ---------------------------------------------------------------- overlay

  private drawOverlay(ov: Overlay, now: number, dt: number, fa: Agent, fx: number, fy: number): void {
    const ctx = this.octx;
    const W = this.W;
    const H = this.H;
    const m = this.m;
    const p = m.player;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const boxes: [number, number, number, number][] = [];
    const label = (text: string, x: number, h: number, y: number, size: number, color: string, alpha: number): void => {
      const at = this.project(x, h, y);
      if (!at) return;
      const [sx, sy] = at;
      if (sx < -60 || sx > W + 60 || sy < 40 || sy > H) return;
      ctx.font = `800 ${size}px system-ui, sans-serif`;
      const half = ctx.measureText(text).width / 2 + 3;
      const box: [number, number, number, number] = [sx - half, sy - size, sx + half, sy + 3];
      if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
      boxes.push(box);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillText(text, sx + 1, sy + 1);
      ctx.fillStyle = color;
      ctx.fillText(text, sx, sy);
      ctx.globalAlpha = 1;
    };

    // Town names while you're in the air, with how crowded they'll be.
    if (p.stage !== 'ground' && this.camPos.y > 80) {
      this.w.towns.forEach((t, i) => {
        const at = this.project(t.x, 0, t.y);
        if (!at) return;
        const [sx, sy] = at;
        if (sx < -80 || sx > W + 80 || sy < 60 || sy > H - 40) return;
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
        ctx.textBaseline = 'middle';
        ctx.font = '900 12.5px system-ui, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.fillText(t.name, sx, sy - 6);
        ctx.font = '800 11px system-ui, sans-serif';
        ctx.fillStyle = n >= 10 ? '#ff9a7a' : n <= 3 ? '#8ff0b0' : '#cfd6ff';
        ctx.fillText(tag, sx, sy + 8);
        ctx.textBaseline = 'alphabetic';
      });
    }

    // Health bars and names over enemies; names over flags, the statue and crates.
    if (fa.stage === 'ground' && this.victoryAt === null) {
      const tgt = m.target >= 0 && p.alive ? m.agents[m.target] : null;
      for (const q of m.agents) {
        if (!q.alive || q.stage !== 'ground' || q === p) continue;
        const qx = this.ix(q);
        const qy = this.iy(q);
        const d = Math.hypot(qx - fx, qy - fy);
        if (d > 60) continue;
        const recent = m.t - q.hurtT < 3 && q.hurtBy === p.id;
        const at = this.project(qx, 2.15, qy);
        if (!at) continue;
        const [sx, sy] = at;
        if (recent || q === tgt) {
          const bw = 34;
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(sx - bw / 2, sy - 6, bw, 5);
          ctx.fillStyle = q.hp > 50 ? '#5dff8a' : q.hp > 25 ? '#ffd23f' : '#ff5a5a';
          ctx.fillRect(sx - bw / 2, sy - 6, (bw * Math.max(0, q.hp)) / 100, 5);
          if (q.armor > 0) {
            ctx.fillStyle = '#7fb2ff';
            ctx.fillRect(sx - bw / 2, sy - 1, (bw * q.armor) / 80, 2);
          }
        }
        if (q === tgt) {
          const r = clamp(260 / Math.max(4, d), 10, 30);
          const [cx, cy] = this.project(qx, 1.1, qy) ?? [sx, sy + 20];
          ctx.strokeStyle = 'rgba(255,80,80,0.95)';
          ctx.lineWidth = 2.2;
          for (let i = 0; i < 4; i++) {
            const an = (i / 4) * Math.PI * 2 + Math.PI / 4;
            ctx.beginPath();
            ctx.arc(cx, cy, r, an - 0.35, an + 0.35);
            ctx.stroke();
          }
        }
        if (q.tier === 3 && d < 32) label(`★ ${q.name}`, qx, 2.5, qy, 12, '#ff9a9a', 1);
      }
      const st = this.statue;
      if (st) {
        const d = Math.hypot(st.x - fx, st.y - fy);
        if (d < 45) {
          label(`👑 u/${st.u}`, st.x, 5.2, st.y, 14, '#ffd84d', d < 30 ? 1 : (45 - d) / 15);
          label(`Champion of Island #${st.no} · ${st.kills} kills`, st.x, 4.6, st.y, 11, '#f3ecd2', d < 30 ? 1 : (45 - d) / 15);
        }
      }
      for (const fl of this.flags) {
        const d = Math.hypot(fl.f.x - fx, fl.f.y - fy);
        if (d > 18) continue;
        const f = fl.f;
        const how = f.won ? '👑 won here' : `#${f.place}${f.by ? ` · ${f.bt === 3 ? '★ ' : ''}${f.by}` : f.cause === 'storm' ? ' · storm' : f.cause === 'lightning' ? ' · lightning' : f.cause === 'trap' ? ' · trap' : ''}`;
        label(`${f.u === p.name ? 'Your best today' : `u/${f.u}`} · ${how}`, f.x, 3.3, f.y, 11, f.won ? '#ffd84d' : '#ffffff', d < 12 ? 1 : (18 - d) / 6);
      }
      m.forLootNear(fx, fy, 14, (l) => {
        if (l.item === 'crate' && l.owner) label(`${l.owner}'s crate`, l.x, 1.35, l.y, 10.5, '#f3ecd2', 1);
      });
    }

    // Damage numbers.
    this.floaters = this.floaters.filter((f) => now - f.t < 0.9);
    for (const f of this.floaters) {
      const k = (now - f.t) / 0.9;
      const at = this.project(f.x, 2.3 + k * 1.2, f.y);
      if (!at) continue;
      ctx.globalAlpha = 1 - k;
      ctx.font = '900 15px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(f.text, at[0] + 1, at[1] + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, at[0], at[1]);
      ctx.globalAlpha = 1;
    }

    // Where your shots go (on the ground, alive).
    if (p.alive && p.stage === 'ground' && fa === p && this.victoryAt === null) {
      const c = Math.cos(this.yawV);
      const s = Math.sin(this.yawV);
      const at = this.project(fx + c * 22, 1.25, fy + s * 22);
      if (at) {
        const [cx, cy] = at;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          ctx.moveTo(cx + dx * 5, cy + dy * 5);
          ctx.lineTo(cx + dx * 11, cy + dy * 11);
        }
        ctx.stroke();
      }
    }

    // Aiming a grenade: the arc and where it lands.
    if (this.nadeAim && p.alive && p.stage === 'ground') {
      const na = this.nadeAim;
      const d = Math.hypot(na.x - fx, na.y - fy);
      const top = 1.6 + d * 0.22;
      ctx.strokeStyle = na.kind === 'frag' ? 'rgba(255,150,70,0.95)' : 'rgba(230,235,240,0.95)';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= 20; i++) {
        const k = i / 20;
        const at = this.project(fx + (na.x - fx) * k, 1.6 * (1 - k) + top * 4 * k * (1 - k), fy + (na.y - fy) * k);
        if (!at) continue;
        if (!started) ctx.moveTo(at[0], at[1]);
        else ctx.lineTo(at[0], at[1]);
        started = true;
      }
      ctx.stroke();
      ctx.setLineDash([]);
      const rr = na.kind === 'frag' ? NADE.blast : NADE.smokeR;
      ctx.beginPath();
      started = false;
      for (let i = 0; i <= 28; i++) {
        const an = (i / 28) * Math.PI * 2;
        const at = this.project(na.x + Math.cos(an) * rr, 0.1, na.y + Math.sin(an) * rr);
        if (!at) continue;
        if (!started) ctx.moveTo(at[0], at[1]);
        else ctx.lineTo(at[0], at[1]);
        started = true;
      }
      ctx.closePath();
      ctx.fillStyle = na.kind === 'frag' ? 'rgba(255,150,70,0.18)' : 'rgba(230,235,240,0.18)';
      ctx.fill();
      ctx.stroke();
    }

    // Your marker (distance) and the boot camp pointer.
    if (this.marker) {
      const mk = this.marker;
      const dist = Math.round(Math.hypot(mk.x - fx, mk.y - fy));
      const at = this.project(mk.x, p.stage === 'ground' ? 3 : 40, mk.y);
      if (at && at[0] > 10 && at[0] < W - 10 && at[1] > 60 && at[1] < H - 40) {
        ctx.font = '800 12px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(`📍 ${dist} m`, at[0] + 1, at[1] + 1);
        ctx.fillStyle = '#ffe2a6';
        ctx.fillText(`📍 ${dist} m`, at[0], at[1]);
      } else this.edgeArrow(this.screenAngleTo(mk.x, mk.y, fx, fy), 'rgba(255,176,32,0.95)', `${dist} m`);
    }
    if (this.coach && p.alive) {
      const c = this.coach;
      const at = this.project(c.x, 2.2, c.y);
      if (at && at[0] > 24 && at[0] < W - 24 && at[1] > 70 && at[1] < H - 210) {
        const [cx, cy] = at;
        const bob = Math.sin(now * 6) * 6;
        ctx.fillStyle = '#5dff8a';
        ctx.strokeStyle = '#0b2a14';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 4 + bob);
        ctx.lineTo(cx - 13, cy - 22 + bob);
        ctx.lineTo(cx + 13, cy - 22 + bob);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        if (c.label) {
          ctx.font = '900 14px system-ui, sans-serif';
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillText(c.label, cx + 1, cy - 29 + bob);
          ctx.fillStyle = '#d6ffe2';
          ctx.fillText(c.label, cx, cy - 30 + bob);
        }
      } else this.edgeArrow(this.screenAngleTo(c.x, c.y, fx, fy), 'rgba(93,255,138,0.95)', c.label || null);
    }

    // Bots coming for you from off screen (or from behind).
    if (p.stage === 'ground' && p.alive) {
      for (const q of m.agents) {
        if (!q.alive || q === p || q.stage !== 'ground' || !q.brain) continue;
        if (!(q.brain.tgt === p.id && m.t - q.brain.lastSeen < 1.5)) continue;
        const qx = this.ix(q);
        const qy = this.iy(q);
        const at = this.project(qx, 1, qy);
        if (at && at[0] > 20 && at[0] < W - 20 && at[1] > 70 && at[1] < H - 20) continue;
        this.edgeArrow(this.screenAngleTo(qx, qy, fx, fy), 'rgba(255,60,60,0.95)', null);
      }
    }

    // Hit direction arcs and the hit marker.
    for (const h of ov.hits) {
      const age = now - h.t;
      if (age > 1) continue;
      const ang = h.ang - this.yawV - Math.PI / 2;
      ctx.strokeStyle = `rgba(255,50,50,${0.85 * (1 - age)})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, Math.min(W, H) * 0.24, ang - 0.3, ang + 0.3);
      ctx.stroke();
    }
    const hm = now - ov.hitMarker.t;
    if (hm < 0.18 && m.target >= 0) {
      const tq = m.agents[m.target];
      const at = this.project(tq.x, 1.2, tq.y);
      if (at) {
        ctx.strokeStyle = ov.hitMarker.kill ? '#ff4040' : '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (const [dx, dy] of [
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ]) {
          ctx.moveTo(at[0] + dx * 6, at[1] + dy * 6);
          ctx.lineTo(at[0] + dx * 13, at[1] + dy * 13);
        }
        ctx.stroke();
      }
    }

    // Screen tints: low health, the storm, smoke, lightning flash, heartbeat, confetti.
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
    if (fa.alive && fa.stage === 'ground' && m.inSmoke(fa.x, fa.y)) {
      ctx.fillStyle = 'rgba(215,220,226,0.5)';
      ctx.fillRect(0, 0, W, H);
    }
    if (ov.flash > 0.01) {
      ctx.fillStyle = `rgba(235,240,255,${ov.flash})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (this.tension > 0 && p.alive) {
      const period = this.tension >= 2 ? 0.62 : 0.85;
      const pulse = Math.exp(-((now % period) / 0.11));
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(200,20,40,0)');
      g.addColorStop(1, `rgba(200,20,40,${0.12 * this.tension * pulse})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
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

  /** Screen direction (radians, 0 = right, -π/2 = up) towards a world point, relative to where you look. */
  private screenAngleTo(x: number, y: number, fx: number, fy: number): number {
    return Math.atan2(y - fy, x - fx) - this.yawV - Math.PI / 2;
  }

  private edgeArrow(ang: number, color: string, text: string | null): void {
    const ctx = this.octx;
    const W = this.W;
    const H = this.H;
    const top = 150;
    const bottom = H - 200;
    const cx = W / 2;
    const cy = (top + bottom) / 2;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const kx = c !== 0 ? (W / 2 - 22) / Math.abs(c) : Infinity;
    const ky = s !== 0 ? ((bottom - top) / 2 - 10) / Math.abs(s) : Infinity;
    const k = Math.min(kx, ky);
    const x = cx + c * k;
    const y = cy + s * k;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(-8, -10);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-8, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    if (text) {
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(text, x - c * 26 + 1, y - s * 26 + 5);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, x - c * 26, y - s * 26 + 4);
    }
  }

  destroy(): void {
    this.island.dispose();
    this.crowd.dispose();
    this.hero?.dispose();
    this.statueHero?.dispose();
    this.stormTex.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const mm = o.material;
        if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
        else mm.dispose();
      }
    });
    // (No forceContextLoss: the browser frees the context with the canvas, and forcing it can stall.)
    this.gl.dispose();
  }
}

/** Can this device draw the 3D view? */
export const has3D = (): boolean => {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
};
