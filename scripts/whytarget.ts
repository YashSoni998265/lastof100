import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const why: Record<string, number> = {};
let n = 0;
for (let i = 0; i < 12; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'p', autopilot: true, autoTier: { ...PRO, engage: 0.01 }, events: false });
  const prev = new Map<number, number>();
  const p = m.player;
  while (!m.over) {
    m.step(NO_INPUT);
    for (const a of m.agents) {
      if (!a.brain || a === p || !a.alive) continue;
      const was = prev.get(a.id) ?? -1;
      if (a.brain.tgt === 0 && was !== 0) {
        const d = Math.hypot(a.x - p.x, a.y - p.y);
        const k = `${a.brain.hunt ? 'hunter' : 'normal'} calm=${m.calm} pShot=${m.t - p.shotT < 1} d=${d < 15 ? '<15' : d < 30 ? '15-30' : '30+'}`;
        why[k] = (why[k] ?? 0) + 1;
        n++;
      }
      prev.set(a.id, a.brain.tgt);
    }
  }
}
for (const [k, v] of Object.entries(why).sort((a, b) => b[1] - a[1])) console.log(k.padEnd(44), v, ((v / n) * 100).toFixed(0) + '%');
