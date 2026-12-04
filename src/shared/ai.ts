// How the bots play: four skill tiers, from rookies up to "specially trained" elites.
// They loot, rotate with the storm, hunt by sound, fight with cover and strafing, heal,
// dodge lightning, and some of them are sent after you.
import { nextShrink, stormDps, zoneAt } from './day';
import type { Agent, Loot, Match } from './match';
import { clamp } from './rng';
import { ARMOR, type LootKind, MAX_FRAGS, MAX_SMOKES, NADE, RUN_SPEED, WEAPONS, isGun } from './weapons';
import { clampToLand, distToSeg, nearestBush, onLand } from './world';

export type TierDef = {
  name: string;
  /** Seconds from spotting someone to the first shot. */
  react: number;
  /** Aim wobble (radians, one standard deviation). */
  aimErr: number;
  /** How far behind a moving target they aim (seconds). */
  lag: number;
  /** How far away they notice people (metres). */
  range: number;
  /** How far away they hear gunfire. */
  hear: number;
  /** How early they head for the next circle (seconds). */
  zoneLead: number;
  healAt: number;
  /** 0–1: how keen they are to push a fight. */
  aggro: number;
  /** 0–1: side-stepping while shooting. */
  strafe: number;
  /** Seconds between decisions. */
  think: number;
  /** Chance to dodge a lightning strike. */
  dodge: number;
  /** Chance to spot a trap and step around it. */
  trapAvoid: number;
  /** Opens fire on someone who hasn't noticed them out to this many times the gun's best distance. */
  engage: number;
  /** Backs off when outnumbered or hurt, like a careful human. */
  careful: boolean;
};

export const TIERS: TierDef[] = [
  { name: 'Rookie', react: 0.8, aimErr: 0.13, lag: 0.3, range: 30, hear: 55, zoneLead: 3, healAt: 30, aggro: 0.35, strafe: 0.15, think: 0.3, dodge: 0.1, trapAvoid: 0, engage: 2, careful: false },
  { name: 'Regular', react: 0.55, aimErr: 0.09, lag: 0.22, range: 36, hear: 70, zoneLead: 10, healAt: 40, aggro: 0.5, strafe: 0.4, think: 0.22, dodge: 0.35, trapAvoid: 0.2, engage: 2, careful: false },
  { name: 'Veteran', react: 0.4, aimErr: 0.06, lag: 0.16, range: 44, hear: 85, zoneLead: 16, healAt: 50, aggro: 0.62, strafe: 0.7, think: 0.16, dodge: 0.6, trapAvoid: 0.5, engage: 2.2, careful: false },
  { name: 'Elite', react: 0.28, aimErr: 0.04, lag: 0.11, range: 52, hear: 100, zoneLead: 22, healAt: 55, aggro: 0.75, strafe: 0.9, think: 0.12, dodge: 0.85, trapAvoid: 0.8, engage: 2.4, careful: false },
];
/** The autopilot that stands in for a strong human player in tests. */
export const PRO: TierDef = { name: 'Pro', react: 0.3, aimErr: 0.045, lag: 0.1, range: 45, hear: 110, zoneLead: 25, healAt: 80, aggro: 0.45, strafe: 0.95, think: 0.1, dodge: 0.9, trapAvoid: 0.6, engage: 1.4, careful: true };

/** Bots aim this much worse at you than at each other: you are hard to read. */
export const PLAYER_DODGE = 1.6;

export type Goal = 'none' | 'loot' | 'zone' | 'hunt' | 'wander' | 'heard';

export type Brain = {
  d: TierDef;
  next: number;
  tgt: number;
  seenAt: number;
  trackT: number;
  lastSeen: number;
  lx: number;
  ly: number;
  push: boolean;
  hurtBy: number;
  goal: Goal;
  gx: number;
  gy: number;
  gLoot: number;
  hold: number;
  sDir: number;
  sT: number;
  stuckT: number;
  sx: number;
  sy: number;
  detourEnd: number;
  dAng: number;
  hunt: boolean;
  heardT: number;
  hx: number;
  hy: number;
  landX: number;
  landY: number;
  jumpAt: number;
  rotating: boolean;
};

const gauss = (R: () => number): number => (R() + R() + R() - 1.5) * 2;

export const initBrain = (m: Match, d: TierDef, quiet = false): Brain => {
  const R = m.R;
  const w = m.w;
  const p = m.cfg.plane;
  // Where to land: towns under the flight path are the hot drops.
  const towns = w.towns;
  let tx: number;
  let ty: number;
  const roll = R();
  if (towns.length && (roll < 0.86 || quiet)) {
    const byLine = towns.map((tw, i) => ({ i, d: distToSeg(tw.x, tw.y, p.ax, p.ay, p.bx, p.by) })).sort((u, v) => u.d - v.d);
    const calm = byLine.slice(Math.min(2, byLine.length - 1));
    const town = quiet
      ? towns[calm[Math.floor(R() * calm.length)].i]
      : roll < 0.3
        ? towns[byLine[Math.floor(R() * Math.min(2, byLine.length))].i]
        : towns[Math.floor(R() * towns.length)];
    tx = town.x + (R() - 0.5) * 110;
    ty = town.y + (R() - 0.5) * 110;
  } else {
    const an = R() * Math.PI * 2;
    const rr = Math.sqrt(R()) * w.base * 0.85;
    tx = w.cx + Math.cos(an) * rr;
    ty = w.cy + Math.sin(an) * rr;
  }
  [tx, ty] = clampToLand(w, tx, ty, 0.9);
  // Jump where the plane passes closest; aim as far as the glide allows.
  const vx = p.bx - p.ax;
  const vy = p.by - p.ay;
  const k = clamp(((tx - p.ax) * vx + (ty - p.ay) * vy) / (vx * vx + vy * vy), 0, 1);
  const jx = p.ax + vx * k;
  const jy = p.ay + vy * k;
  const reach = 330;
  const dd = Math.hypot(tx - jx, ty - jy);
  if (dd > reach) {
    tx = jx + ((tx - jx) * reach) / dd;
    ty = jy + ((ty - jy) * reach) / dd;
    [tx, ty] = clampToLand(w, tx, ty, 0.9);
  }
  const jumpAt = clamp(k * p.dur + (R() - 0.5) * 2.5, 1 + R() * 1.5, p.dur - 0.1);
  return {
    d, next: 0, tgt: -1, seenAt: 0, trackT: 0, lastSeen: -99, lx: 0, ly: 0, push: false, hurtBy: -1,
    goal: 'none', gx: tx, gy: ty, gLoot: -1, hold: 0, sDir: 1, sT: 0, stuckT: 0, sx: 0, sy: 0,
    detourEnd: 0, dAng: 0, hunt: false, heardT: -99, hx: 0, hy: 0, landX: tx, landY: ty, jumpAt, rotating: false,
  };
};

const gearScore = (x: Agent): number => {
  let r = 0;
  for (const g of x.guns) if (g) r = Math.max(r, WEAPONS[g.id].rank);
  return r * 25 + x.armor * 0.5 + x.hp * 0.5;
};

const bestRank = (a: Agent): number => {
  let r = 0;
  for (const g of a.guns) if (g) r = Math.max(r, WEAPONS[g.id].rank);
  return r;
};

const lootNeed = (a: Agent): number => {
  let need = 0;
  const r = bestRank(a);
  if (!a.guns[0] && !a.guns[1]) need += 3;
  else if (r < 3) need += 1;
  if (!a.guns[0] || !a.guns[1]) need += 0.5;
  if (a.armor < 30) need += 1;
  if (a.bandages + a.medkits * 3 < 4) need += 0.7;
  return need;
};

/** How much a bot wants this loot (a crate is worth its best item). */
const worth = (a: Agent, l: Loot, aggro: number): number => {
  if (l.item !== 'crate') return lootValue(a, l.item, aggro);
  let best = 0;
  for (const c of l.contents ?? []) best = Math.max(best, lootValue(a, c.item, aggro));
  return best > 0 ? best + 0.3 : 0;
};

const lootValue = (a: Agent, item: LootKind, aggro: number): number => {
  if (item === 'crate') return 0;
  if (isGun(item)) {
    if (a.guns.some((g) => g?.id === item)) return 0;
    const r = WEAPONS[item].rank;
    if (a.guns.includes(null)) return 2 + r;
    let worst = 9;
    for (const g of a.guns) if (g) worst = Math.min(worst, WEAPONS[g.id].rank);
    return r > worst ? 1 + r - worst : 0;
  }
  if (item === 'vest1' || item === 'vest2') return ARMOR[item] > a.armor + 2 ? 1.5 + ARMOR[item] / 80 : 0;
  if (item === 'bandage') return a.bandages < 8 ? (a.bandages < 3 ? 1.2 : 0.4) : 0;
  if (item === 'medkit') return a.medkits < 3 ? 1.3 : 0;
  if (item === 'energy') return 0.5;
  if (item === 'radar') return 0.1;
  if (item === 'frag') return a.frags < MAX_FRAGS ? 1.1 : 0;
  if (item === 'smoke') return a.smokes < MAX_SMOKES ? 0.5 : 0;
  return aggro > 0.5 ? 6 : 3;
};

const chooseGoal = (m: Match, a: Agent, b: Brain): void => {
  const t = m.t;
  const d = b.d;
  const R = m.R;
  const z = zoneAt(m.cfg, t);
  const sh = nextShrink(m.cfg, t);
  const safe = sh ? sh.to : z;
  const dz = Math.hypot(a.x - z.x, a.y - z.y);
  const dsafe = Math.hypot(a.x - safe.x, a.y - safe.y);
  const outside = dz > z.r - 4;
  const timeTo = sh ? Math.max(0, sh.t0 - t) : 0;
  const travel = Math.max(0, dsafe - safe.r * 0.9) / RUN_SPEED;
  const geared = bestRank(a) >= 3 || m.stage >= 2;
  const late = sh !== null && dsafe > safe.r * (b.rotating ? 0.6 : 0.85) && timeTo < d.zoneLead * (geared ? 1 : 0.35) + travel;
  const unarmed = !a.guns[0] && !a.guns[1];
  // Early storms only sting: keep looting unless it really hurts.
  const hurts = outside && (stormDps(m.cfg, t) >= 2.5 || dz > z.r + 60 || a.hp < 60 || geared);
  if (hurts || (late && !unarmed)) {
    b.rotating = true;
    // Grab anything good on the way.
    if (lootNeed(a) >= 1) {
      let near = -1;
      let nv = geared ? 1.4 : 0.9;
      m.forLootNear(a.x, a.y, geared ? 16 : 30, (l) => {
        if (l.spawnT > t) return;
        const v = worth(a, l, d.aggro);
        if (v > nv) {
          nv = v;
          near = l.id;
        }
      });
      if (near >= 0) {
        b.goal = 'loot';
        b.gLoot = near;
        b.gx = m.loot[near].x;
        b.gy = m.loot[near].y;
        return;
      }
    }
    b.goal = 'zone';
    if (dsafe < 1) {
      b.gx = safe.x;
      b.gy = safe.y;
    } else {
      const k = Math.min(1, (safe.r * 0.45) / dsafe);
      b.gx = safe.x + (a.x - safe.x) * k;
      b.gy = safe.y + (a.y - safe.y) * k;
    }
    return;
  }
  b.rotating = false;
  if (b.hunt) {
    if (!m.player.alive) b.hunt = false;
    else {
      b.goal = 'hunt';
      if (Math.hypot(a.x - m.huntX, a.y - m.huntY) < 10) {
        b.gx = m.huntX + (R() - 0.5) * 40;
        b.gy = m.huntY + (R() - 0.5) * 40;
      } else {
        b.gx = m.huntX;
        b.gy = m.huntY;
      }
      return;
    }
  }
  if (lootNeed(a) > 0) {
    const r = bestRank(a) < 3 ? 160 : m.stage === 0 ? 110 : 70;
    let bestL = -1;
    let bv = 0;
    m.forLootNear(a.x, a.y, r, (l, dist) => {
      if (l.spawnT > t + dist / RUN_SPEED) return;
      const c = m.claims.get(l.id);
      if (c && c.a !== a.id && c.until > t) return;
      if (l.item === 'drop' && Math.hypot(l.x - safe.x, l.y - safe.y) > safe.r) return;
      const v = worth(a, l, d.aggro);
      if (v <= 0) return;
      const score = v / (1 + dist / 25);
      if (score > bv) {
        bv = score;
        bestL = l.id;
      }
    });
    if (bestL >= 0) {
      const l = m.loot[bestL];
      if (l.item !== 'drop') m.claims.set(l.id, { a: a.id, until: t + 8 });
      b.goal = 'loot';
      b.gLoot = l.id;
      b.gx = l.x;
      b.gy = l.y;
      return;
    }
  }
  // Keep investigating a sound until you get there.
  if (b.goal === 'heard' && t - b.heardT < 8 && Math.hypot(a.x - b.gx, a.y - b.gy) > 3) return;
  if (t - b.heardT < 6 && b.goal !== 'heard' && R() < d.aggro) {
    b.goal = 'heard';
    b.gx = b.hx;
    b.gy = b.hy;
    return;
  }
  if (b.goal === 'wander' && Math.hypot(a.x - b.gx, a.y - b.gy) > 2) return;
  if (b.goal === 'wander') b.hold = t + 1 + R() * 4;
  const tz = sh && t > sh.t0 - 20 ? safe : z;
  const an = R() * Math.PI * 2;
  const rr = Math.sqrt(R()) * tz.r * 0.6;
  [b.gx, b.gy] = clampToLand(m.w, tz.x + Math.cos(an) * rr, tz.y + Math.sin(an) * rr, 0.92);
  // Smarter bots like to wait in a bush.
  if (R() < (d.careful || d.strafe > 0.6 ? 0.55 : 0.3)) {
    const bi = nearestBush(m.w, b.gx, b.gy, 30);
    if (bi >= 0 && Math.hypot(m.w.bushes[bi].x - tz.x, m.w.bushes[bi].y - tz.y) < tz.r * 0.85) {
      b.gx = m.w.bushes[bi].x;
      b.gy = m.w.bushes[bi].y;
    }
  }
  b.goal = 'wander';
};

export const botThink = (m: Match, a: Agent): void => {
  const b = a.brain!;
  const d = b.d;
  const t = m.t;
  const R = m.R;
  b.next = t + d.think * (0.8 + R() * 0.4);
  if (a.stage !== 'ground') return;

  // Who can I see? The player draws more attention, and so does whoever just shot me.
  const found: { a: Agent | null; s: number } = { a: null, s: Infinity };
  const unarmed = !a.guns[0] && !a.guns[1];
  m.forAgentsNear(a.x, a.y, Math.max(d.range * 1.35, 10), (e, dist) => {
    if (e === a) return;
    const known = e.id === b.tgt || e.id === b.hurtBy || (b.hunt && e === m.player);
    // No gun: stay out of fights unless someone is right on top of you.
    if (unarmed && dist > 4) return;
    // Keep the pace: when the lobby is thinning too fast, bots leave each other be.
    if (m.calm && !known && a !== m.player) return;
    // Only a few bots may take you on at once; the rest wait their turn.
    if (e === m.player && b.tgt !== e.id && e.id !== b.hurtBy && m.attackers >= m.tokens) return;
    const range = known ? d.range : d.range * 0.7;
    if (dist > range * 1.35) return;
    let s = dist;
    if (e === m.player) s *= 0.85;
    if (e.id === b.tgt) s *= 0.75;
    if (e.id === b.hurtBy || (e.id === a.hurtBy && t - a.hurtT < 3)) s *= 0.6;
    // Careful players deal with whoever is shooting at them first.
    if (d.careful && e.brain && e.brain.tgt === a.id) s *= 0.5;
    if (s >= found.s) return;
    if (!m.canSee(a, e, range)) return;
    found.a = e;
    found.s = s;
  });
  const e = found.a;
  if (e) {
    if (e.id !== b.tgt) {
      b.tgt = e.id;
      const quick = e.id === b.hurtBy ? 0.6 : e === m.player ? 1.25 : 1;
      b.seenAt = t + d.react * (0.7 + R() * 0.6) * quick;
      b.trackT = t;
      b.push = b.hunt || R() < d.aggro;
    }
    b.lastSeen = t;
    b.lx = e.x;
    b.ly = e.y;
  } else if (b.tgt >= 0) {
    const old = m.agents[b.tgt];
    if (!old.alive) b.tgt = -1;
    else if (t - b.lastSeen > 3) {
      // Lost them: search around where they were last seen.
      b.tgt = -1;
      b.heardT = t;
      b.hx = b.lx + (R() - 0.5) * 12;
      b.hy = b.ly + (R() - 0.5) * 12;
    }
  }

  // Shot by someone I can't see: go and look.
  if (b.hurtBy >= 0) {
    const s = m.agents[b.hurtBy];
    if (s.alive && b.tgt < 0) {
      b.heardT = t;
      b.hx = s.x + (R() - 0.5) * 10;
      b.hy = s.y + (R() - 0.5) * 10;
    }
    b.hurtBy = -1;
  }
  // Gunfire nearby.
  if (b.tgt < 0 && t - b.heardT > 2) {
    m.forAgentsNear(a.x, a.y, d.hear, (s) => {
      if (s === a || t - s.shotT > 0.5 || b.heardT === t) return;
      b.heardT = t;
      b.hx = s.x + (R() - 0.5) * 16;
      b.hy = s.y + (R() - 0.5) * 16;
    });
  }
  thinkNades(m, a, b);
  chooseGoal(m, a, b);
};

/** Frags at people hiding behind cover; smoke to escape when hurt. */
const thinkNades = (m: Match, a: Agent, b: Brain): void => {
  const t = m.t;
  const R = m.R;
  const d = b.d;
  if (t < a.nadeCd || b.tgt < 0) return;
  const tg = m.agents[b.tgt];
  if (!tg.alive || tg.stage !== 'ground') return;
  const dist = Math.hypot(b.lx - a.x, b.ly - a.y);
  if (a.frags > 0 && t - b.lastSeen < 3 && dist > 8 && dist < NADE.range - 2) {
    const hidden = t - b.lastSeen > 0.5;
    const still = Math.hypot(tg.vx, tg.vy) < 1.5;
    if ((hidden || still) && R() < d.aggro * 0.3) {
      const lead = hidden ? 0 : 0.8;
      m.throwNade(a, 'frag', b.lx + tg.vx * lead, b.ly + tg.vy * lead);
      a.nadeCd = t + 8 + R() * 6;
      return;
    }
  }
  if (a.smokes > 0 && a.hp < 40 && t - b.lastSeen < 1 && dist < 30 && R() < 0.35) {
    const k = Math.min(0.45, 6 / Math.max(1, dist));
    m.throwNade(a, 'smoke', a.x + (b.lx - a.x) * k, a.y + (b.ly - a.y) * k);
    a.nadeCd = t + 6 + R() * 4;
  }
};

/** Switches to the gun that suits the distance (or one with bullets in it). */
const chooseGun = (m: Match, a: Agent, dist: number): void => {
  const cur = a.guns[a.cur];
  const oth = a.guns[1 - a.cur];
  if (!oth) return;
  if (!cur) {
    m.swap(a);
    return;
  }
  if (m.t < a.swapEnd) return;
  // Out of bullets: switch only to a gun that is nearly as good (or when they are in your face).
  if (cur.mag === 0 && oth.mag > 0 && WEAPONS[oth.id].range >= dist * 0.9 && (WEAPONS[oth.id].rank >= WEAPONS[cur.id].rank - 1 || dist < 7)) {
    m.swap(a);
    return;
  }
  if (a.reloadEnd > 0) return;
  const score = (id: keyof typeof WEAPONS) => -Math.abs(Math.log((dist + 1) / (WEAPONS[id].pref + 1))) + WEAPONS[id].rank * 0.4;
  if (oth.mag > 0 && WEAPONS[oth.id].range >= dist * 0.9 && score(oth.id) > score(cur.id) + 0.35) m.swap(a);
};

const fightingNow = (m: Match, a: Agent): boolean => {
  const b = a.brain;
  return !!b && b.tgt >= 0 && m.t - b.lastSeen < 0.6;
};

export const botAct = (m: Match, a: Agent): void => {
  const b = a.brain!;
  const d = b.d;
  const t = m.t;
  const R = m.R;
  if (a.stage === 'plane') {
    if (t >= b.jumpAt) m.jump(a);
    return;
  }
  if (a.stage === 'fall' || a.stage === 'chute') {
    const dx = b.landX - a.x;
    const dy = b.landY - a.y;
    const dist = Math.hypot(dx, dy);
    const vh = a.stage === 'chute' ? 10 : 30;
    const k = dist > 0.5 ? Math.min(1, dist / (vh * 0.6)) / dist : 0;
    a.wx = dx * k;
    a.wy = dy * k;
    return;
  }

  let wx = 0;
  let wy = 0;
  const e = b.tgt >= 0 ? m.agents[b.tgt] : null;
  const fighting = !!e && e.alive && e.stage === 'ground' && t - b.lastSeen < 0.6;
  if (fighting && e) {
    const dx = e.x - a.x;
    const dy = e.y - a.y;
    const dist = Math.hypot(dx, dy) || 0.01;
    const ux = dx / dist;
    const uy = dy / dist;
    chooseGun(m, a, dist);
    const g = m.gun(a);
    const def = WEAPONS[g ? g.id : 'fists'];
    let ap = 0;
    // Engaged = this particular enemy is fighting me.
    const engaged = (e.id === a.hurtBy && t - a.hurtT < 3) || (e.brain ? e.brain.tgt === a.id : m.target === a.id);
    let inReach = dist <= Math.max(def.pref * d.engage, 6) || engaged;
    // Careful players only start fights they should win.
    const theyArmed = !!(e.guns[0] || e.guns[1]);
    const favorable = !theyArmed || dist < 7 || gearScore(a) >= gearScore(e) - 5;
    if (d.careful && !engaged && (!favorable || a.hp < 60)) inReach = false;
    if (!g && (e.guns[0] || e.guns[1]) && dist > 3) ap = -1;
    else {
      if (dist > def.pref * 1.3) ap = b.push ? 1 : 0.2;
      else if (dist < def.pref * 0.6) ap = -0.7;
      const mine = a.hp + a.armor * 0.8;
      const theirs = e.hp + e.armor * 0.8;
      if (mine < 35 && theirs > mine + 10) ap = -1;
      if (d.careful) {
        // Don't take bad fights: back off when hurt or when several are on you, and patch up.
        let threats = 0;
        m.forAgentsNear(a.x, a.y, 35, (o) => {
          if (o !== a && o.brain && o.brain.tgt === a.id) threats++;
        });
        const ahead = mine >= theirs || favorable;
        if ((mine < 45 && m.canHeal(a)) || threats >= 2 || (!engaged && !favorable)) ap = -1;
        else if (ahead && dist > def.pref * 1.1) ap = 1;
        else if (!ahead && dist > def.pref * 0.9) ap = -0.5;
        if (a.hp < d.healAt && !a.healKind && m.canHeal(a) && t - a.hurtT > 1.2 && !(e.brain && e.brain.tgt === a.id && dist < 30)) m.startHeal(a);
      }
    }
    if (t >= b.sT) {
      b.sDir = R() < 0.5 ? -1 : 1;
      b.sT = t + 0.45 + R() * 0.9;
    }
    const s = d.strafe * (ap < 0 ? 0.5 : 1);
    wx = ux * ap - uy * b.sDir * s;
    wy = uy * ap + ux * b.sDir * s;
    if (b.rotating) {
      const zx = b.gx - a.x;
      const zy = b.gy - a.y;
      const zd = Math.hypot(zx, zy) || 1;
      wx = (zx / zd) * 0.9 - uy * b.sDir * s * 0.5;
      wy = (zy / zd) * 0.9 + ux * b.sDir * s * 0.5;
    }
    a.face = Math.atan2(dy, dx);
    if (t >= b.seenAt && dist <= def.range && inReach && (!g || g.mag > 0)) {
      const settle = clamp(1 - (t - b.trackT) / 2.5, 0.6, 1);
      const ax = e.x - e.vx * d.lag;
      const ay = e.y - e.vy * d.lag;
      const hard = e === m.player ? m.dodge : 1;
      m.fire(a, Math.atan2(ay - a.y, ax - a.x) + gauss(R) * d.aimErr * settle * hard);
    } else if (g && g.mag === 0) m.startReload(a);
  } else {
    const g = m.gun(a);
    if (g && g.mag < WEAPONS[g.id].mag * 0.6 && t - a.hurtT > 1.5) m.startReload(a);
    if (a.hp < d.healAt && t - a.hurtT > (d.careful ? 1.2 : 2) && !a.healKind && m.canHeal(a)) m.startHeal(a);
    if (t - a.hurtT > 2 && !a.healKind) chooseGun(m, a, 25);
    if (b.goal === 'loot' && (b.gLoot < 0 || m.loot[b.gLoot].taken)) {
      b.goal = 'none';
      b.next = Math.min(b.next, t);
    }
    if (!(t < b.hold && !b.rotating && !b.hunt)) {
      let gx = b.gx;
      let gy = b.gy;
      if (b.hunt && m.idleLevel === 2 && !b.rotating) {
        gx = m.player.x;
        gy = m.player.y;
      }
      if (e && e.alive && t - b.lastSeen < 4 && !b.rotating) {
        gx = b.lx;
        gy = b.ly;
      }
      const dx = gx - a.x;
      const dy = gy - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        wx = dx / dist;
        wy = dy / dist;
      } else if (b.goal === 'loot') {
        // Standing on it but could not use it.
        b.goal = 'none';
        b.next = Math.min(b.next, t);
      }
    }
    if (wx || wy) a.face = Math.atan2(wy, wx);
  }

  // Get away from a frag that's about to go off.
  for (const n of m.nades) {
    if (n.done || n.kind !== 'frag' || t < n.tLand - 0.2) continue;
    const gx = a.x - n.x1;
    const gy = a.y - n.y1;
    const gd = Math.hypot(gx, gy);
    if (gd > NADE.blast + 1) continue;
    if (((a.id * 17 + n.id * 13) % 100) / 100 >= d.dodge * 0.9) continue;
    wx = gd > 0.01 ? gx / gd : 1;
    wy = gd > 0.01 ? gy / gd : 0;
    break;
  }

  // Dodge lightning.
  for (const s of m.strikes) {
    if (s.done) continue;
    const sx = a.x - s.x;
    const sy = a.y - s.y;
    const sd = Math.hypot(sx, sy);
    if (sd > s.r + 1.5) continue;
    if (t - s.t0 < 0.35 + (1 - d.dodge) * 0.8) continue;
    if (((a.id * 31 + Math.floor(s.t0 * 10)) % 100) / 100 >= d.dodge) continue;
    const k = sd > 0.01 ? 1 / sd : 1;
    wx = sx * k;
    wy = sd > 0.01 ? sy * k : 0;
    break;
  }

  // Unstick from walls.
  if (Math.abs(wx) + Math.abs(wy) > 0.2) {
    if (t >= b.stuckT) {
      if (Math.hypot(a.x - b.sx, a.y - b.sy) < 1.2 && t >= b.detourEnd && t >= a.rootEnd) {
        b.detourEnd = t + 0.8 + R() * 0.6;
        b.dAng = (R() < 0.5 ? -1 : 1) * (Math.PI / 2);
      }
      b.sx = a.x;
      b.sy = a.y;
      b.stuckT = t + 1;
    }
    if (t < b.detourEnd) {
      const c = Math.cos(b.dAng);
      const s = Math.sin(b.dAng);
      const nx = wx * c - wy * s;
      wy = wx * s + wy * c;
      wx = nx;
    }
  }
  if (!onLand(m.w, a.x + wx * 2, a.y + wy * 2, 0.99) && b.goal !== 'zone') {
    wx = (m.w.cx - a.x) / 100;
    wy = (m.w.cy - a.y) / 100;
  }
  a.wx = wx;
  a.wy = wy;
  // Crouch while healing, and while waiting in a bush.
  a.crouch = !!a.healKind || (t < b.hold && a.bush >= 0 && !fightingNow(m, a));
};
