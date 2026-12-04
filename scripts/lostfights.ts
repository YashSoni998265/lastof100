import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
for (let i = 0; i < 12; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 7000 + i * 13, name: 'p', autopilot: true, autoTier: PRO, events: true });
  const p = m.player;
  const start = new Map<number, { t: number; hp: number; ar: number; d: number; myW: string; theirW: string; theirHp: number; theirAr: number; tier: number }>();
  const dmgIn = new Map<number, number>();
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k !== 'hit') continue;
      const oid = e.a === 0 ? e.v : e.v === 0 ? e.a : -1;
      if (oid <= 0) continue;
      const o = m.agents[oid];
      if (!start.has(oid)) start.set(oid, { t: m.t, hp: p.hp, ar: p.armor, d: Math.hypot(o.x - p.x, o.y - p.y), myW: m.weapon(p), theirW: m.weapon(o), theirHp: o.hp, theirAr: o.armor, tier: o.tier });
      if (e.v === 0) dmgIn.set(oid, (dmgIn.get(oid) ?? 0) + e.dmg);
    }
    m.ev.length = 0;
  }
  const k = p.killer;
  if (k > 0 && start.has(k)) {
    const s = start.get(k)!;
    const others = [...dmgIn.entries()].filter(([id]) => id !== k && start.get(id)!.t > m.t - 15).map(([id, d]) => `${m.agents[id].name}:${d.toFixed(0)}`);
    console.log(`#${i} lost to t${s.tier} at ${s.t.toFixed(0)}s (died ${m.t.toFixed(0)}s, ${(m.t - s.t).toFixed(1)}s fight) d=${s.d.toFixed(0)} me hp${s.hp.toFixed(0)}+${s.ar.toFixed(0)} ${s.myW} vs them hp${s.theirHp.toFixed(0)}+${s.theirAr.toFixed(0)} ${s.theirW}; dmg from killer ${dmgIn.get(k)?.toFixed(0)} others ${others.join(' ') || '-'}; they ended hp${m.agents[k].hp.toFixed(0)}`);
  } else console.log(`#${i} died ${m.t.toFixed(0)} cause ${p.cause}`);
}
