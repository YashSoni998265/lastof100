import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
let fights = 0, won = 0, matches = 0, iStarted = 0;
const per: number[] = [];
for (let i = 0; i < 20; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'p', autopilot: true, autoTier: PRO, events: true });
  const opp = new Map<number, { first: 'me' | 'them'; t: number }>();
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k === 'hit' && e.a === 0 && e.v > 0 && !opp.has(e.v)) opp.set(e.v, { first: 'me', t: m.t });
      if (e.k === 'hit' && e.v === 0 && e.a > 0 && !opp.has(e.a)) opp.set(e.a, { first: 'them', t: m.t });
    }
    m.ev.length = 0;
  }
  matches++;
  per.push(opp.size);
  for (const [id, o] of opp) {
    fights++;
    if (!m.agents[id].alive && m.agents[id].killer === 0) won++;
    if (o.first === 'me') iStarted++;
  }
}
console.log(`fights/match ${(fights / matches).toFixed(1)} (${per.join(',')})  pro killed opponent in ${((won / fights) * 100).toFixed(0)}%  pro shot first ${((iStarted / fights) * 100).toFixed(0)}%`);
