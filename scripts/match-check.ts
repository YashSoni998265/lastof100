// Plays many matches headless with the autopilot standing in for a player, and prints
// how often it wins, where it places, how it dies and how fast the lobby thins out.
// Usage: node dist/match-check.mjs [matches] [pro|rookie|regular|veteran|elite] [full]
import { PRO, TIERS } from '../src/shared/ai';
import { makeDay } from '../src/shared/day';
import { DT, Match, NO_INPUT } from '../src/shared/match';

const N = Number(process.argv[2] ?? 20);
const who = process.argv[3] ?? 'pro';
const flags = process.argv.slice(4);
const full = flags.includes('full');
const tier = who === 'pro' ? PRO : who === 'passive' ? { ...PRO, engage: 0.01 } : who === 'super' ? { ...PRO, aimErr: 0.015, react: 0.12, lag: 0.04 } : TIERS[['rookie', 'regular', 'veteran', 'elite'].indexOf(who)];
if (!tier) throw new Error(`unknown tier ${who}`);

const marks = [45, 60, 90, 120, 150, 180, 210, 240, 270, 300];
const aliveAt: Record<number, number[]> = Object.fromEntries(marks.map((m) => [m, []]));
const causes: Record<string, number> = {};
const allCauses: Record<string, number> = {};
const killerTiers: Record<string, number> = {};
const places: number[] = [];
const kills: number[] = [];
const surv: number[] = [];
const caught: number[] = [];
let wins = 0;
let ms = 0;
let endT = 0;
for (let i = 0; i < N; i++) {
  const day = 2 + (i % 7);
  const cfg = makeDay(day);
  const m = new Match(cfg, { seed: 7000 + i * 13, name: 'pilot', autopilot: true, autoTier: tier, events: false, runToEnd: full, noHunters: flags.includes('nohunt'), noAimed: flags.includes('noaim'), tppSim: flags.includes('tpp'), view: flags.includes('fix') ? 'tpp' : undefined });
  const t0 = performance.now();
  while (!m.over) {
    m.step(NO_INPUT);
    for (const mk of marks) if (Math.abs(m.t - mk) < DT / 2) aliveAt[mk].push(m.alive);
  }
  ms += performance.now() - t0;
  endT += m.t;
  const r = m.result();
  if (r.won) wins++;
  places.push(r.place);
  kills.push(r.kills);
  surv.push(r.survivedMs / 1000);
  const c = r.won ? 'won' : (r.cause ?? '?');
  causes[c] = (causes[c] ?? 0) + 1;
  if (r.cause === 'gun') {
    const k = r.killerTier >= 0 ? TIERS[r.killerTier].name : '?';
    killerTiers[k] = (killerTiers[k] ?? 0) + 1;
  }
  for (const a of m.agents) if (!a.alive && a.cause) allCauses[a.cause] = (allCauses[a.cause] ?? 0) + 1;
  caught.push(m.traps.filter((t) => t.used).length);
}
const avg = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const med = (v: number[]) => (v.length ? v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0);
console.log(`${who}: ${N} matches, ${(ms / N).toFixed(0)} ms each, match ends ~${(endT / N).toFixed(0)} s`);
console.log(`wins ${wins}/${N} = ${((wins / N) * 100).toFixed(0)}%   place avg ${avg(places).toFixed(1)} median ${med(places)}   top10 ${places.filter((p) => p <= 10).length}`);
console.log(`kills avg ${avg(kills).toFixed(2)}  max ${Math.max(...kills)}   survived avg ${avg(surv).toFixed(0)} s   traps sprung/match ${avg(caught).toFixed(1)}`);
console.log('your end:', causes, ' killed by:', killerTiers);
console.log('everyone:', allCauses);
console.log('alive at:', marks.map((mk) => `${mk}s=${avg(aliveAt[mk]).toFixed(0)}(${aliveAt[mk].length})`).join(' '));
