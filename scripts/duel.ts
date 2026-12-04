// 1v1 duels: the autopilot (player) against one bot of each tier, same gun, both aware.
import { PRO, TIERS } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
import type { GunId } from '../src/shared/weapons';
const cfg = makeDay(2);
const w = cfg.world;
const gun = (process.argv[2] ?? 'rifle') as GunId;
const dist = Number(process.argv[3] ?? 20);
const botGun = (process.argv[4] ?? gun) as GunId;
const armorP = Number(process.argv[5] ?? 0);
const armorB = Number(process.argv[6] ?? 0);
// Find an open spot: a field or open ground with no buildings near.
let spot: [number, number] = [w.cx, w.cy];
for (const f of w.fields) { spot = [(f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2]; break; }
for (const tier of [0, 1, 2, 3]) {
  let wins = 0;
  let time = 0;
  const N = 60;
  for (let i = 0; i < N; i++) {
    const m = new Match(cfg, { seed: 300 + i, name: 'p', autopilot: true, autoTier: PRO, events: false, noHunters: true, noAimed: true });
    const p = m.player;
    const b = m.agents[1 + (i % 98)];
    for (const a of m.agents) if (a !== p && a !== b) { a.alive = false; }
    m.alive = 2;
    b.brain!.d = TIERS[tier];
    for (const [a, dx] of [[p, -dist / 2], [b, dist / 2]] as const) {
      a.stage = 'ground'; a.alt = 0; a.x = spot[0] + dx; a.y = spot[1]; a.landT = 0;
      a.guns = [{ id: a === p ? gun : botGun, mag: 99 }, null]; a.cur = 0; a.hp = 100; a.armor = a === p ? armorP : armorB; a.bandages = 0; a.medkits = 0;
    }
    (m as any).nextAmbient = 1e9;
    const t0 = m.t;
    while (p.alive && b.alive && m.t - t0 < 40) m.step(NO_INPUT);
    if (p.alive && !b.alive) wins++;
    time += m.t - t0;
  }
  console.log(`${gun}(ar${armorP}) vs ${botGun}(ar${armorB}) @${dist}m  PRO vs ${TIERS[tier].name.padEnd(8)} wins ${((wins / N) * 100).toFixed(0)}%  avg fight ${(time / N).toFixed(1)}s`);
}
