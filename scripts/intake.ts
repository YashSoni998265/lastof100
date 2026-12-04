import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const by: Record<string, number> = {};
let total = 0;
for (let i = 0; i < 10; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'p', autopilot: true, autoTier: PRO, events: true });
  const p = m.player;
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k !== 'hit' || e.v !== 0) continue;
      let k = e.cause;
      if (e.a > 0) {
        const a = m.agents[e.a];
        const d = Math.hypot(a.x - p.x, a.y - p.y);
        k = `${m.weapon(a)} ${d < 5 ? '<5' : d < 10 ? '5-10' : d < 20 ? '10-20' : '20+'} ${a.brain?.tgt === 0 ? 'aimed' : 'stray'}`;
      }
      by[k] = (by[k] ?? 0) + e.dmg;
      total += e.dmg;
    }
    m.ev.length = 0;
  }
}
for (const [k, v] of Object.entries(by).sort((a, b) => b[1] - a[1])) console.log(k.padEnd(24), ((v / total) * 100).toFixed(0) + '%');
