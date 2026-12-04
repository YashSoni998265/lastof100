import { makeDay } from '../src/shared/day';
import { Match, NO_INPUT } from '../src/shared/match';
import { WEAPONS } from '../src/shared/weapons';
const at = Number(process.argv[2] ?? 90);
const bots: Record<string, number> = {};
const pro: Record<string, number> = {};
let botN = 0, proN = 0, botArmor = 0, proArmor = 0;
for (let i = 0; i < 12; i++) {
  const m = new Match(makeDay(2 + (i % 7)), { seed: 40 + i, name: 'p', autopilot: true, events: false, runToEnd: true });
  while (m.t < at && !m.over) m.step(NO_INPUT);
  for (const a of m.agents) {
    if (!a.alive || a.stage !== 'ground') continue;
    let best = 'none';
    let r = -1;
    for (const g of a.guns) if (g && WEAPONS[g.id].rank > r) { r = WEAPONS[g.id].rank; best = g.id; }
    const tgt = a.id === 0 ? pro : bots;
    tgt[best] = (tgt[best] ?? 0) + 1;
    if (a.id === 0) { proN++; proArmor += a.armor > 0 ? 1 : 0; } else { botN++; botArmor += a.armor > 0 ? 1 : 0; }
  }
  console.log(`match ${i}: loot taken ${m.loot.filter((l) => l.taken).length}/${m.loot.length}, pro ${m.player.alive ? m.player.guns.map((g) => g?.id).join('/') + ' ar' + m.player.armor : 'dead'}`);
}
const pct = (o: Record<string, number>, n: number) => Object.entries(o).map(([k, v]) => `${k} ${((v / n) * 100).toFixed(0)}%`).join(', ');
console.log(`at ${at}s bots best gun: ${pct(bots, botN)}  armor ${((botArmor / botN) * 100).toFixed(0)}%`);
console.log(`at ${at}s pro best gun: ${pct(pro, proN)}  armor ${proN ? ((proArmor / proN) * 100).toFixed(0) : '-'}% (alive ${proN})`);
