import { PRO } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
const N = Number(process.argv[2] ?? 8);
for (let i = 0; i < N; i++) {
  const cfg = makeDay(2 + (i % 7));
  const m = new Match(cfg, { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: PRO, events: false });
  const p = m.player;
  let firstGun = -1;
  let hunters = 0;
  let lastLog = 0;
  const log: string[] = [];
  while (!m.over) {
    m.step(NO_INPUT);
    if (firstGun < 0 && (p.guns[0] || p.guns[1])) firstGun = m.t;
    const h = m.agents.filter((a) => a.alive && a.brain?.hunt).length;
    if (h !== hunters) { hunters = h; }
    if (m.t - lastLog > 10 && p.stage === 'ground') {
      lastLog = m.t;
      let near = 0;
      m.forAgentsNear(p.x, p.y, 60, (e) => { if (e !== p) near++; });
      log.push(`${m.t.toFixed(0)}s hp${p.hp.toFixed(0)} ar${p.armor.toFixed(0)} ${p.guns.map((g) => g?.id ?? '-').join('/')} near60=${near} hunt=${h} goal=${p.brain!.goal}`);
    }
  }
  const r = m.result();
  const k = p.killer >= 0 ? m.agents[p.killer] : null;
  console.log(`#${i} day${cfg.day} ${cfg.twist} place ${r.place} t=${(r.survivedMs / 1000).toFixed(0)} land=${p.landT.toFixed(0)}s firstGun=${firstGun.toFixed(0)} kills=${r.kills} cause=${r.cause} by=${k ? `${k.name}(t${k.tier}) d=${Math.hypot(k.x - p.x, k.y - p.y).toFixed(0)} ${m.weapon(k)} hunt=${k.brain?.hunt}` : '-'}`);
  console.log('   ' + log.join('\n   '));
}
