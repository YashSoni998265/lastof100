import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
for (let i = 0; i < 6; i++) {
  const cfg = makeDay(2 + (i % 7));
  const m = new Match(cfg, { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: PRO, events: true });
  const p = m.player;
  const log: string[] = [];
  const firstShot = new Map<number, string>();
  while (!m.over) {
    m.step(NO_INPUT);
    for (const e of m.ev) {
      if (e.k === 'shot') {
        const a = m.agents[e.a];
        const tg = a.id === 0 ? (a.brain!.tgt) : a.brain?.tgt;
        if (a.id === 0 && tg !== undefined && tg >= 0 && !firstShot.has(tg)) firstShot.set(tg, `${m.t.toFixed(1)} PRO shot first at ${m.agents[tg].name} d=${Math.hypot(m.agents[tg].x - p.x, m.agents[tg].y - p.y).toFixed(0)} calm=${m.calm}`);
        if (a.id !== 0 && tg === 0 && !firstShot.has(a.id)) firstShot.set(a.id, `${m.t.toFixed(1)} ${a.name}/t${a.tier} shot first at PRO d=${Math.hypot(a.x - p.x, a.y - p.y).toFixed(0)} hunt=${a.brain!.hunt} goal=${a.brain!.goal} calm=${m.calm} myHp=${p.hp.toFixed(0)}`);
      }
    }
    m.ev.length = 0;
  }
  console.log(`#${i} died t=${m.t.toFixed(0)} land=${p.landT.toFixed(0)} place=${m.result().place} kills=${p.kills} guns=${p.guns.map((g) => g?.id).join('/')} armor=${p.armorMax}`);
  for (const v of [...firstShot.values()].filter((l) => Number(l.split(' ')[0]) > m.t - 25)) console.log('   ' + v);
}
