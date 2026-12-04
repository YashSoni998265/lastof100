import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const i = Number(process.argv[2] ?? 0);
const cfg = makeDay(2 + (i % 7));
const m = new Match(cfg, { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: PRO, events: true });
const p = m.player;
let shotsBy = 0, hitsBy = 0;
const lines: string[] = [];
while (!m.over) {
  m.step(NO_INPUT);
  for (const e of m.ev) {
    if (e.k === 'shot' && e.a === 0) { shotsBy++; if (e.hit) hitsBy++; }
    if (e.k === 'hit' && (e.v === 0 || e.a === 0)) {
      const o = m.agents[e.v === 0 ? e.a : e.v];
      const d = o ? Math.hypot(o.x - p.x, o.y - p.y) : 0;
      lines.push(`${m.t.toFixed(1)} ${e.v === 0 ? 'HIT ME' : 'I hit'} ${o ? o.name + '/t' + o.tier : e.cause} d=${d.toFixed(0)} dmg=${e.dmg.toFixed(0)} me=${p.hp.toFixed(0)}+${p.armor.toFixed(0)} them=${o ? o.hp.toFixed(0) : '-'} myW=${m.weapon(p)} theirW=${o ? m.weapon(o) : '-'} myMove=${Math.hypot(p.vx, p.vy).toFixed(1)} tgt=${p.brain!.tgt} rot=${p.brain!.rotating}`);
    }
  }
  m.ev.length = 0;
}
console.log(lines.slice(-40).join('\n'));
console.log('shots', shotsBy, 'hits', hitsBy, 'place', m.result().place, 't', m.t.toFixed(0));
