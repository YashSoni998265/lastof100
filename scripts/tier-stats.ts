import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
import { TIERS } from '../src/shared/ai';
const place: Record<number, number[]> = { 0: [], 1: [], 2: [], 3: [] };
const winners: Record<string, number> = {};
const lastSurvive: Record<number, number[]> = { 0: [], 1: [], 2: [], 3: [] };
for (let i = 0; i < 10; i++) {
  const m = new Match(makeDay(2 + i), { seed: 500 + i, name: 'p', autopilot: true, events: false, runToEnd: true });
  while (!m.over) m.step(NO_INPUT);
  for (const a of m.agents) {
    if (a.tier < 0) continue;
    const p = a.alive ? 1 : a.place;
    place[a.tier].push(p);
    lastSurvive[a.tier].push(a.alive ? m.t : a.deathT);
    if (p === 1) winners[TIERS[a.tier].name] = (winners[TIERS[a.tier].name] ?? 0) + 1;
  }
}
for (const t of [0, 1, 2, 3]) {
  const v = place[t];
  const avg = v.reduce((s, x) => s + x, 0) / v.length;
  const top10 = v.filter((x) => x <= 10).length / v.length;
  const surv = lastSurvive[t].reduce((s, x) => s + x, 0) / v.length;
  console.log(TIERS[t].name.padEnd(8), 'avg place', avg.toFixed(1), 'top10', (top10 * 100).toFixed(0) + '%', 'survive', surv.toFixed(0) + 's');
}
console.log('winners', winners);
