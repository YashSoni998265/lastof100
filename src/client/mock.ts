// Offline stand-in for the server, used for local testing (?mock in the URL).
import { type Champ, type Flag, type InitResponse, type LeaderRow, type LogEntry, MAX_DROPS, type MyRun, type StatsResponse, type Streak, TRAP_SEATS, type XpGain, better } from '../shared/api';
import { biomeFor, dayAt, dayStartMs, islandNo, makeDay, twistFor } from '../shared/day';
import type { FounderTrap } from '../shared/match';
import {
  BOOTCAMP_XP,
  CHUTES,
  DEFAULT_STYLE,
  HATS,
  MISSION_XP,
  type MatchStats,
  type MissionSave,
  SUITS,
  addStats,
  cleanStats,
  dropXp,
  levelOf,
  missionStates,
  missionsFor,
  parseStyle,
  styleAllowed,
  styleCode,
} from '../shared/progress';
import { mulberry32 } from '../shared/rng';
import { verifyRun } from '../shared/verify';
import { onLand } from '../shared/world';
import type { Api } from './net';

const PLAYERS = ['kiwi_bandit', 'tidewalker', 'pinecone_pilot', 'mossy_mango', 'quietstorm88', 'lagoon_larry', 'sock_goblin', 'captain_crumbs', 'nightowl_nova', 'toast_ninja', 'frostbyte_fox', 'wanderwhale', 'crispy_kale', 'solar_sardine', 'zeta_zebra', 'bubbleteadad', 'lazy_comet', 'gravel_gremlin', 'maple_mosh', 'wobblytaco', 'pixel_puddle', 'jellybean_jo', 'cosmic_crouton'];

const fakeTraps = (day: number, n: number): FounderTrap[] => {
  const w = makeDay(day).world;
  const R = mulberry32(day * 977 + 5);
  const out: FounderTrap[] = [];
  for (let i = 0; i < n && w.buildings.length; i++) {
    const b = w.buildings[Math.floor(R() * w.buildings.length)];
    out.push({ x: Math.round((b.x1 + 3 + R() * 4) * 10) / 10, y: Math.round(((b.y0 + b.y1) / 2) * 10) / 10, u: PLAYERS[i % PLAYERS.length] });
  }
  return out;
};

/** A made-up style for a fake player. */
const fakeStyle = (R: () => number): string => styleCode({ suit: SUITS[Math.floor(R() * SUITS.length)].id, hat: HATS[Math.floor(R() * (HATS.length - 1))].id, chute: CHUTES[Math.floor(R() * CHUTES.length)].id });

/** Flags where other Redditors fell today. */
const fakeFlags = (day: number, n: number): Flag[] => {
  const w = makeDay(day).world;
  const R = mulberry32(day * 131 + 7);
  const killers = ['Viper', 'Falcon', 'Raven', 'Cobra', 'Lynx', 'Mamba', 'Hornet'];
  const out: Flag[] = [];
  for (let i = 0; i < n * 20 && out.length < n; i++) {
    const t = w.towns[Math.floor(R() * w.towns.length)];
    const x = t.x + (R() - 0.5) * 160;
    const y = t.y + (R() - 0.5) * 160;
    if (!onLand(w, x, y, 0.97)) continue;
    const place = out.length === 0 ? 1 : 2 + Math.floor(R() * 90);
    const cause = place === 1 ? null : R() < 0.75 ? 'gun' : R() < 0.5 ? 'storm' : 'lightning';
    const by = cause === 'gun' ? killers[Math.floor(R() * killers.length)] : null;
    out.push({ u: PLAYERS[out.length % PLAYERS.length], x, y, place, kills: Math.floor(R() * 9), won: place === 1, by, bt: by ? Math.floor(R() * 4) : -1, cause, st: fakeStyle(R), lv: 1 + Math.floor(R() * 12) });
  }
  return out;
};

export const makeMockApi = (): Api => {
  const q = new URLSearchParams(window.location.search);
  const today = q.has('day') ? parseInt(q.get('day') ?? '0', 10) : dayAt(Date.now());
  const user = q.get('user') ?? 'you';
  const seats = Math.min(TRAP_SEATS, parseInt(q.get('traps') ?? '23', 10));
  let streak: Streak = { cur: 6, best: 11, last: today - 1, freezes: 1, crowns: 2 };
  let drops = q.has('played') ? 1 : 0;
  let best: MyRun | null = q.has('played')
    ? { place: 7, kills: 4, dmg: 512, survivedMs: 231_000, won: false, cause: 'gun', killer: 'Viper', killerTier: 3, weapon: 'rifle', rank: 12, runs: 1204, commented: false, trapSeat: 17, trapCatches: 3, caughtBy: null }
    : null;
  let token = '';
  const traps = fakeTraps(today, seats);
  const flags = fakeFlags(today, q.has('noflags') ? 0 : 24);
  const champ: Champ = { u: 'tidewalker', kills: 14, st: 'royal.crown.galaxy', day: today - 1 };
  // Levels, missions and style (?xp=… and ?boot to test).
  let xp = q.has('xp') ? parseInt(q.get('xp') ?? '0', 10) : q.has('played') ? 650 : 0;
  let boot = q.has('boot') || q.has('played');
  let style = styleCode(parseStyle(q.get('style') ?? styleCode(DEFAULT_STYLE)));
  let save: MissionSave = { p: [0, 0, 0], d: [false, false, false] };
  const award = (stats: MatchStats | null, drop: number, bootXp = 0): { gain: XpGain; xp: number } => {
    const done: { text: string; xp: number }[] = [];
    if (stats) {
      const r = addStats(today, save, stats);
      save = r.save;
      const defs = missionsFor(today);
      for (const i of r.finished) done.push({ text: defs[i].text, xp: MISSION_XP[defs[i].tier] });
    }
    const add = drop + bootXp + done.reduce((a, m) => a + m.xp, 0);
    xp += add;
    return { gain: { before: xp - add, after: xp, drop, missions: done, boot: bootXp }, xp };
  };
  const card = (i: number) => {
    const R = mulberry32(i * 31 + 3);
    return { lv: 2 + Math.floor(R() * 14), st: fakeStyle(R) };
  };
  const t0 = Date.now();
  const log: LogEntry[] = [
    { t: t0 - 60_000, u: 'kiwi_bandit', e: 'ranked_end', d: today, x: '#12 · 3 kills · 3:02 · Taken out by ★ Viper (Assault Rifle)' },
    { t: t0 - 5 * 60_000, u: 'kiwi_bandit', e: 'ranked_start', d: today, x: 'drop 1 of 3' },
    { t: t0 - 6 * 60_000, u: 'kiwi_bandit', e: 'open', d: today, x: '' },
    { t: t0 - 40 * 60_000, u: null, e: 'practice_end', d: today, x: '#61 · 0 kills · 1:20 · Lost to the storm' },
    { t: t0 - 44 * 60_000, u: null, e: 'practice_start', d: today, x: 'practice' },
    { t: t0 - 3 * 3600_000, u: 'tidewalker', e: 'ranked_end', d: today, x: 'WON · 14 kills · 4:51' },
    { t: t0 - 3 * 3600_000 - 300_000, u: 'tidewalker', e: 'ranked_start', d: today, x: 'drop 2 of 3' },
    { t: t0 - 26 * 3600_000, u: 'mossy_mango', e: 'comment', d: today - 1, x: '#4 · 6 kills · 4:10 · Struck by lightning' },
  ];
  const top = (): LeaderRow[] =>
    ['tidewalker', 'nightowl_nova', 'mossy_mango', 'quietstorm88', 'pinecone_pilot', 'lagoon_larry', 'toast_ninja', 'kiwi_bandit', 'captain_crumbs', 'frostbyte_fox'].map((u, i) => ({
      rank: i + 1,
      u,
      place: i < 2 ? 1 : i + 1,
      kills: 14 - i,
      survivedMs: 290_000 - i * 9000,
      won: i < 2,
      avatar: null,
      ...(u === 'tidewalker' ? { lv: 14, st: champ.st } : card(i)),
    }));

  return {
    async init(): Promise<InitResponse> {
      return {
        type: 'init',
        username: user,
        avatar: null,
        day: { day: today, no: islandNo(today), biome: biomeFor(today), twist: twistFor(today), endsAt: dayStartMs(today + 1) },
        today,
        todayPostId: 't3_mock',
        runs: 1204,
        wins: 87,
        trapSeats: seats,
        me: { best, drops, streak, trapSeat: best?.trapSeat ?? 0, trapCatches: best?.trapCatches ?? 0, xp, missions: missionStates(today, save), style, boot },
        top: top(),
        champion: champ,
        live: q.has('quiet') ? 0 : 7,
        players: 41,
        isMod: true,
      };
    },
    async track(req) {
      log.unshift({ t: Date.now(), u: user, e: req.e, d: req.day, x: req.detail ?? '' });
    },
    async stats(): Promise<StatsResponse> {
      const days = Array.from({ length: 14 }, (_, i) => {
        const k = Math.max(0, 9 - i);
        return { day: today - i, cards: k * 37, viewers: k * 21, opens: k * 9, openers: k * 6, players: k * 4, ranked: k * 7, rankedDone: k * 6, practice: k * 5, practiceDone: k * 4, wins: Math.floor(k / 3), comments: k };
      });
      return { type: 'stats', allTime: { cards: 1830, opens: 412, openers: 151, players: 97, matches: 655, wins: 21 }, days, recent: log, top: PLAYERS.slice(0, 8).map((u, i) => ({ u, matches: 30 - i * 3 })) };
    },
    async start() {
      if (drops >= MAX_DROPS) return { type: 'start', ok: false, reason: 'drops' };
      drops++;
      token = `mock${drops}`;
      return { type: 'start', ok: true, token, seed: Math.floor(Math.random() * 2 ** 31), traps, drop: drops, flags, champ };
    },
    async island(day) {
      return { type: 'island', day, traps, flags, champ };
    },
    async practice(req) {
      const r = award(cleanStats(req.stats), 0);
      log.unshift({ t: Date.now(), u: user, e: 'practice_end', d: req.day, x: req.detail });
      return { type: 'practice', ok: true, gain: r.gain, xp: r.xp, missions: missionStates(today, save) };
    },
    async bootcamp() {
      if (boot) return { type: 'bootcamp', ok: true, gain: null, xp };
      boot = true;
      const r = award(null, 0, BOOTCAMP_XP);
      return { type: 'bootcamp', ok: true, gain: r.gain, xp: r.xp };
    },
    async style(code) {
      const st = parseStyle(code);
      if (!styleAllowed(st, { level: levelOf(xp), boot, crowns: streak.crowns })) return { type: 'style', ok: false, reason: 'locked' };
      style = styleCode(st);
      return { type: 'style', ok: true };
    },
    async submit(req) {
      if (req.token !== token) return { type: 'submit', ok: false, reason: 'token' };
      const bad = verifyRun(makeDay(req.day), req, Number.MAX_SAFE_INTEGER);
      if (bad) return { type: 'submit', ok: false, reason: `invalid:${bad}` };
      token = '';
      const run: MyRun = {
        place: req.place,
        kills: req.kills,
        dmg: Math.round(req.dmg),
        survivedMs: req.survivedMs,
        won: req.won,
        cause: req.cause,
        killer: req.killer,
        killerTier: req.killerTier,
        weapon: req.weapon,
        rank: Math.max(1, Math.round(req.place * 6)),
        runs: 1205,
        commented: false,
        trapSeat: req.trap ? best?.trapSeat || seats + 1 : (best?.trapSeat ?? 0),
        trapCatches: best?.trapCatches ?? 0,
        caughtBy: req.caughtBy,
      };
      const improved = better(run, best);
      if (improved) best = run;
      streak = { ...streak, cur: streak.last === req.day ? streak.cur : streak.cur + 1, best: Math.max(streak.best, streak.cur + 1), last: req.day };
      const stats = cleanStats(req.stats);
      stats.place = req.place;
      stats.won = req.won ? 1 : 0;
      stats.survived = Math.floor(req.survivedMs / 1000);
      const r = award(stats, dropXp(req.place, req.kills, req.won));
      return { type: 'submit', ok: true, run, best: best ?? run, improved, streak, dropsLeft: MAX_DROPS - drops, gain: r.gain, xp: r.xp, missions: missionStates(today, save) };
    },
    async leaderboard(day) {
      return { type: 'leaderboard', day, rows: top(), me: best ? { rank: best.rank, u: user, place: best.place, kills: best.kills, survivedMs: best.survivedMs, won: best.won, avatar: null, lv: levelOf(xp), st: style } : null, runs: 1204 };
    },
    async comment() {
      if (best) best = { ...best, commented: true };
      return { type: 'comment', ok: true };
    },
  };
};
