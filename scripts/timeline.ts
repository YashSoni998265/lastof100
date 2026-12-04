import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const i = Number(process.argv[2] ?? 0);
const cfg = makeDay(2 + (i % 7));
const m = new Match(cfg, { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: PRO, events: true });
const p = m.player;
const lines: [number, string][] = [];
let lastTgt = -2, lastGoal = '', lastSec = -1;
while (!m.over) {
  m.step(NO_INPUT);
  const b = p.brain!;
  const T = m.t.toFixed(1); const SH = p.shield.toFixed(0);
  if (b.tgt !== lastTgt) { lastTgt = b.tgt; const e = m.agents[b.tgt]; lines.push([m.t, `${T} target -> ${b.tgt >= 0 ? `${e.name}/t${e.tier} ${m.weapon(e)} hp${e.hp.toFixed(0)}+${e.armor.toFixed(0)} d=${Math.hypot(e.x - p.x, e.y - p.y).toFixed(0)}` : 'none'}`]); }
  if (b.goal !== lastGoal) { lastGoal = b.goal; lines.push([m.t, `${T} goal ${b.goal}`]); }
  if (Math.floor(m.t) !== lastSec) { lastSec = Math.floor(m.t); let n = 0; m.forAgentsNear(p.x, p.y, 40, (o) => { if (o !== p && o.brain?.tgt === 0) n++; }); lines.push([m.t, `${T} . hp${p.hp.toFixed(0)}+${p.armor.toFixed(0)}+sh${SH} ${m.weapon(p)}:${m.gun(p)?.mag ?? '-'} heal=${p.healKind} reload=${p.reloadEnd > 0} on-me=${n} attackers=${m.attackers}/${m.tokens} calm=${m.calm} vel=${Math.hypot(p.vx, p.vy).toFixed(1)}`]); }
  for (const e of m.ev) {
    if (e.k === 'hit' && e.v === 0) { const a = m.agents[e.a]; lines.push([m.t, `${T} HIT ME -${e.dmg.toFixed(0)} ${e.cause} ${a ? `${a.name}/t${a.tier} ${m.weapon(a)} d=${Math.hypot(a.x - p.x, a.y - p.y).toFixed(0)} hunt=${a.brain?.hunt}` : ''}`]); }
    if (e.k === 'hit' && e.a === 0) lines.push([m.t, `${T} I hit ${m.agents[e.v].name} -${e.dmg.toFixed(0)}`]);
    if (e.k === 'kill' && e.a === 0) lines.push([m.t, `${T} I KILLED ${m.agents[e.v].name}`]);
    if (e.k === 'heal' && e.a === 0) lines.push([m.t, `${T} healed ${e.item}`]);
    if (e.k === 'pickup' && e.a === 0) lines.push([m.t, `${T} picked ${e.item}`]);
  }
  m.ev.length = 0;
}
for (const [t, l] of lines) if (t > m.t - Number(process.argv[3] ?? 30)) console.log(l);
console.log('END', m.result());
