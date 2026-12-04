// Boot camp: a guided first drop. The coach watches the match, says what to do next, and points at it
// (in the world, or at a button on the screen).
import { nextShrink } from '../../shared/day';
import type { Agent, Match } from '../../shared/match';
import { clamp } from '../../shared/rng';
import { WEAPONS } from '../../shared/weapons';
import { distToSeg, nearestBush, onLand, resolveCollisions } from '../../shared/world';
import type { View } from './view';

export type CoachUi = 'jump' | 'fire' | 'heal' | 'crouch' | 'frag' | null;
export type CoachHud = { n: number; of: number; title: string; text: string; ui: CoachUi; done: boolean };

type Step = 'jump' | 'glide' | 'loot' | 'fight' | 'heal' | 'hide' | 'nade' | 'storm' | 'done';
const STEPS: Step[] = ['jump', 'glide', 'loot', 'fight', 'heal', 'hide', 'nade', 'storm'];

type Hooks = { mark: (x: number, y: number) => void; done: () => void; touch: boolean };

export class Coach {
  step: Step = 'jump';
  private m: Match;
  private r: View;
  private h: Hooks;
  private marked = false;
  private gun = -1;
  private foe = -1;
  private foeAt = 0;
  private bush = -1;
  private still = 0;
  private inside = 0;
  private thrown = false;
  private healed = false;
  private finished = false;

  constructor(m: Match, r: View, h: Hooks) {
    this.m = m;
    this.r = r;
    this.h = h;
  }

  /** The player threw a grenade. */
  threw(): void {
    this.thrown = true;
  }

  /** The player finished using a bandage or medkit. */
  healDone(): void {
    this.healed = true;
  }

  private go(s: Step): void {
    this.step = s;
    this.r.coach = null;
    this.r.glowLoot = -1;
    this.still = 0;
  }

  /** A free spot on land about `d` metres from (x, y), with a clear line back to it. */
  private spotNear(x: number, y: number, d: number): [number, number] | null {
    const m = this.m;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + 0.4;
      const sx = x + Math.cos(a) * d;
      const sy = y + Math.sin(a) * d;
      if (!onLand(m.w, sx, sy, 0.97)) continue;
      const [rx, ry] = resolveCollisions(m.w, sx, sy, 0.8);
      if (Math.hypot(rx - sx, ry - sy) > 0.01 || !m.clearLine(x, y, sx, sy)) continue;
      return [sx, sy];
    }
    return null;
  }

  /** Puts a rookie with a pistol near you and sends it your way. */
  private sendFoe(p: Agent, d: number): void {
    const m = this.m;
    const at = this.spotNear(p.x, p.y, d) ?? this.spotNear(p.x, p.y, d * 0.6);
    if (!at) return;
    let a = this.foe >= 0 ? m.agents[this.foe] : null;
    if (!a || !a.alive) {
      a = m.agents.find((q) => q.alive && q !== p && q.brain !== null) ?? null;
      if (!a) return;
    }
    a.x = a.px = at[0];
    a.y = a.py = at[1];
    a.vx = a.vy = 0;
    a.stage = 'ground';
    a.alt = 0;
    a.landT = m.t;
    a.hp = 100;
    a.guns = [{ id: 'pistol', mag: WEAPONS.pistol.mag }, null];
    a.cur = 0;
    if (a.brain) a.brain.hunt = true;
    this.foe = a.id;
    this.foeAt = m.t;
  }

  update(dt: number): void {
    const m = this.m;
    const p = m.player;
    if (this.finished || !p.alive) return;
    const cfg = m.cfg;
    switch (this.step) {
      case 'jump': {
        if (!this.marked) {
          // A town the plane reaches soon, close to the flight path.
          this.marked = true;
          const pl = cfg.plane;
          const vx = pl.bx - pl.ax;
          const vy = pl.by - pl.ay;
          let best: [number, number] | null = null;
          let bt = Infinity;
          for (const t of m.w.towns) {
            if (distToSeg(t.x, t.y, pl.ax, pl.ay, pl.bx, pl.by) > 240) continue;
            const k = clamp(((t.x - pl.ax) * vx + (t.y - pl.ay) * vy) / (vx * vx + vy * vy), 0, 1) * pl.dur;
            if (k < 6 || k > bt) continue;
            bt = k;
            best = [t.x + 10, t.y + 10];
          }
          if (best) this.h.mark(best[0], best[1]);
        }
        if (p.stage !== 'plane') this.go('glide');
        break;
      }
      case 'glide':
        if (p.stage === 'ground') {
          this.go('loot');
          const at = this.spotNear(p.x, p.y, 7) ?? this.spotNear(p.x, p.y, 4);
          if (at) {
            this.gun = m.addLoot(at[0], at[1], 'rifle', -1, m.t);
            this.r.glowLoot = this.gun;
          }
        }
        break;
      case 'loot': {
        const l = this.gun >= 0 ? m.loot[this.gun] : null;
        const armed = p.guns.some((g) => g && g.id !== 'pistol');
        if (!l || l.taken || armed) {
          this.go('fight');
          this.sendFoe(p, 22);
        } else this.r.coach = { x: l.x, y: l.y, label: 'Rifle' };
        break;
      }
      case 'fight': {
        const f = this.foe >= 0 ? m.agents[this.foe] : null;
        if (!f) {
          this.sendFoe(p, 22);
          break;
        }
        if (!f.alive) {
          this.go(p.hp < 74 && (p.bandages > 0 || p.medkits > 0) ? 'heal' : 'hide');
          break;
        }
        this.r.coach = { x: f.x, y: f.y, label: f.name };
        // If it wanders off, bring it back.
        if (m.t - this.foeAt > 18 && Math.hypot(f.x - p.x, f.y - p.y) > 30) this.sendFoe(p, 14);
        break;
      }
      case 'heal':
        if (this.healed || p.hp >= 74 || (p.bandages === 0 && p.medkits === 0)) this.go('hide');
        break;
      case 'hide': {
        if (this.bush < 0 || Math.hypot(m.w.bushes[this.bush].x - p.x, m.w.bushes[this.bush].y - p.y) > 90) this.bush = nearestBush(m.w, p.x, p.y, 90);
        const b = this.bush >= 0 ? m.w.bushes[this.bush] : null;
        if (p.crouch && p.bush >= 0) {
          this.still += dt;
          this.r.coach = null;
          if (this.still > 1.2) {
            this.go('nade');
            p.frags = Math.max(1, p.frags);
          }
        } else {
          this.still = 0;
          this.r.coach = b && p.bush < 0 ? { x: b.x, y: b.y, label: 'Bush' } : null;
        }
        if (!b && p.bush < 0) {
          // No bush nearby: skip ahead rather than get stuck.
          this.go('nade');
          p.frags = Math.max(1, p.frags);
        }
        break;
      }
      case 'nade':
        if (this.thrown) this.go('storm');
        break;
      case 'storm': {
        const ns = nextShrink(cfg, m.t);
        const z = ns ? ns.to : m.zone();
        const d = Math.hypot(p.x - z.x, p.y - z.y);
        if (d < z.r - 4) {
          this.inside += dt;
          this.r.coach = null;
        } else {
          this.inside = 0;
          this.r.coach = { x: z.x, y: z.y, label: 'Safe zone' };
        }
        if (this.inside > 1.5) {
          this.go('done');
          this.finished = true;
          this.h.done();
        }
        break;
      }
      case 'done':
        break;
    }
  }

  hud(): CoachHud {
    const p = this.m.player;
    const move = this.h.touch ? 'Drag anywhere on the screen to walk.' : 'Walk with WASD or the arrow keys.';
    const n = Math.min(STEPS.length, STEPS.indexOf(this.step) + 1 || STEPS.length);
    const of = STEPS.length;
    const base = { n, of, done: false };
    switch (this.step) {
      case 'jump':
        return { ...base, title: 'Jump out of the plane', text: 'We marked a quiet town for you. Tap JUMP when the button glows gold.', ui: 'jump' };
      case 'glide':
        return { ...base, title: 'Fly to the marker', text: p.stage === 'chute' ? 'Your parachute opened by itself. You glide to the marker, or drag to steer.' : 'You fly to the marker by yourself. Drag to steer if you like.', ui: null };
      case 'loot':
        return { ...base, title: 'Grab a gun', text: `Walk over the glowing rifle to pick it up. ${move}`, ui: null };
      case 'fight':
        return { ...base, title: 'Take down the rookie', text: 'Hold FIRE to shoot. Aim assist points your gun at the nearest enemy. Keep moving!', ui: 'fire' };
      case 'heal':
        return { ...base, title: 'Patch yourself up', text: 'You are hurt. Tap the green + to heal, and wait a moment while it works.', ui: 'heal' };
      case 'hide':
        return p.bush >= 0
          ? { ...base, title: 'Hide in a bush', text: 'You are in a bush. Now tap crouch: bots walking past won’t see you.', ui: 'crouch' }
          : { ...base, title: 'Hide in a bush', text: `Walk into the bush the arrow points at. ${move}`, ui: null };
      case 'nade':
        return { ...base, title: 'Throw a grenade', text: 'Tap the grenade button to throw it ahead, or drag it to aim, then let go.', ui: 'frag' };
      case 'storm':
        return { ...base, title: 'Beat the storm', text: 'In every match the storm closes in. Get inside the white circle and stay there.', ui: null };
      default:
        return { ...base, n: of, title: 'Boot camp complete!', text: 'You know the basics. Now go and be the last one standing.', ui: null, done: true };
    }
  }
}
