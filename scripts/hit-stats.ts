import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const stats: Record<string, { s: number; h: number }> = {};
for (let i = 0; i < 6; i++) {
  const m = new Match(makeDay(2 + i), { seed: 99 + i, name: 'p', autopilot: true, events: true, runToEnd: true });
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k !== 'shot' || e.w === 'shotgun' || e.w === 'fists') continue;
      const a = m.agents[e.a];
      // distance to the shooter's target
      const tg = a.brain && a.brain.tgt >= 0 ? m.agents[a.brain.tgt] : null;
      if (!tg) continue;
      const d = Math.hypot(tg.x - a.x, tg.y - a.y);
      const bucket = d < 10 ? '0-10' : d < 20 ? '10-20' : d < 30 ? '20-30' : d < 45 ? '30-45' : '45+';
      const mv = Math.hypot(tg.vx, tg.vy) > 2 ? 'mov' : 'still';
      const k = `${a.id === 0 ? 'PRO' : 't' + a.tier} ${e.w.padEnd(6)} ${bucket.padEnd(5)} ${mv}`;
      stats[k] ??= { s: 0, h: 0 };
      stats[k].s++;
      if (e.hit) stats[k].h++;
    }
    m.ev.length = 0;
  }
}
for (const k of Object.keys(stats).sort()) if (stats[k].s >= 30) console.log(k, String(stats[k].s).padStart(5), ((stats[k].h / stats[k].s) * 100).toFixed(0) + '%');
