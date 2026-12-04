import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT, PLAYER_DODGE } from '../src/shared/match';
console.log('PLAYER_DODGE', PLAYER_DODGE);
for (let i = 0; i < 8; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: PRO, events: true });
  const p = m.player;
  const hitsBy: Record<string, number> = {};
  let shotsAtMe = 0;
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k === 'shot' && e.a !== 0) {
        const a = m.agents[e.a];
        if (a.brain?.tgt === 0) shotsAtMe++;
      }
      if (e.k === 'hit' && e.v === 0 && e.a > 0) {
        const a = m.agents[e.a];
        const k = a.brain?.tgt === 0 ? 'aimed-at-me' : `stray(tgt=${a.brain?.tgt})`;
        hitsBy[k] = (hitsBy[k] ?? 0) + 1;
      }
    }
    m.ev.length = 0;
  }
  console.log(`#${i} t=${m.t.toFixed(0)} shotsAtMe=${shotsAtMe}`, hitsBy);
}
