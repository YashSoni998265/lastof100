import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
let atMe = 0, atMeHit = 0, atBots = 0, atBotsHit = 0;
for (let i = 0; i < 6; i++) {
  const m = new Match(makeDay(2 + i), { seed: 7000 + i * 13, name: 'p', autopilot: true, events: true });
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k !== 'shot' || e.a === 0) continue;
      const a = m.agents[e.a];
      if (a.brain?.tgt === 0) { atMe++; if (e.hit) atMeHit++; } else { atBots++; if (e.hit) atBotsHit++; }
    }
    m.ev.length = 0;
  }
}
console.log(`shots at me ${atMe} hit ${(atMeHit / atMe * 100).toFixed(0)}%   at bots ${atBots} hit ${(atBotsHit / atBots * 100).toFixed(0)}%`);
