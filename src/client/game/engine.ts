// The game loop: runs the match at 30 ticks a second, reads touch, mouse and keyboard,
// and turns match events into sound, haptics, the kill feed and on-screen messages.
import type { Champ, Flag } from '../../shared/api';
import { type DayConfig, islandNo, nextShrink } from '../../shared/day';
import { type Cause, CHUTE_ALT, CHUTE_VH, DT, FALL_VH, type FounderTrap, IDLE_LIMIT, Match, type MatchEvent, type MatchResult, type PlayerInput, SHIELD } from '../../shared/match';
import { type MatchStats, type MissionState, addStats, emptyStats, parseStyle } from '../../shared/progress';
import { clamp } from '../../shared/rng';
import { HEALS, ITEM_NAMES, type ItemKind, type LootKind, NADE, type NadeKind, WEAPONS, type WeaponId, isGun } from '../../shared/weapons';
import { distToSeg, nearestBush, onLand, onRoad, resolveCollisions } from '../../shared/world';
import { settings } from '../settings';
import { outfitFor } from './art';
import { audio } from './audio';
import { Coach, type CoachHud } from './coach';
import { Renderer } from './render';
import { type Overlay, STICK_R, type View } from './view';

export type GunHud = { id: WeaponId; mag: number; max: number } | null;
export type Hud = {
  stage: 'plane' | 'fall' | 'chute' | 'ground';
  over: boolean;
  won: boolean;
  quit: boolean;
  alive: number;
  kills: number;
  place: number;
  hp: number;
  armor: number;
  armorMax: number;
  shield: number;
  shieldMax: number;
  alt: number;
  doorsIn: number;
  guns: GunHud[];
  cur: number;
  reload: number;
  bandages: number;
  medkits: number;
  canHeal: boolean;
  healing: { kind: 'bandage' | 'medkit'; p: number } | null;
  trapKits: number;
  offer: ItemKind | null;
  zoneText: string;
  zoneSecs: number;
  urgent: boolean;
  outside: boolean;
  safeAng: number;
  safeDist: number;
  stage2: number;
  energy: number;
  radar: number;
  rooted: boolean;
  idle: number;
  target: { name: string; tier: number; hp: number } | null;
  /** Your landing marker or waypoint: how far, and whether you can still glide there. */
  marker: { dist: number; reach: boolean } | null;
  /** The plane is at the best point to jump for your marker. */
  jumpNow: boolean;
  paused: boolean;
  crouch: boolean;
  /** Auto-run is on: you keep running without holding the stick. */
  autoRun: boolean;
  /** Standing or crouching inside a bush. */
  inBush: boolean;
  frags: number;
  smokes: number;
  /** The grenade you're aiming right now. */
  aiming: NadeKind | null;
  /** You fell (the match may go on while you watch). */
  dead: boolean;
  /** The card right after you fall: who got you and how. */
  killcam: KillCam | null;
  /** Who you're watching after you fell. */
  watching: { name: string; tier: number; kills: number; hp: number } | null;
  /** The match ended after you fell: who won (name '' when nobody did). */
  winner: { name: string; tier: number; kills: number } | null;
  /** Time to show the victory card (a moment after you win). */
  victory: boolean;
  /** How long you lasted, in seconds. */
  survived: number;
  /** Boot camp: what to do now. */
  coach: CoachHud | null;
};

export type KillCam = {
  killer: string | null;
  tier: number;
  weapon: WeaponId | null;
  cause: Cause | null;
  /** How far away they were, in metres. */
  dist: number;
  /** Their health when you fell (0 if they went down too). */
  hp: number;
  place: number;
  kills: number;
  survived: number;
  /** Whose Founder trap caught you, if one did. */
  trap: string | null;
};

export type Toast = { id: number; text: string; tone: 'good' | 'bad' | 'info' | 'gold' };
export type FeedItem = { id: number; killer: string | null; killerTier: number; victim: string; victimTier: number; cause: Cause; w: WeaponId | null; me: 'killer' | 'victim' | null };

export type EngineOpts = {
  canvas: HTMLCanvasElement;
  cfg: DayConfig;
  name: string;
  seed: number;
  practice: boolean;
  founderTraps: FounderTrap[];
  onHud: (h: Hud) => void;
  onFeed: (f: FeedItem) => void;
  onToast: (t: Toast) => void;
  onFinish: (r: MatchResult, s: MatchStats) => void;
  /** Your result, the moment it's final (before any kill cam or celebration), so it can be saved early. */
  onResult?: (r: MatchResult, s: MatchStats) => void;
  /** Your style code (outfit, hat and parachute). */
  style?: string;
  /** Where today's Redditors fell, and yesterday's champion (a statue). */
  flags?: Flag[];
  champ?: Champ | null;
  /** Today's missions before this drop, for "mission complete" messages. */
  missions?: { day: number; list: MissionState[] } | null;
  /** Boot camp: the guided first drop. */
  bootcamp?: boolean;
  onBootcamp?: () => void;
  /** Draws the match some other way (the 3D view); the top-down map otherwise. */
  makeView?: (canvas: HTMLCanvasElement, m: Match) => View;
  autopilot?: boolean;
  timeScale?: number;
};

const p0 = (m: Match) => m.player.id;
type Touch = { id: number; ox: number; oy: number; x: number; y: number; t0: number; moved: number };
type Once = { jump: boolean; reload: boolean; swap: boolean; heal: boolean; trap: boolean; take: boolean; quit: boolean; crouch: boolean; toss: PlayerInput['toss'] };
const NO_ONCE: Once = { jump: false, reload: false, swap: false, heal: false, trap: false, take: false, quit: false, crouch: false, toss: null };
/** Aiming a grenade: from a button (drag to aim) or a key (aim with the mouse). */
type NadeAim = { kind: NadeKind; id: number; ox: number; oy: number; drag: number; ang: number; key: boolean };
/** Dragging the grenade button this far (px) throws it all the way. */
const NADE_DRAG = 110;
/** Joystick: full speed at STICK pixels from where your thumb landed, nothing within DEAD. */
const STICK = STICK_R;
const DEAD = 10;
/** How far you can glide from the plane: freefall plus parachute. */
const REACH = 380;

export class Engine {
  readonly m: Match;
  readonly r: View;
  private o: EngineOpts;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private clock = 0;
  private lastHud = 0;
  private paused = false;
  private userPaused = false;
  private destroyed = false;
  private finishAt = 0;
  private finished = false;
  private keys = new Set<string>();
  private move: Touch | null = null;
  /** Auto-run: keep running without holding the stick (3D: where the camera faces; top-down: the way you last ran). */
  private autoRun = false;
  private autoDir = 0;
  private lastDir: number | null = null;
  private autoRunTold = false;
  private fireT: (Touch & { manual: boolean; ang: number }) | null = null;
  /** 3D view: a thumb dragging on the right side to look around, or the right mouse button. */
  private look: Touch | null = null;
  private mouseLook: { x: number; y: number } | null = null;
  private mouse = { x: 0, y: 0, down: false, inside: false, downX: 0, downY: 0, downT: 0 };
  private once: Once = { ...NO_ONCE };
  private ov: Overlay = { joystick: { active: false, ox: 0, oy: 0, x: 0, y: 0 }, hits: [], hitMarker: { t: -9, kill: false }, flash: 0 };
  private toastId = 0;
  private feedId = 0;
  private hunted = 0;
  private lastLowHp = 0;
  private bestJumpT = -1;
  private cueShown = false;
  private autoMarked = false;
  private heatAt = -1;
  private nextBird = 4;
  private picks: string[] = [];
  private frameMs = 16;
  private slowFor = 0;
  private autoLow = false;
  private unsub: () => void;
  /** After you fall: the kill cam, then (if you like) watching the rest. */
  private after: { res: MatchResult; card: KillCam; at: number; mode: 'cam' | 'watch' } | null = null;
  private wantWatch = false;
  private winner: Hud['winner'] = null;
  private victoryMs = -1;
  private nade: NadeAim | null = null;
  private warned = new WeakSet<object>();
  /** What you did this drop, for missions. */
  readonly stats: MatchStats = emptyStats();
  private lastT = 0;
  private missionDone: boolean[] = [];
  private nextMissionCheck = 0;
  private coach: Coach | null = null;
  private bootDoneAt = 0;
  /** Test hook: explosions in front of you, over and over, to check how they look. */
  private boomEvery = 0;
  private lastBoom = 0;

  constructor(o: EngineOpts) {
    this.o = o;
    this.m = new Match(o.cfg, { seed: o.seed, name: o.name, founderTraps: o.founderTraps, autopilot: o.autopilot, easy: o.practice || o.bootcamp, spectate: true, bootcamp: o.bootcamp, view: o.makeView ? 'tpp' : 'top' });
    this.r = o.makeView ? o.makeView(o.canvas, this.m) : new Renderer(o.canvas, this.m);
    this.r.you = outfitFor(parseStyle(o.style));
    this.r.flags = (o.flags ?? []).filter((f) => onLand(this.m.w, f.x, f.y, 1.02)).map((f) => ({ f, o: outfitFor(parseStyle(f.st)) }));
    if (o.champ) this.placeStatue(o.champ);
    this.missionDone = o.missions ? o.missions.list.map((x) => x.done) : [];
    if (o.bootcamp) {
      this.coach = new Coach(this.m, this.r, {
        mark: (x, y) => this.setMarker(x, y, true),
        done: () => {
          this.bootDoneAt = performance.now();
          this.r.celebrate(this.clock);
          audio.win();
          this.emitHud();
        },
        touch: 'ontouchstart' in window,
      });
    }
    this.r.onStep = (q, surface, dist) => audio.step(surface, dist, q === this.m.player || q.id === this.r.focus);
    this.applySettings();
    this.unsub = settings.subscribe(() => this.applySettings());
    const c = o.canvas;
    c.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    c.addEventListener('pointerenter', this.onEnter);
    c.addEventListener('pointerleave', this.onLeave);
    c.addEventListener('contextmenu', this.prevent);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVis);
  }

  private applySettings(): void {
    const s = settings.get();
    this.r.shakeOn = s.shake;
    this.r.setLow(s.quality === 'low' || (s.quality === 'auto' && this.autoLow));
  }

  start(): void {
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
    audio.music('plane');
    this.updateHeat();
    this.emitHud();
    const n = this.r.flags.length;
    if (n > 0) this.toast(`🚩 ${n} Redditor${n === 1 ? '' : 's'} dropped here today. Flags mark where they fell.`, 'info');
    const st = this.r.statue;
    if (st) this.toast(`👑 u/${st.u}, yesterday's champion, has a statue on this island`, 'gold');
  }

  /** Yesterday's champion stands on a pedestal in the town nearest the middle of the island. */
  private placeStatue(c: Champ): void {
    const w = this.m.w;
    const towns = w.towns.slice().sort((a, b) => Math.hypot(a.x - w.cx, a.y - w.cy) - Math.hypot(b.x - w.cx, b.y - w.cy));
    const t = towns[0];
    if (!t) return;
    for (let r = 0; r < 60; r += 3) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const x = t.x + Math.cos(a) * r;
        const y = t.y + Math.sin(a) * r;
        const [rx, ry] = resolveCollisions(w, x, y, 3.5);
        if (Math.hypot(rx - x, ry - y) > 0.01 || !onLand(w, x, y, 0.95) || onRoad(w, x, y) || onRoad(w, x + 3, y) || onRoad(w, x - 3, y) || onRoad(w, x, y + 3) || onRoad(w, x, y - 3)) continue;
        this.r.statue = { x, y, u: c.u, kills: c.kills, no: islandNo(c.day), o: outfitFor(parseStyle(c.st)) };
        return;
      }
    }
  }

  /** Your stats so far, with placement and time as they stand right now. */
  private liveStats(): MatchStats {
    const m = this.m;
    const p = m.player;
    return { ...this.stats, wk: { ...this.stats.wk }, dmg: Math.round(p.dmg), place: m.won ? 1 : p.alive ? m.alive : p.place, survived: Math.floor(p.alive ? m.t : p.deathT), won: m.won ? 1 : 0 };
  }

  /**
   * 3D view: arrow keys turn the camera, and while you shoot (or simple mode does) the camera swings
   * onto the enemy you're fighting if they're roughly ahead (within about 60°). Enemies behind you
   * still need you to turn around.
   */
  private cameraHelp(dt: number, a: number): void {
    const m = this.m;
    const p = m.player;
    const k = this.keys;
    if (k.has('ArrowLeft')) this.r.turn(-dt * 260, 0);
    if (k.has('ArrowRight')) this.r.turn(dt * 260, 0);
    if (!p.alive || p.stage !== 'ground') return;
    const firing = !!this.fireT || (this.mouse.down && this.mouse.inside) || (settings.get().simple && m.target >= 0);
    if (!firing) return;
    // Right after your target goes down the camera stays put for a moment instead of swinging off
    // to the next enemy.
    if (m.t - m.lostAt < 0.6) return;
    const def = WEAPONS[m.weapon(p)];
    const range = def.id === 'fists' ? 3 : def.range;
    const yaw = this.r.yaw();
    const best = { ang: 0, off: 1.05 };
    let found = false;
    // Aim from where everyone is drawn, not where they were at the last game update, or the camera
    // would turn in little steps while it follows someone.
    const px = p.px + (p.x - p.px) * a;
    const py = p.py + (p.y - p.py) * a;
    m.forAgentsNear(p.x, p.y, range, (e) => {
      if (e === p) return;
      const ang = Math.atan2(e.py + (e.y - e.py) * a - py, e.px + (e.x - e.px) * a - px);
      let off = Math.abs(ang - yaw);
      if (off > Math.PI) off = Math.PI * 2 - off;
      if (off >= best.off || !m.canSee(p, e, range)) return;
      best.ang = ang;
      best.off = off;
      found = true;
    });
    if (found) this.r.assist(best.ang, dt, 3.4);
  }

  /** Says so when you finish one of today's missions mid-drop. */
  private checkMissions(): void {
    const ms = this.o.missions;
    if (!ms || this.o.bootcamp || this.o.autopilot) return;
    const r = addStats(ms.day, { p: ms.list.map((x) => x.progress), d: ms.list.map((x) => x.done) }, this.liveStats());
    for (const i of r.finished) {
      if (this.missionDone[i]) continue;
      this.missionDone[i] = true;
      const mi = ms.list[i];
      if (mi) {
        this.toast(`✅ Mission complete: ${mi.text} · +${mi.xp} XP`, 'gold');
        audio.cue();
        audio.haptic(50);
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.unsub();
    this.r.destroy();
    const c = this.o.canvas;
    c.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    c.removeEventListener('pointerenter', this.onEnter);
    c.removeEventListener('pointerleave', this.onLeave);
    c.removeEventListener('contextmenu', this.prevent);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVis);
    audio.silence();
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  /** The pause button: stops the match until you resume. */
  pause(p: boolean): void {
    this.userPaused = p;
    this.paused = p;
    this.last = performance.now();
    if (p) audio.silence();
    this.emitHud();
  }

  /** Leave the drop from the pause menu. It counts as being eliminated now. */
  leave(): void {
    this.once.quit = true;
    this.pause(false);
  }

  /** Runs the match ahead to time t without drawing (tests). Stops the moment you fall. */
  fastForward(t: number): void {
    while (this.m.t < t && !this.m.over && this.m.player.alive) {
      this.m.step(this.input());
      this.m.ev.length = 0;
    }
    this.r.snap();
    this.updateHeat();
    this.emitHud();
  }

  // Buttons on the HUD.
  jump(): void {
    this.once.jump = true;
  }
  reload(): void {
    this.once.reload = true;
  }
  swap(): void {
    this.once.swap = true;
  }
  heal(): void {
    this.once.heal = true;
  }
  trap(): void {
    this.once.trap = true;
  }
  take(): void {
    this.once.take = true;
  }
  crouch(): void {
    this.once.crouch = true;
  }
  /** The auto-run button: tap to keep running hands-free, tap again to stop. */
  toggleAutoRun(): void {
    audio.unlock();
    const p = this.m.player;
    if (!this.autoRun && (!p.alive || p.stage !== 'ground' || this.m.over)) return;
    this.autoRun = !this.autoRun;
    if (this.autoRun) {
      this.autoDir = this.lastDir ?? p.face;
      if (!this.autoRunTold) {
        this.autoRunTold = true;
        this.toast(this.r.tpp ? '🏃 Auto-run on. Drag the right side to steer, tap again to stop' : '🏃 Auto-run on. Push the stick to change direction, tap again to stop', 'info');
      }
    }
    audio.click();
    this.emitHud();
  }

  // ---------------------------------------------------------------- grenades

  /** A grenade button: press to aim at whoever you're fighting, drag to aim by hand, let go to throw. */
  nadeDown(kind: NadeKind, id: number, x: number, y: number): void {
    audio.unlock();
    const p = this.m.player;
    if (this.nade || !p.alive || p.stage !== 'ground') return;
    if ((kind === 'frag' ? p.frags : p.smokes) <= 0) {
      this.toast(kind === 'frag' ? 'No frag grenades. Find them in crates and on bots' : 'No smoke grenades. Find them in crates', 'info');
      return;
    }
    this.nade = { kind, id, ox: x, oy: y, drag: 0, ang: 0, key: id === -1 };
    this.aimNade();
    this.emitHud();
  }
  nadeMove(id: number, x: number, y: number): void {
    const n = this.nade;
    if (!n || n.id !== id) return;
    n.drag = Math.hypot(x - n.ox, y - n.oy);
    n.ang = Math.atan2(y - n.oy, x - n.ox);
    this.aimNade();
  }
  nadeUp(id: number, cancel = false): void {
    const n = this.nade;
    if (!n || n.id !== id) return;
    const at = this.nadePoint();
    this.nade = null;
    this.r.nadeAim = null;
    if (!cancel && at) this.once.toss = { kind: n.kind, x: at[0], y: at[1] };
    this.emitHud();
  }

  /** Where the grenade you're aiming would land. */
  private nadePoint(): [number, number] | null {
    const n = this.nade;
    const m = this.m;
    const p = m.player;
    if (!n || !p.alive || p.stage !== 'ground') return null;
    if (n.key && this.mouse.inside) {
      const [x, y] = this.r.toWorld(this.mouse.x, this.mouse.y);
      const d = Math.hypot(x - p.x, y - p.y);
      const k = d > NADE.range ? NADE.range / d : 1;
      return [p.x + (x - p.x) * k, p.y + (y - p.y) * k];
    }
    if (n.drag > 14) {
      const d = 4 + ((Math.min(n.drag, NADE_DRAG + 14) - 14) / NADE_DRAG) * (NADE.range - 4);
      return [p.x + Math.cos(n.ang) * d, p.y + Math.sin(n.ang) * d];
    }
    // A tap: at whoever you're fighting, a little ahead of them, or a good way in front of you.
    const t = m.target >= 0 ? m.agents[m.target] : null;
    if (t && t.alive && Math.hypot(t.x - p.x, t.y - p.y) <= NADE.range) return [t.x + t.vx * 0.6, t.y + t.vy * 0.6];
    return [p.x + Math.cos(p.face) * 16, p.y + Math.sin(p.face) * 16];
  }

  private aimNade(): void {
    const at = this.nadePoint();
    this.r.nadeAim = at && this.nade ? { x: at[0], y: at[1], kind: this.nade.kind } : null;
  }

  /** A frag lands near you: say so while there's still time to run. */
  private nadeWarnings(): void {
    const m = this.m;
    const p = m.player;
    if (!p.alive || p.stage !== 'ground') return;
    for (const n of m.nades) {
      if (n.done || n.kind !== 'frag' || n.owner === p.id || this.warned.has(n)) continue;
      if (Math.hypot(n.x1 - p.x, n.y1 - p.y) > NADE.blast + 2) continue;
      this.warned.add(n);
      this.toast('💣 Grenade! Get away from it', 'bad');
      audio.haptic(40);
    }
  }

  // ---------------------------------------------------------------- after you fall

  /** Kill cam: keep watching until someone wins. */
  watch(): void {
    this.wantWatch = true;
    const a = this.after;
    if (!a || a.mode === 'watch' || this.m.player.cause === 'quit') return;
    a.mode = 'watch';
    const f = this.r.focus >= 0 ? this.m.agents[this.r.focus] : null;
    if (!f || !f.alive) this.r.focus = this.pickWatch(-1);
    this.emitHud();
  }

  /** Leave the kill cam, the watching or the celebration for the results. */
  results(): void {
    if (this.finished) return;
    const m = this.m;
    const res = this.after ? this.after.res : m.won ? m.result() : null;
    if (!res) return;
    this.finished = true;
    audio.tension(0);
    this.o.onFinish(res, this.liveStats());
  }

  /** Who to watch next: whoever just won that fight, or else the bot with the most kills. */
  private pickWatch(prefer: number): number {
    const m = this.m;
    if (prefer >= 0 && m.agents[prefer].alive) return prefer;
    const f = this.r.focus >= 0 ? m.agents[this.r.focus] : m.player;
    let best = -1;
    let bk = -1;
    let bd = Infinity;
    for (const a of m.agents) {
      if (!a.alive || a === m.player) continue;
      const d = Math.hypot(a.x - f.x, a.y - f.y);
      if (a.kills > bk || (a.kills === bk && d < bd)) {
        best = a.id;
        bk = a.kills;
        bd = d;
      }
    }
    return best;
  }

  /** Test hook: go straight to the results when the drop ends. */
  debugAutoResults = false;

  /** Test hook: skip to the moment you win. */
  debugVictory(): void {
    this.m.won = true;
    this.m.over = true;
    this.m.player.place = 1;
  }

  /** Test hook: stand next to the champion's statue (or a Redditor's flag). */
  debugVisit(what: 'statue' | 'flags'): void {
    const p = this.m.player;
    const at = what === 'statue' ? this.r.statue : (this.r.flags[0]?.f ?? null);
    if (!at) return;
    p.x = p.px = at.x + 5;
    p.y = p.py = at.y + 6;
    this.r.snap();
  }

  /** Test hook: crouch in the nearest bush. */
  debugHide(): void {
    const p = this.m.player;
    const i = nearestBush(this.m.w, p.x, p.y, 300);
    if (i < 0) return;
    const b = this.m.w.bushes[i];
    p.x = p.px = b.x;
    p.y = p.py = b.y;
    p.bush = i;
    p.crouch = true;
    this.r.snap();
  }

  /** Test hook: throw a smoke 10 m ahead, or set off a frag there every 0.7 s. */
  debugThrow(kind: NadeKind): void {
    const p = this.m.player;
    if (kind === 'frag') {
      this.boomEvery = 0.7;
      return;
    }
    p.smokes = Math.max(1, p.smokes);
    this.m.throwNade(p, kind, p.x + Math.cos(p.face) * 10, p.y + Math.sin(p.face) * 10);
  }

  /** Test hook: show a grenade being aimed. */
  debugNade(): void {
    this.nade = { kind: 'frag', id: -2, ox: 0, oy: 0, drag: 70, ang: -2.2, key: false };
    this.aimNade();
  }

  /** Slow motion when you fall or win; double speed while you watch. */
  private timeWarp(now: number): number {
    if (this.victoryMs >= 0) {
      const k = (now - this.victoryMs) / 1000;
      return k < 1 ? 0.3 : Math.min(1, 0.3 + (k - 1) * 1.4);
    }
    const a = this.after;
    if (!a || this.m.player.cause === 'quit') return 1;
    if (a.mode === 'watch') return 2;
    const k = (now - a.at) / 1000;
    return k < 1.2 ? 0.35 : Math.min(1, 0.35 + (k - 1.2) * 1.3);
  }

  /** Winning, falling, the kill cam and the end of the match. */
  private endings(now: number): void {
    const m = this.m;
    const p = m.player;
    if (this.finished) return;
    if (m.won) {
      if (this.victoryMs < 0) {
        this.victoryMs = now;
        this.nade = null;
        this.r.nadeAim = null;
        this.r.celebrate(this.clock);
        this.r.tension = 0;
        audio.silence();
        audio.win();
        audio.haptic(220);
        this.finishAt = now + 7000;
        this.checkMissions();
        this.o.onResult?.(m.result(), this.liveStats());
        this.emitHud();
        if (this.debugAutoResults) this.results();
      } else if (now >= this.finishAt) this.results();
      return;
    }
    if (!p.alive && !this.after) {
      const res = m.result();
      this.checkMissions();
      this.o.onResult?.(res, this.liveStats());
      this.nade = null;
      this.r.nadeAim = null;
      this.r.tension = 0;
      audio.silence();
      audio.eliminated();
      const k = p.killer >= 0 && p.killer !== p.id ? m.agents[p.killer] : null;
      const card: KillCam = {
        killer: k ? k.name : null,
        tier: k ? k.tier : -1,
        weapon: p.killW,
        cause: p.cause,
        dist: k ? Math.round(Math.hypot(k.x - p.x, k.y - p.y)) : 0,
        hp: k && k.alive ? Math.max(1, Math.ceil(k.hp)) : 0,
        place: res.place,
        kills: p.kills,
        survived: Math.floor(res.survivedMs / 1000),
        trap: m.caughtBy,
      };
      this.after = { res, card, at: now, mode: 'cam' };
      if (this.debugAutoResults) {
        this.results();
        return;
      }
      if (p.cause === 'quit') this.finishAt = now + 1900;
      else {
        this.r.focus = k && k.alive ? k.id : -1;
        if (this.wantWatch) this.watch();
      }
      this.emitHud();
    }
    const a = this.after;
    if (!a) return;
    if (p.cause === 'quit') {
      if (now >= this.finishAt) this.results();
      return;
    }
    if (m.over) {
      if (!this.winner) {
        const w = m.agents.find((x) => x.alive && x !== p);
        this.winner = w ? { name: w.name, tier: w.tier, kills: w.kills } : { name: '', tier: -1, kills: 0 };
        if (w) this.r.focus = w.id;
        this.finishAt = now + 5200;
        this.emitHud();
      } else if (a.mode === 'watch' && now >= this.finishAt) this.results();
      return;
    }
    if (a.mode === 'watch') {
      const f = this.r.focus >= 0 ? m.agents[this.r.focus] : null;
      if (!f || !f.alive) {
        // Follow whoever got them.
        this.r.focus = this.pickWatch(f ? f.killer : -1);
        this.emitHud();
      }
    }
  }

  /** The FIRE button: hold to shoot at the nearest enemy, drag to aim by hand. */
  fireDown(id: number, x: number, y: number): void {
    audio.unlock();
    this.fireT = { id, ox: x, oy: y, x, y, manual: false, ang: 0, t0: performance.now(), moved: 0 };
  }
  fireMove(id: number, x: number, y: number): void {
    const f = this.fireT;
    if (!f || f.id !== id) return;
    if (this.r.tpp) {
      // 3D: dragging FIRE turns the camera, like dragging the right side.
      this.r.turn((x - f.x) * 0.92, (y - f.y) * 0.58);
      f.x = x;
      f.y = y;
      if (Math.hypot(x - f.ox, y - f.oy) > 12) this.r.looking = true;
      return;
    }
    f.x = x;
    f.y = y;
    const dx = x - f.ox;
    const dy = y - f.oy;
    if (Math.hypot(dx, dy) > 18) {
      f.manual = true;
      f.ang = Math.atan2(dy, dx);
    }
  }
  fireUp(id: number): void {
    if (this.fireT?.id === id) {
      this.fireT = null;
      if (!this.look && !this.mouseLook) this.r.looking = false;
    }
  }

  // ---------------------------------------------------------------- landing marker

  /** Mark where you want to land (or a waypoint on the ground). */
  setMarker(x: number, y: number, quiet = false): void {
    const w = this.m.cfg.world;
    if (!onLand(w, x, y, 1.0)) {
      this.toast('Pick a spot on the island', 'info');
      return;
    }
    this.r.marker = { x, y };
    this.cueShown = false;
    this.bestJumpT = this.jumpTimeFor(x, y);
    if (quiet) {
      this.emitHud();
      return;
    }
    audio.click();
    const p = this.m.player;
    if (p.stage === 'plane') {
      const pl = this.m.cfg.plane;
      const off = distToSeg(x, y, pl.ax, pl.ay, pl.bx, pl.by);
      if (off > REACH) this.toast('That spot is far from the flight path. You will land as close as you can.', 'bad');
      else if (this.bestJumpT > this.m.t + 1.2) this.toast('Marker set! Jump when the button says JUMP NOW', 'good');
      else this.toast('Marker set. Jump now!', 'good');
    } else if (p.stage === 'ground') this.toast('Waypoint set. Follow the orange arrow', 'good');
    this.emitHud();
  }

  clearMarker(): void {
    this.r.marker = null;
    this.bestJumpT = -1;
    this.emitHud();
  }

  /** When the plane passes closest to (x, y). */
  private jumpTimeFor(x: number, y: number): number {
    const pl = this.m.cfg.plane;
    const vx = pl.bx - pl.ax;
    const vy = pl.by - pl.ay;
    const k = clamp(((x - pl.ax) * vx + (y - pl.ay) * vy) / (vx * vx + vy * vy), 0, 1);
    return k * pl.dur;
  }

  /** Maps a tap on the big map (0–1 across its square) to the island. */
  mapToWorld(u: number, v: number): [number, number] {
    const w = this.m.cfg.world;
    const span = w.size * 0.92;
    return [w.cx + (u - 0.5) * span, w.cy + (v - 0.5) * span];
  }

  private updateHeat(): void {
    const towns = this.m.cfg.world.towns;
    const heat = towns.map(() => 0);
    for (const a of this.m.agents) {
      const b = a.brain;
      if (!a.alive || !b || a === this.m.player || a.stage === 'ground') continue;
      let best = -1;
      let bd = 170;
      towns.forEach((t, i) => {
        const d = Math.hypot(t.x - b.landX, t.y - b.landY);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      if (best >= 0) heat[best]++;
    }
    this.r.heat = heat;
  }

  /** Simple mode: pick the quietest town you can reach from the flight path. */
  private autoMarker(): void {
    const m = this.m;
    const pl = m.cfg.plane;
    const towns = m.cfg.world.towns;
    let best = -1;
    let score = Infinity;
    towns.forEach((t, i) => {
      const off = distToSeg(t.x, t.y, pl.ax, pl.ay, pl.bx, pl.by);
      if (off > REACH * 0.85) return;
      if (this.jumpTimeFor(t.x, t.y) < m.t + 2) return;
      const s = (this.r.heat[i] ?? 0) * 3 + off / 60;
      if (s < score) {
        score = s;
        best = i;
      }
    });
    if (best >= 0) {
      const t = towns[best];
      this.setMarker(t.x + 12, t.y + 12);
      this.toast(`Simple mode picked a quiet spot: ${t.name}`, 'info');
    }
  }

  // ---------------------------------------------------------------- input

  private prevent = (e: Event) => e.preventDefault();

  private onDown = (e: PointerEvent) => {
    audio.unlock();
    if (e.pointerType === 'mouse') {
      if (e.button === 0) {
        this.mouse.down = true;
        this.mouse.downX = e.clientX;
        this.mouse.downY = e.clientY;
        this.mouse.downT = performance.now();
      } else if (e.button === 2 && this.r.tpp) {
        this.mouseLook = { x: e.clientX, y: e.clientY };
        this.r.looking = true;
      }
      return;
    }
    // 3D: the right side of the screen is for looking around.
    if (this.r.tpp && !this.look && e.clientX > window.innerWidth * 0.5) {
      this.look = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), moved: 0 };
      this.r.looking = true;
      return;
    }
    if (!this.move) {
      this.move = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), moved: 0 };
      this.ov.joystick = { active: true, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
    }
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      if (this.mouseLook) {
        this.r.turn((e.clientX - this.mouseLook.x) * 0.9, (e.clientY - this.mouseLook.y) * 0.6);
        this.mouseLook = { x: e.clientX, y: e.clientY };
      }
    }
    if (this.look && e.pointerId === this.look.id) {
      this.r.turn((e.clientX - this.look.x) * 0.95, (e.clientY - this.look.y) * 0.62);
      this.look.moved = Math.max(this.look.moved, Math.hypot(e.clientX - this.look.ox, e.clientY - this.look.oy));
      this.look.x = e.clientX;
      this.look.y = e.clientY;
    }
    if (this.move && e.pointerId === this.move.id) {
      this.move.moved = Math.max(this.move.moved, Math.hypot(e.clientX - this.move.ox, e.clientY - this.move.oy));
      this.move.x = e.clientX;
      this.move.y = e.clientY;
      // Let the stick follow a thumb that drifts too far.
      const dx = this.move.x - this.move.ox;
      const dy = this.move.y - this.move.oy;
      const d = Math.hypot(dx, dy);
      if (d > STICK * 1.6) {
        this.move.ox = this.move.x - (dx / d) * STICK * 1.6;
        this.move.oy = this.move.y - (dy / d) * STICK * 1.6;
      }
      this.ov.joystick = { active: true, ox: this.move.ox, oy: this.move.oy, x: this.move.x, y: this.move.y };
    }
    this.fireMove(e.pointerId, e.clientX, e.clientY);
  };

  private onUp = (e: PointerEvent) => {
    const air = this.m.player.stage !== 'ground';
    if (this.look && e.pointerId === this.look.id) {
      // A quick tap (not a drag) in the air still marks where to land.
      if (air && this.look.moved < 12 && performance.now() - this.look.t0 < 350) {
        const [x, y] = this.r.toWorld(this.look.ox, this.look.oy);
        this.setMarker(x, y);
      }
      this.look = null;
      if (!this.fireT && !this.mouseLook) this.r.looking = false;
    }
    if (e.pointerType === 'mouse' && e.button === 2 && this.mouseLook) {
      this.mouseLook = null;
      this.r.looking = false;
    }
    if (e.pointerType === 'mouse') {
      // A click (not a drag) in the air marks where to land.
      if (this.mouse.down && air && Math.hypot(e.clientX - this.mouse.downX, e.clientY - this.mouse.downY) < 10 && performance.now() - this.mouse.downT < 400) {
        const [x, y] = this.r.toWorld(e.clientX, e.clientY);
        this.setMarker(x, y);
      }
      this.mouse.down = false;
    }
    if (this.move && e.pointerId === this.move.id) {
      // A quick tap in the air marks where to land.
      if (air && this.move.moved < 12 && performance.now() - this.move.t0 < 350) {
        const [x, y] = this.r.toWorld(this.move.ox, this.move.oy);
        this.setMarker(x, y);
      }
      this.move = null;
      this.ov.joystick = { active: false, ox: 0, oy: 0, x: 0, y: 0 };
    }
    this.fireUp(e.pointerId);
  };

  private onEnter = () => {
    this.mouse.inside = true;
  };
  private onLeave = () => {
    this.mouse.inside = false;
    this.mouse.down = false;
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    audio.unlock();
    const k = e.code;
    this.keys.add(k);
    if (k === 'Space') {
      this.once.jump = true;
      e.preventDefault();
    }
    if (k === 'KeyR') this.once.reload = true;
    if (k === 'KeyQ' || k === 'KeyE' || k === 'Digit1' || k === 'Digit2' || k === 'Tab') {
      this.once.swap = true;
      if (k === 'Tab') e.preventDefault();
    }
    if (k === 'KeyH') this.once.heal = true;
    if (k === 'KeyT') this.once.trap = true;
    if (k === 'KeyF') this.once.take = true;
    if (k === 'KeyC' || k === 'ControlLeft') this.once.crouch = true;
    // Hold G (frag) or V (smoke) to aim at the mouse, let go to throw.
    if (k === 'KeyG') this.nadeDown('frag', -1, 0, 0);
    if (k === 'KeyV') this.nadeDown('smoke', -1, 0, 0);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    const n = this.nade;
    if (n && n.key && ((e.code === 'KeyG' && n.kind === 'frag') || (e.code === 'KeyV' && n.kind === 'smoke'))) this.nadeUp(-1);
  };
  private onResize = () => this.r.resize();
  private onVis = () => {
    if (document.hidden) this.paused = true;
    else {
      this.paused = this.userPaused;
      this.last = performance.now();
    }
  };

  private input(): PlayerInput {
    const m = this.m;
    const p = m.player;
    const simple = settings.get().simple;
    let mx = 0;
    let my = 0;
    const k = this.keys;
    const tpp = this.r.tpp;
    // In 3D the arrow keys turn the camera (WASD walks).
    if (k.has('KeyA') || (!tpp && k.has('ArrowLeft'))) mx -= 1;
    if (k.has('KeyD') || (!tpp && k.has('ArrowRight'))) mx += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) my -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) my += 1;
    if (this.move) {
      const dx = this.move.x - this.move.ox;
      const dy = this.move.y - this.move.oy;
      const d = Math.hypot(dx, dy);
      if (d > DEAD) {
        // A gentle curve: a small push walks, a full push runs.
        const k = Math.pow(Math.min(1, (d - DEAD) / (STICK - DEAD)), 1.3);
        mx = (dx / d) * k;
        my = (dy / d) * k;
      }
    }
    const steering = mx !== 0 || my !== 0;
    if (this.autoRun && (!p.alive || p.stage !== 'ground' || m.over)) {
      this.autoRun = false;
      this.emitHud();
    }
    if (steering && !tpp) {
      this.lastDir = Math.atan2(my, mx);
      if (this.autoRun) this.autoDir = this.lastDir;
    }
    if (this.autoRun && !steering) {
      // 3D: straight ahead wherever the camera looks. Top-down: on the way you last pushed.
      if (tpp) my = -1;
      else {
        mx = Math.cos(this.autoDir);
        my = Math.sin(this.autoDir);
      }
    }
    // Lets the 3D camera know you're steering, so it doesn't swing round after you.
    this.r.steering = steering || this.autoRun;
    if (tpp && (mx !== 0 || my !== 0)) {
      // Up on the stick is wherever the camera faces.
      const yaw = this.r.yaw();
      const fwd = -my;
      const right = mx;
      const c = Math.cos(yaw);
      const sn = Math.sin(yaw);
      mx = c * fwd - sn * right;
      my = sn * fwd + c * right;
    }
    // In the air with nobody steering: glide towards your marker.
    const mk = this.r.marker;
    if ((p.stage === 'fall' || p.stage === 'chute') && mk && Math.abs(mx) + Math.abs(my) < 0.05) {
      const dx = mk.x - p.x;
      const dy = mk.y - p.y;
      const d = Math.hypot(dx, dy);
      const vh = p.stage === 'chute' ? CHUTE_VH : FALL_VH;
      if (d > 1) {
        const s = Math.min(1, d / (vh * 0.6)) / d;
        mx = dx * s;
        my = dy * s;
      }
    }
    let aim: number | null = null;
    let fire = false;
    let soft = false;
    if (tpp && (this.fireT || (this.mouse.down && this.mouse.inside && p.stage === 'ground'))) {
      // 3D: shoot where the camera looks; the assist locks onto an enemy close to that line.
      fire = true;
      aim = this.r.yaw();
      soft = true;
    } else if (this.fireT) {
      fire = true;
      if (this.fireT.manual) {
        aim = this.fireT.ang;
        soft = true;
      }
    } else if (this.mouse.down && this.mouse.inside && p.stage === 'ground') {
      fire = true;
      const [px, py] = this.r.toScreen(p.x, p.y);
      aim = Math.atan2(this.mouse.y - py, this.mouse.x - px);
      soft = true;
    }
    const o = this.once;
    let heal = o.heal;
    let take = o.take;
    if (simple && p.stage === 'ground' && p.alive) {
      // Patch up when it's quiet; swap to a better gun when you walk over one.
      if (!p.healKind && p.hp < 60 && m.canHeal(p) && m.t - p.hurtT > 3 && m.target < 0) heal = true;
      const offer = m.offerItem();
      const cur = m.gun(p);
      if (offer && isGun(offer) && (!cur || WEAPONS[offer].rank > WEAPONS[cur.id].rank)) take = true;
    }
    const inp: PlayerInput = { mx, my, aim, soft, fire, autoFire: simple, jump: o.jump, reload: o.reload, swap: o.swap, heal, trap: o.trap, take, quit: o.quit, crouch: o.crouch, toss: o.toss, look: tpp ? this.r.yaw() : null };
    this.once = { ...NO_ONCE };
    return inp;
  }

  // ---------------------------------------------------------------- loop

  private loop = (now: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const scale = (this.o.timeScale ?? 1) * this.timeWarp(now);
    const real = now - this.last;
    const dt = Math.min(0.1, real / 1000) * scale;
    this.last = now;
    const m = this.m;
    if (!this.paused && !m.over) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= DT && n < 8 && !m.over) {
        m.step(this.input());
        this.acc -= DT;
        n++;
      }
      if (n >= 8) this.acc = 0;
    }
    if (!this.paused) this.clock += dt;
    audio.frame();
    // Time spent hiding, for missions.
    const pl = m.player;
    if (m.t > this.lastT) {
      if (pl.alive && pl.stage === 'ground' && pl.crouch && pl.bush >= 0) this.stats.hidden += m.t - this.lastT;
      this.lastT = m.t;
    }
    if (this.coach && !this.paused) this.coach.update(dt);
    const alpha = clamp(this.acc / DT, 0, 1);
    if (this.r.tpp && !this.paused) this.cameraHelp(dt, alpha);
    if (this.clock >= this.nextMissionCheck) {
      this.nextMissionCheck = this.clock + 0.5;
      this.checkMissions();
    }
    if (this.bootDoneAt && !this.finished && now - this.bootDoneAt > 3200) {
      this.finished = true;
      this.o.onBootcamp?.();
    }
    if (this.nade) this.aimNade();
    if (this.boomEvery && this.clock - this.lastBoom > this.boomEvery) {
      this.lastBoom = this.clock;
      this.r.onEvent({ k: 'boom', a: p0(this.m), x: this.m.player.x + 9, y: this.m.player.y - 4 });
    }
    this.drain();
    this.nadeWarnings();
    this.ov.flash *= 0.85;
    this.r.frame(alpha, this.clock, this.ov);
    const p = m.player;
    if ((p.stage === 'fall' || p.stage === 'chute') && this.clock % 0.25 < dt) this.r.prewarm(p.x + p.vx * 3, p.y + p.vy * 3, 120, 1);
    if (this.clock - this.heatAt > 0.5 && p.stage !== 'ground') {
      this.heatAt = this.clock;
      this.updateHeat();
    }
    this.landingHelp();
    this.sounds(dt);
    this.watchSpeed(real);
    if (now - this.lastHud > 90) {
      this.lastHud = now;
      this.emitHud();
    }
    this.endings(now);
  };

  /** The jump cue, and simple mode's landing help. */
  private landingHelp(): void {
    const m = this.m;
    const p = m.player;
    if (p.stage !== 'plane' || this.paused) return;
    const simple = settings.get().simple;
    if (simple && !this.r.marker && !this.autoMarked && m.t > 2.5) {
      this.autoMarked = true;
      this.autoMarker();
    }
    if (this.r.marker && this.bestJumpT >= 0) {
      const now = m.t >= this.bestJumpT - 1.2 && m.t <= this.bestJumpT + 1.5;
      if (now && !this.cueShown) {
        this.cueShown = true;
        audio.cue();
        audio.haptic(40);
        this.emitHud();
      }
      if (simple && m.t >= this.bestJumpT) this.once.jump = true;
    }
  }

  /** On slow phones, switch to Smooth graphics by itself (when graphics are on Auto). */
  private watchSpeed(realMs: number): void {
    if (this.autoLow || this.paused || realMs > 250) return;
    this.frameMs += (realMs - this.frameMs) * 0.05;
    if (this.frameMs > 30 && this.m.player.stage === 'ground') this.slowFor += realMs;
    else this.slowFor = Math.max(0, this.slowFor - realMs);
    if (this.slowFor > 2500 && settings.get().quality === 'auto') {
      this.autoLow = true;
      this.applySettings();
      this.toast('Switched to Smooth graphics so the game runs better', 'info');
    }
  }

  private sounds(dt: number): void {
    const m = this.m;
    const p = m.player;
    if (this.paused) return;
    audio.engine(p.stage === 'plane' ? 1 : 0);
    audio.wind(p.stage === 'fall' ? 1 : p.stage === 'chute' ? 0.35 : 0);
    audio.storm(p.alive && p.inStorm ? 1 : 0);
    audio.air(p.stage === 'ground' && p.alive ? 1 : 0);
    if (p.stage === 'ground') audio.music('off');
    // The final few: a heartbeat, and the screen edges pulse with it.
    const tension = p.alive && p.stage === 'ground' && !m.over ? (m.alive <= 2 ? 2 : m.alive <= 3 ? 1 : 0) : 0;
    audio.tension(tension);
    this.r.tension = tension;
    // Birdsong on green islands, now and then.
    const b = m.cfg.biome;
    if (p.stage === 'ground' && (b === 'pine' || b === 'marsh') && m.cfg.twist !== 'night') {
      this.nextBird -= dt;
      if (this.nextBird <= 0) {
        this.nextBird = 5 + Math.random() * 9;
        audio.bird();
      }
    }
  }

  private toast(text: string, tone: Toast['tone'] = 'info'): void {
    this.o.onToast({ id: ++this.toastId, text, tone });
  }

  private drain(): void {
    const m = this.m;
    for (const e of m.ev) {
      this.r.onEvent(e);
      this.handle(e);
    }
    m.ev.length = 0;
    if (this.picks.length) {
      // Several things from one crate become one message.
      this.toast(`+ ${this.picks.join(', ')}`, 'good');
      this.picks = [];
    }
  }

  private handle(e: MatchEvent): void {
    const m = this.m;
    const p = m.player;
    const t = this.clock;
    // Sounds are heard from wherever the camera is (you, or whoever you're watching).
    const ear = this.r.focus >= 0 ? m.agents[this.r.focus] : p;
    const distTo = (x: number, y: number) => Math.hypot(x - ear.x, y - ear.y);
    switch (e.k) {
      case 'shot': {
        if (e.a === p.id) {
          audio.gun(e.w, 0);
          if (e.w !== 'fists' && Math.random() < 0.5) audio.casing();
          if (!e.hit) audio.impact(Math.hypot(e.x1 - p.x, e.y1 - p.y));
        } else audio.gun(e.w, distTo(e.x0, e.y0));
        break;
      }
      case 'hit': {
        if (e.v === p.id) {
          if (e.cause === 'gun' || e.cause === 'trap' || e.cause === 'blast') {
            const src = e.a >= 0 ? m.agents[e.a] : null;
            if (src) this.ov.hits.push({ ang: Math.atan2(src.y - p.y, src.x - p.x), t });
            if (this.ov.hits.length > 8) this.ov.hits.shift();
            if (e.armor && p.shield > 0) audio.shieldHit();
            else audio.hurt();
            audio.haptic(25);
          }
          if (p.hp < 30 && t - this.lastLowHp > 6 && p.alive) {
            this.lastLowHp = t;
            this.toast(p.bandages + p.medkits > 0 ? 'Low health! Get to cover and heal' : 'Low health! Break line of sight', 'bad');
          }
        } else if (e.a === p.id) {
          this.ov.hitMarker = { t, kill: false };
          audio.hitMarker();
        }
        break;
      }
      case 'kill': {
        const killer = e.a >= 0 ? m.agents[e.a] : null;
        const victim = m.agents[e.v];
        this.o.onFeed({
          id: ++this.feedId,
          killer: killer ? killer.name : null,
          killerTier: killer ? killer.tier : -2,
          victim: victim.name,
          victimTier: victim.tier,
          cause: e.cause,
          w: e.w,
          me: e.a === p.id ? 'killer' : e.v === p.id ? 'victim' : null,
        });
        audio.fall(distTo(victim.x, victim.y));
        if (e.a === p.id && e.v !== p.id) {
          const st = this.stats;
          st.kills++;
          if (e.w && isGun(e.w)) st.wk[e.w]++;
          if (e.cause === 'blast') st.nadeKills++;
          st.longest = Math.max(st.longest, Math.round(Math.hypot(victim.x - p.x, victim.y - p.y)));
          this.ov.hitMarker = { t, kill: true };
          audio.kill();
          audio.haptic(60);
          this.r.addShake(0.12);
          this.toast(`☠ You eliminated ${victim.tier === 3 ? '★ ' : ''}${victim.name}`, 'gold');
        }
        break;
      }
      case 'throw': {
        const a = m.agents[e.a];
        if (e.a === p.id || distTo(a.x, a.y) < 22) audio.toss();
        if (e.a === p.id) {
          if (e.kind === 'frag') this.stats.frags++;
          else this.stats.smokes++;
          this.coach?.threw();
        }
        break;
      }
      case 'boom': {
        const d = distTo(e.x, e.y);
        audio.boom(d);
        if (p.alive && d < NADE.blast + 4) {
          this.ov.flash = Math.max(this.ov.flash, 0.3);
          audio.haptic(90);
        }
        break;
      }
      case 'smoke':
        audio.hiss(distTo(e.x, e.y));
        break;
      case 'strike':
        audio.thunder(distTo(e.x, e.y));
        if (distTo(e.x, e.y) < 40) this.ov.flash = Math.max(this.ov.flash, 0.35);
        break;
      case 'trap':
        if (e.v !== p.id && e.owner === p.name) {
          this.stats.catches++;
          this.toast(`🪤 Your trap caught ${m.agents[e.v].name}!`, 'gold');
        }
        if (e.v === p.id) {
          audio.trap();
          audio.haptic(120);
          this.toast(e.owner ? `🪤 Caught in u/${e.owner}'s trap!` : '🪤 Bear trap! You are stuck', 'bad');
        } else if (distTo(e.x, e.y) < 50) audio.trap();
        break;
      case 'pickup':
        if (e.a === p.id) {
          this.picked(e.item);
          if (e.item === 'drop') this.stats.drops++;
          else if (e.item === 'crate') this.stats.crates++;
          else if (e.item === 'vest2') this.stats.heavy++;
        }
        break;
      case 'jump':
        if (e.a === p.id) {
          audio.jump();
          audio.music('off');
        }
        break;
      case 'chute':
        if (e.a === p.id) audio.chute();
        break;
      case 'land':
        if (e.a === p.id) {
          audio.land();
          audio.haptic(30);
          if (this.r.marker && distTo(this.r.marker.x, this.r.marker.y) <= 25) this.stats.marker = 1;
          if (this.r.marker && distTo(this.r.marker.x, this.r.marker.y) < 40) this.clearMarker();
          this.toast('Landed! Grab guns and armour. Bots fight each other too: be the last one alive', 'info');
        }
        break;
      case 'reload':
        if (e.a === p.id) audio.reload();
        break;
      case 'empty':
        audio.click();
        break;
      case 'heal':
        if (e.a === p.id) {
          audio.heal();
          this.stats.heals++;
          this.coach?.healDone();
        }
        break;
      case 'zone':
        if (e.stage >= 1) {
          audio.warn();
          this.toast(e.stage >= 6 ? '⚠ Final circle! The storm closes completely' : `⚠ The storm is closing in (${e.stage}/6)`, 'bad');
        }
        break;
      case 'drop':
        audio.drop();
        this.toast('📦 Supply drop incoming! Watch for red smoke', 'gold');
        break;
      case 'hunted':
        this.hunted++;
        if (this.hunted <= 3) this.toast(this.hunted === 1 ? '🎯 A bot is hunting you. Keep moving' : '🎯 Another hunter is on your trail', 'bad');
        break;
      case 'idle':
        if (e.level === 1) {
          audio.alarm();
          this.toast(`Move! Bots can hear you (${IDLE_LIMIT - 6}s)`, 'bad');
        } else if (e.level === 2) {
          audio.alarm();
          this.toast('🎯 You stood still too long. They know where you are!', 'bad');
        }
        break;
    }
  }

  private picked(item: LootKind): void {
    audio.pickup(isGun(item));
    if (item === 'drop') this.toast('📦 Supply drop: heavy vest, medkit and a top gun!', 'gold');
    else if (item === 'radar') this.toast('📡 Radar: enemies and traps show up for 25 s', 'good');
    else if (item === 'energy') this.toast('⚡ Energy drink: faster for 10 s', 'good');
    else if (item !== 'crate') {
      const name = ITEM_NAMES[item];
      if (!this.picks.includes(name)) this.picks.push(name);
    }
  }

  private emitHud(): void {
    const m = this.m;
    const p = m.player;
    const t = m.t;
    const ns = nextShrink(m.cfg, t);
    let zoneText = 'Final circle';
    let zoneSecs = 0;
    if (ns) {
      if (t < ns.t0) {
        zoneText = 'Storm moves in';
        zoneSecs = Math.ceil(ns.t0 - t);
      } else {
        zoneText = 'Storm moving';
        zoneSecs = Math.ceil(ns.t1 - t);
      }
    }
    const safe = ns ? ns.to : m.zone();
    const g = m.gun(p);
    const reload = p.reloadEnd > 0 && g ? clamp(1 - (p.reloadEnd - t) / WEAPONS[g.id].reload, 0, 1) : -1;
    const tgt = m.target >= 0 && p.alive ? m.agents[m.target] : null;
    const a = this.after;
    const f = a && a.mode === 'watch' && this.r.focus >= 0 ? m.agents[this.r.focus] : null;
    const mk = this.r.marker;
    let marker: Hud['marker'] = null;
    if (mk) {
      const dist = Math.hypot(mk.x - p.x, mk.y - p.y);
      let reach = true;
      const pl = m.cfg.plane;
      if (p.stage === 'plane') reach = distToSeg(mk.x, mk.y, pl.ax, pl.ay, pl.bx, pl.by) <= REACH;
      else if (p.stage === 'fall') reach = dist <= ((p.alt - CHUTE_ALT) / 46) * FALL_VH + (CHUTE_ALT / 9) * CHUTE_VH + 10;
      else if (p.stage === 'chute') reach = dist <= (p.alt / 9) * CHUTE_VH + 8;
      marker = { dist: Math.round(dist), reach };
    }
    const h: Hud = {
      stage: p.stage,
      over: m.over,
      won: m.won,
      quit: p.cause === 'quit',
      alive: m.alive,
      kills: p.kills,
      place: m.won ? 1 : p.alive ? m.alive : p.place,
      hp: Math.max(0, p.hp),
      armor: p.armor,
      armorMax: p.armorMax,
      shield: p.shield,
      shieldMax: SHIELD.max,
      alt: Math.round(p.alt),
      doorsIn: Math.max(0, Math.ceil(m.cfg.plane.dur - t)),
      guns: p.guns.map((x) => (x ? { id: x.id, mag: x.mag, max: WEAPONS[x.id].mag } : null)),
      cur: p.cur,
      reload,
      bandages: p.bandages,
      medkits: p.medkits,
      canHeal: m.canHeal(p),
      healing: p.healKind ? { kind: p.healKind, p: clamp(1 - (p.healEnd - t) / HEALS[p.healKind].time, 0, 1) } : null,
      trapKits: m.trapKits,
      offer: m.offerItem(),
      zoneText,
      zoneSecs,
      urgent: ns ? t >= ns.t0 || ns.t0 - t < 15 : true,
      outside: p.alive && p.stage === 'ground' && p.inStorm,
      safeAng: Math.atan2(safe.y - p.y, safe.x - p.x),
      safeDist: Math.max(0, Math.round(Math.hypot(safe.x - p.x, safe.y - p.y) - safe.r)),
      stage2: m.stage,
      energy: Math.max(0, Math.ceil(p.energyEnd - t)),
      radar: Math.max(0, Math.ceil(p.radarEnd - t)),
      rooted: t < p.rootEnd,
      idle: m.idleLevel,
      target: tgt && tgt.alive ? { name: tgt.name, tier: tgt.tier, hp: tgt.hp } : null,
      marker,
      jumpNow: p.stage === 'plane' && !!mk && this.bestJumpT >= 0 && t >= this.bestJumpT - 1.2 && t <= this.bestJumpT + 1.5,
      paused: this.userPaused,
      crouch: p.crouch,
      autoRun: this.autoRun,
      inBush: p.alive && p.stage === 'ground' && p.bush >= 0,
      frags: p.frags,
      smokes: p.smokes,
      aiming: this.nade ? this.nade.kind : null,
      dead: !p.alive,
      killcam: a && a.mode === 'cam' && p.cause !== 'quit' ? a.card : null,
      watching: f && f.alive ? { name: f.name, tier: f.tier, kills: f.kills, hp: Math.ceil(f.hp) } : null,
      winner: this.winner,
      victory: this.victoryMs >= 0 && performance.now() - this.victoryMs > 1500,
      survived: Math.floor(p.alive ? t : p.deathT),
      coach: this.coach ? this.coach.hud() : null,
    };
    this.o.onHud(h);
  }

  /** Draws the minimap (or the big map) into a canvas. */
  drawMap(c: HTMLCanvasElement, big: boolean): void {
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const m = this.m;
    const p = m.player;
    const W = c.width;
    const H = c.height;
    const w = m.cfg.world;
    // The minimap shows 360 m around you; the big map the whole island.
    const span = big ? w.size * 0.92 : p.stage === 'ground' ? 360 : 900;
    const s = Math.min(W, H) / span;
    // After you fall, the map follows whoever you're watching.
    const me = this.r.focus >= 0 ? m.agents[this.r.focus] : p;
    const cx = big ? w.cx : me.x;
    const cy = big ? w.cy : me.y;
    const tx = (x: number) => (x - cx) * s + W / 2;
    const ty = (y: number) => (y - cy) * s + H / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#16303f';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(s, 0, 0, s, W / 2 - cx * s, H / 2 - cy * s);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.r.overviewImage, 0, 0, w.size, w.size);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Storm and next circle.
    const z = m.zone();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.arc(tx(z.x), ty(z.y), Math.max(0, z.r * s), 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(90,40,170,0.45)';
    ctx.fill('evenodd');
    ctx.restore();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = big ? 2.5 : 1.6;
    ctx.beginPath();
    ctx.arc(tx(z.x), ty(z.y), Math.max(0, z.r * s), 0, Math.PI * 2);
    ctx.stroke();
    const ns = nextShrink(m.cfg, m.t);
    if (ns && ns.to.r > 0) {
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(tx(ns.to.x), ty(ns.to.y), ns.to.r * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Plane route.
    if (p.stage === 'plane') {
      const pl = m.cfg.plane;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(tx(pl.ax), ty(pl.ay));
      ctx.lineTo(tx(pl.bx), ty(pl.by));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Town names on the big map, with how crowded they are before landing.
    if (big) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      w.towns.forEach((t, i) => {
        const n = p.stage === 'ground' ? -1 : (this.r.heat[i] ?? 0);
        ctx.font = '900 15px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillText(t.name, tx(t.x) + 1, ty(t.y) + 1);
        ctx.fillStyle = '#fff';
        ctx.fillText(t.name, tx(t.x), ty(t.y));
        if (n >= 0) {
          ctx.font = '800 12px system-ui, sans-serif';
          ctx.fillStyle = n >= 10 ? '#ff9a7a' : n <= 3 ? '#8ff0b0' : '#dfe4ff';
          ctx.fillText(n >= 10 ? `🔥 ${n}` : n <= 3 ? '🌿 quiet' : `${n} bots`, tx(t.x), ty(t.y) + 16);
        }
      });
    }
    // Redditors' flags and the champion's statue (big map only).
    if (big) {
      for (const { f, o } of this.r.flags) {
        const x = tx(f.x);
        const y = ty(f.y);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - 9);
        ctx.stroke();
        ctx.fillStyle = f.won ? '#ffc83d' : o.body;
        ctx.fillRect(x, y - 9, 6, 4);
      }
      const st = this.r.statue;
      if (st) {
        ctx.font = '16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('👑', tx(st.x), ty(st.y));
      }
    }
    // Supply drops.
    for (const l of m.loot) {
      if (l.item !== 'drop' || l.taken) continue;
      ctx.fillStyle = '#ff4f4f';
      ctx.fillRect(tx(l.x) - 4, ty(l.y) - 4, 8, 8);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tx(l.x) - 4, ty(l.y) - 4, 8, 8);
    }
    // Radar: enemies near you.
    if (m.t < p.radarEnd || m.idleLevel === 2) {
      for (const q of m.agents) {
        if (!q.alive || q === p || q.stage !== 'ground' || Math.hypot(q.x - p.x, q.y - p.y) > 160) continue;
        ctx.fillStyle = q.tier === 3 ? '#ff4f4f' : '#ff9a9a';
        ctx.beginPath();
        ctx.arc(tx(q.x), ty(q.y), 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (m.trapPlaced) {
      ctx.fillStyle = '#ffb020';
      ctx.beginPath();
      ctx.arc(tx(m.trapPlaced[0]), ty(m.trapPlaced[1]), 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Your marker.
    const mk = this.r.marker;
    if (mk) {
      ctx.strokeStyle = '#ffb020';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(tx(p.x), ty(p.y));
      ctx.lineTo(tx(mk.x), ty(mk.y));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffb020';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(tx(mk.x), ty(mk.y), big ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // 3D: which way the camera looks, as a soft wedge.
    if (this.r.tpp) {
      const yaw = this.r.yaw();
      const g = ctx.createRadialGradient(tx(me.x), ty(me.y), 2, tx(me.x), ty(me.y), big ? 60 : 34);
      g.addColorStop(0, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(tx(me.x), ty(me.y));
      ctx.arc(tx(me.x), ty(me.y), big ? 60 : 34, yaw - 0.55, yaw + 0.55);
      ctx.closePath();
      ctx.fill();
    }
    // You (or whoever you're watching, in white).
    const ang = me.stage === 'ground' ? me.face : Math.atan2(me.vy, me.vx) || me.face;
    ctx.save();
    ctx.translate(tx(me.x), ty(me.y));
    ctx.rotate(ang);
    ctx.fillStyle = me === p ? '#ffb020' : '#ffffff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -5.5);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-5, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
