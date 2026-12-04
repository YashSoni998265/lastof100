import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const rows: string[] = [];
for (let i = 0; i < 20; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'p', autopilot: true, autoTier: { ...PRO, aimErr: 0.015, react: 0.12, lag: 0.04 }, events: false });
  let idleMax = 0;
  let idleSince = 0;
  while (!m.over) {
    m.step(NO_INPUT);
    if (m.idleLevel === 2) idleSince++;
    idleMax = Math.max(idleMax, m.idleLevel);
  }
  const p = m.player;
  const k = p.killer >= 0 ? m.agents[p.killer] : null;
  rows.push(`t=${m.t.toFixed(0).padStart(3)} stage=${m.stage} land=${p.landT.toFixed(0)} killer=${k ? `${k.name}/t${k.tier} hunt=${k.brain?.hunt}` : p.cause} idleMax=${idleMax} idleTicks=${idleSince} kills=${p.kills} alive=${m.alive}`);
}
console.log(rows.join('\n'));
