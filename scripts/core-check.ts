// Core checks for the shared game code. Run: npm run test:core
import { MAX_DROPS, type SubmitRequest, scoreOf } from '../src/shared/api';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
import { addStats, cleanStats, dropXp, emptyStats, levelOf, missionsFor, parseMissionSave, parseStyle, styleAllowed, styleCode } from '../src/shared/progress';
import { mulberry32 } from '../src/shared/rng';
import { verifyRun } from '../src/shared/verify';
import { NADE } from '../src/shared/weapons';
import { bushAt, onLand, resolveCollisions, underTree } from '../src/shared/world';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
};

// 1. The island is the same for everyone.
{
  const a = makeDay(9);
  const b = makeDay(9);
  check('day config is cached and identical', a === b);
  const w = a.world;
  check('world has towns, buildings, trees and loot', w.towns.length >= 6 && w.buildings.length > 40 && w.trees.length > 200 && w.loot.length > 200, `${w.towns.length} towns, ${w.buildings.length} buildings, ${w.loot.length} loot`);
  check('every loot spot is on land', w.loot.every((l) => onLand(w, l.x, l.y, 1)));
  check('zones shrink to zero', a.zones[a.zones.length - 1].r === 0 && a.shrinks.length === 6);
  check('supply drops and traps exist', a.drops.length === 3 && a.traps.length > 20);
}

// 2. Matches run to the end, deterministically.
const play = (day: number, seed: number) => {
  const m = new Match(makeDay(day), { seed, name: 'tester', autopilot: true, events: false });
  let guard = 0;
  while (!m.over && guard++ < 20000) m.step(NO_INPUT);
  return m;
};
{
  const m1 = play(3, 42);
  const m2 = play(3, 42);
  check('match ends', m1.over, `t=${m1.t.toFixed(0)}s alive=${m1.alive}`);
  check('same seed, same match', m1.t === m2.t && m1.player.kills === m2.player.kills && m1.alive === m2.alive);
  const r = m1.result();
  check('result is sane', r.place >= 1 && r.place <= 100 && r.kills <= 100 - r.place && r.survivedMs > 0, JSON.stringify({ place: r.place, kills: r.kills, s: r.survivedMs }));
}

// 3. Honest results pass the server checks; doctored ones do not.
{
  let passed = 0;
  let total = 0;
  for (let i = 0; i < 6; i++) {
    const m = play(2 + i, 100 + i);
    const r = m.result();
    const req: SubmitRequest = { day: m.cfg.day, token: 't', place: r.place, kills: r.kills, dmg: r.dmg, survivedMs: r.survivedMs, won: r.won, cause: r.cause, killer: r.killer, killerTier: r.killerTier, weapon: r.weapon, land: r.land, trap: r.trap, caughtBy: r.caughtBy, path: r.path };
    total++;
    const bad = verifyRun(m.cfg, req, r.survivedMs + 1000);
    if (!bad) passed++;
    else console.log('   honest run rejected:', bad, JSON.stringify({ place: r.place, kills: r.kills, t: r.survivedMs, n: r.path.length / 2 }));
    if (i === 0) {
      check('rejects a too-good placement', verifyRun(m.cfg, { ...req, place: 1, won: true, survivedMs: 40_000, path: req.path.slice(0, 80) }, 1e9) !== null);
      check('rejects surviving longer than real time', verifyRun(m.cfg, req, r.survivedMs - 10_000) !== null);
      const tele = req.path.slice();
      if (tele.length > 200) {
        tele[180] += 400;
        check('rejects teleporting', verifyRun(m.cfg, { ...req, path: tele }, 1e9) !== null);
      }
      check('rejects impossible kills', verifyRun(m.cfg, { ...req, kills: 100 }, 1e9) !== null);
    }
  }
  check('honest runs pass verification', passed === total, `${passed}/${total}`);
}

// 4. Crates: a fallen player's gear goes into one crate you can loot.
{
  const m = new Match(makeDay(4), { seed: 5, name: 'tester', events: false });
  const p = m.player;
  const v = m.agents[7];
  for (const a of [p, v]) {
    a.stage = 'ground';
    a.alt = 0;
    a.landT = 0;
  }
  const [cx, cy] = [m.w.towns[0].x + 40, m.w.towns[0].y + 40];
  v.x = cx;
  v.y = cy;
  v.guns = [{ id: 'rifle', mag: 17 }, { id: 'shotgun', mag: 2 }];
  v.armor = 55;
  v.armorMax = 80;
  v.bandages = 6;
  v.medkits = 1;
  m.kill(v, p, 'gun', 'pistol');
  const crate = m.loot.find((l) => l.item === 'crate' && !l.taken);
  check('a crate with the fallen player\'s gear appears', !!crate && crate.owner === v.name && crate.contents?.length === 5, JSON.stringify(crate?.contents));
  if (crate) {
    p.guns = [{ id: 'pistol', mag: 12 }, { id: 'smg', mag: 30 }];
    p.bandages = 5;
    p.armor = 0;
    m.offer = -1;
    m.takeLoot(p, crate, false);
    check('you take the vest, medkit and only the bandages you have room for', p.armor === 55 && p.medkits === 1 && p.bandages === 8 && (crate.contents ?? []).some((c) => c.item === 'bandage' && c.n === 3));
    check('a gun with full slots is offered, not forced', m.offer === crate.id && m.offerItem() !== null && p.guns.every((g) => g?.id !== 'rifle' && g?.id !== 'shotgun'));
    const offered = m.offerItem();
    m.takeLoot(p, crate, true);
    check('taking it swaps your gun into the crate', p.guns.some((g) => g?.id === offered) && (crate.contents ?? []).some((c) => c.item === 'pistol' || c.item === 'smg'));
  }
}

// 5. Scores sort by placement, then kills, then time.
{
  const a = scoreOf({ place: 1, kills: 2, survivedMs: 250_000 });
  const b = scoreOf({ place: 2, kills: 30, survivedMs: 290_000 });
  const c = scoreOf({ place: 2, kills: 31, survivedMs: 100_000 });
  check('placement beats kills', a > b);
  check('kills break placement ties', c > b);
  check('three ranked drops a day', MAX_DROPS === 3);
}

// 6. Hide and sneak: crouched in a bush you're nearly invisible; smoke blocks the view.
{
  const m = new Match(makeDay(4), { seed: 6, name: 'tester', events: false });
  const w = m.w;
  const [a, e] = [m.agents[3], m.agents[4]];
  for (const x of [a, e]) {
    x.stage = 'ground';
    x.alt = 0;
    x.landT = 0;
  }
  const bi = w.bushes.findIndex((b) => onLand(w, b.x + 14, b.y, 0.95) && !underTree(w, b.x, b.y) && !underTree(w, b.x + 14, b.y) && bushAt(w, b.x + 14, b.y) < 0 && m.clearLine(b.x + 14, b.y, b.x, b.y));
  check('the island has bushes to hide in', w.bushes.length > 100 && bi >= 0, `${w.bushes.length} bushes`);
  if (bi >= 0) {
    const b = w.bushes[bi];
    a.x = b.x + 14;
    a.y = b.y;
    e.x = b.x;
    e.y = b.y;
    const inBush = bushAt(w, e.x, e.y);
    e.bush = inBush;
    e.crouch = true;
    const hidden = !m.canSee(a, e, 40);
    e.crouch = false;
    e.bush = -1;
    const open = m.canSee(a, e, 40);
    e.bush = inBush;
    e.crouch = true;
    e.shotT = m.t;
    const gaveAway = m.canSee(a, e, 40);
    e.shotT = -99;
    check('crouched in a bush you are hidden at 14 m; in the open or after shooting you are seen', inBush >= 0 && hidden && open && gaveAway, JSON.stringify({ inBush, hidden, open, gaveAway }));
    e.bush = -1;
    e.crouch = false;
    m.smokes.push({ x: b.x + 7, y: b.y, t0: m.t - 3, t1: m.t + 10, r: NADE.smokeR });
    const blocked = !m.canSee(a, e, 40);
    m.smokes.length = 0;
    check('smoke between two people blocks the view', blocked && m.canSee(a, e, 40));

    // Hiding crouched in a bush is a plan: the bots don't come for you after 10 s.
    const idleAfter = (hide: boolean) => {
      const mm = new Match(makeDay(4), { seed: 9, name: 'tester', events: false });
      const p = mm.player;
      p.stage = 'ground';
      p.alt = 0;
      p.landT = 0;
      p.x = b.x;
      p.y = b.y;
      p.crouch = hide;
      while (mm.t < 13) mm.step(NO_INPUT);
      return mm.idleLevel;
    };
    const hid = idleAfter(true);
    const stood = idleAfter(false);
    check('standing still 13 s gives you away, unless you are crouched in a bush', hid === 0 && stood === 2, `hidden=${hid} standing=${stood}`);
  }
}

// 7. Grenades: a frag hurts people near it (not through walls) and the thrower gets the credit.
{
  const m = new Match(makeDay(4), { seed: 8, name: 'tester', events: false });
  const w = m.w;
  const [a, v] = [m.agents[11], m.agents[12]];
  for (const x of [a, v]) {
    x.stage = 'ground';
    x.alt = 0;
    x.landT = 0;
    // Rooted and unarmed, so only the grenade can do anything.
    x.rootEnd = 1e9;
    x.guns = [null, null];
    x.shield = 0;
    x.armor = 0;
    x.armorMax = 0;
  }
  // Open ground near the first town.
  const R = mulberry32(77);
  let spot: [number, number] | null = null;
  for (let i = 0; i < 4000 && !spot; i++) {
    const x = w.towns[0].x + (R() - 0.5) * 200;
    const y = w.towns[0].y + (R() - 0.5) * 200;
    if (onLand(w, x, y, 0.95) && onLand(w, x + 12, y, 0.95) && m.clearLine(x, y, x + 12, y) && resolveCollisions(w, x, y, 0.6)[0] === x && resolveCollisions(w, x + 12, y, 0.6)[0] === x + 12) spot = [x, y];
  }
  check('found open ground for the grenade test', spot !== null);
  if (spot) {
    a.x = spot[0];
    a.y = spot[1];
    v.x = spot[0] + 12;
    v.y = spot[1];
    v.hp = 60;
    a.frags = 1;
    const thrown = m.throwNade(a, 'frag', v.x, v.y);
    for (let i = 0; i < 120 && v.alive && m.nades.some((n) => !n.done); i++) m.step(NO_INPUT);
    check('a frag thrown at someone kills them and credits the thrower', thrown && a.frags === 0 && !v.alive && v.killer === a.id && v.cause === 'blast' && a.kills === 1, `hp=${v.hp.toFixed(0)} killer=${v.killer} cause=${v.cause}`);
    check('you cannot throw a grenade you do not have', !m.throwNade(a, 'frag', v.x, v.y) && !m.throwNade(a, 'smoke', v.x, v.y));
  }

  // Through a wall: no damage.
  const v2 = m.agents[13];
  v2.stage = 'ground';
  v2.alt = 0;
  v2.landT = 0;
  v2.rootEnd = 1e9;
  v2.guns = [null, null];
  v2.shield = 0;
  let pair: [number, number, number, number] | null = null;
  for (let i = 0; i < 20000 && !pair; i++) {
    const bd = w.buildings[Math.floor(R() * w.buildings.length)];
    const vx = bd.x0 - 2 + R() * (bd.x1 - bd.x0 + 4);
    const vy = bd.y0 - 2 + R() * (bd.y1 - bd.y0 + 4);
    const an = R() * Math.PI * 2;
    const d = 2.5 + R() * 3;
    const nx = vx + Math.cos(an) * d;
    const ny = vy + Math.sin(an) * d;
    const free = (x: number, y: number) => {
      const [rx, ry] = resolveCollisions(w, x, y, 0.6);
      return rx === x && ry === y && onLand(w, x, y, 0.98);
    };
    if (free(vx, vy) && free(nx, ny) && !m.clearLine(nx, ny, vx, vy)) pair = [vx, vy, nx, ny];
  }
  check('found a wall for the grenade test', pair !== null);
  if (pair) {
    v2.x = pair[0];
    v2.y = pair[1];
    const before = v2.hp;
    m.nades.push({ id: 999, kind: 'frag', owner: a.id, x0: pair[2], y0: pair[3], x1: pair[2], y1: pair[3], t0: m.t, tLand: m.t, tBoom: m.t, done: false });
    m.step(NO_INPUT);
    check('a wall shields you from a frag on the other side', v2.alive && v2.hp === before && m.nades.every((n) => n.done || n.id !== 999), `hp ${before} -> ${v2.hp.toFixed(1)}`);
  }
}

// 8. Spectating: after you fall the match plays on, and your result stays what it was.
{
  let checked = false;
  for (let seed = 40; seed < 60 && !checked; seed++) {
    const day = makeDay(3);
    const watch = new Match(day, { seed, name: 'tester', autopilot: true, events: false, spectate: true });
    let snap: ReturnType<Match['result']> | null = null;
    let fellAt = 0;
    let guard = 0;
    while (!watch.over && guard++ < 20000) {
      watch.step(NO_INPUT);
      if (!snap && !watch.player.alive) {
        snap = watch.result();
        fellAt = watch.t;
      }
    }
    if (!snap) continue;
    checked = true;
    const plain = new Match(day, { seed, name: 'tester', autopilot: true, events: false });
    guard = 0;
    while (!plain.over && guard++ < 20000) plain.step(NO_INPUT);
    check('spectating plays on until one is left', watch.over && watch.alive <= 1 && watch.t > fellAt, `fell at ${fellAt.toFixed(0)}s, ended ${watch.t.toFixed(0)}s`);
    check('your result is fixed the moment you fall', JSON.stringify(watch.result()) === JSON.stringify(snap));
    check('spectating does not change your match', JSON.stringify(plain.result()) === JSON.stringify(snap) && plain.t === fellAt);
  }
  check('found a match where you fall', checked);
}

// 9. Levels, daily missions and styles.
{
  check('level curve', levelOf(0) === 1 && levelOf(199) === 1 && levelOf(200) === 2 && levelOf(500) === 3 && levelOf(5400) === 10);
  check('drop XP rewards placement, kills and wins', dropXp(1, 5, true) > dropXp(8, 5, false) && dropXp(8, 5, false) > dropXp(60, 5, false) && dropXp(60, 6, false) > dropXp(60, 5, false));
  const a = missionsFor(100);
  const b = missionsFor(100);
  check('three daily missions (easy, medium, hard), the same for everyone', a.length === 3 && a.every((m, i) => m.tier === i && m === b[i]));
  const seen = new Set<string>();
  for (let d = 0; d < 40; d++) for (const m of missionsFor(d)) seen.add(m.id);
  check('missions change from day to day', seen.size >= 16, `${seen.size} different missions in 40 days`);
  // Kill missions add up over the day's drops; a mission only pays once.
  let day = 0;
  while (missionsFor(day)[0].id !== 'kills2') day++;
  const one = emptyStats();
  one.kills = 1;
  const r1 = addStats(day, parseMissionSave(null), one);
  const r2 = addStats(day, r1.save, one);
  const five = emptyStats();
  five.kills = 5;
  const r3 = addStats(day, r2.save, five);
  check('sum missions add up across drops and pay once', r1.finished.length === 0 && r1.save.p[0] === 1 && r2.finished.includes(0) && r2.save.d[0] && !r3.finished.includes(0) && r3.save.p[0] === 2);
  // Best-of missions keep your best single drop.
  let bd = 0;
  while (missionsFor(bd)[1].id !== 'survive3') bd++;
  const s100 = emptyStats();
  s100.survived = 100;
  const s60 = emptyStats();
  s60.survived = 60;
  const b1 = addStats(bd, parseMissionSave(null), s100);
  const b2 = addStats(bd, b1.save, s60);
  check('best-of missions keep your best drop', b2.save.p[1] === 100 && !b2.save.d[1]);
  const junk = cleanStats({ kills: 7, wk: { shotgun: 50, rifle: -3 }, nadeKills: 'x', hidden: 1e9, place: 0, won: 5 });
  check('stats from the network are cleaned', junk.kills === 7 && junk.wk.shotgun === 7 && junk.wk.rifle === 0 && junk.nadeKills === 0 && junk.hidden === 400 && junk.place === 100 && junk.won === 1);
  const neon = parseStyle('neon.horns.galaxy');
  check('styles round-trip, and junk falls back to the default', styleCode(neon) === 'neon.horns.galaxy' && styleCode(parseStyle('lol.what')) === 'ember.classic.stripes');
  check('locked styles are refused', !styleAllowed(neon, { level: 1, boot: false, crowns: 0 }) && styleAllowed(neon, { level: 9, boot: false, crowns: 0 }));
  check('the beret needs boot camp and the crown needs a crown', !styleAllowed(parseStyle('ember.beret.stripes'), { level: 20, boot: false, crowns: 0 }) && styleAllowed(parseStyle('ember.beret.stripes'), { level: 1, boot: true, crowns: 0 }) && !styleAllowed(parseStyle('ember.crown.stripes'), { level: 50, boot: true, crowns: 0 }) && styleAllowed(parseStyle('ember.crown.stripes'), { level: 1, boot: false, crowns: 1 }));
}

// 10. Boot camp: a small, safe lobby.
{
  const m = new Match(makeDay(4), { seed: 3, name: 'tester', bootcamp: true, events: false, autopilot: true, easy: true });
  check('boot camp has 9 rookies and no traps', m.agents.length === 10 && m.agents.every((a) => a === m.player || a.tier === 0) && m.traps.length === 0);
  while (m.t < 240 && !m.over) m.step(NO_INPUT);
  check('you cannot be knocked out in boot camp', m.player.alive && m.player.hp >= 20, `hp=${m.player.hp.toFixed(0)} t=${m.t.toFixed(0)} alive=${m.alive}`);
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
if (failures) process.exit(1);
