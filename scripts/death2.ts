import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
for (let i = 0; i < 10; i++) {
  const cfg = makeDay(2 + (i % 7));
  const m = new Match(cfg, { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: PRO, events: true });
  const p = m.player;
  const hits: { t: number; a: number; dmg: number; cause: string }[] = [];
  let hp10 = 100;
  const hist: number[] = [];
  while (!m.over) {
    m.step(NO_INPUT);
    hist.push(p.hp + p.armor);
    for (const e of m.ev) if (e.k === 'hit' && e.v === 0) hits.push({ t: m.t, a: e.a, dmg: e.dmg, cause: e.cause });
    m.ev.length = 0;
  }
  hp10 = hist[Math.max(0, hist.length - 300)];
  const recent = hits.filter((h) => h.t > m.t - 10);
  const attackers = [...new Set(recent.map((h) => h.a))].map((id) => (id >= 0 ? `${m.agents[id].name}/t${m.agents[id].tier}:${m.weapon(m.agents[id])}` : 'env'));
  const b = p.brain!;
  console.log(`#${i} t=${m.t.toFixed(0)} hp+ar 10s before=${hp10.toFixed(0)} attackers=${attackers.join(',')} healing=${p.healKind} reload=${p.reloadEnd > 0} gun=${m.weapon(p)} mag=${m.gun(p)?.mag} heals=${p.bandages}/${p.medkits} goal=${b.goal} rot=${b.rotating} tgt=${b.tgt >= 0 ? m.agents[b.tgt].name : '-'}`);
}
