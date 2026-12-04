import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
for (let i = 0; i < 10; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'p', autopilot: true, autoTier: PRO, events: true });
  const p = m.player;
  const dmg: { t: number; a: number; d: number }[] = [];
  const myShots: { t: number; v: number }[] = [];
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k === 'hit' && e.v === 0) dmg.push({ t: m.t, a: e.a, d: e.dmg });
      if (e.k === 'hit' && e.a === 0) myShots.push({ t: m.t, v: e.v });
    }
    m.ev.length = 0;
  }
  const last = dmg.filter((x) => x.t > m.t - 20);
  const by = new Map<number, number>();
  for (const x of last) by.set(x.a, (by.get(x.a) ?? 0) + x.d);
  const total = last.reduce((s, x) => s + x.d, 0);
  const iHit = new Set(myShots.filter((x) => x.t > m.t - 20).map((x) => x.v));
  const desc = [...by.entries()].map(([a, d]) => `${a >= 0 ? m.agents[a].name + '/t' + m.agents[a].tier + (iHit.has(a) ? '*' : '') + (m.agents[a].brain?.hunt ? 'H' : '') : 'env'}:${d.toFixed(0)}`).join(' ');
  console.log(`#${i} ${m.won ? 'WON' : 'died'} t=${m.t.toFixed(0)} kills=${p.kills} last20s took ${total.toFixed(0)} from ${by.size}: ${desc}  (* = I shot them, H = hunter)  bots I shot in last 20s: ${iHit.size}`);
}
