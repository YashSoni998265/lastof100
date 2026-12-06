// Server-side game state: daily posts, ranked drops, result checks, leaderboards, Founder traps,
// streaks and flair. Everything is stored in the subreddit's own Redis.
import { context, reddit, redis } from '@devvit/web/server';
import {
  type BootcampResponse,
  type Champ,
  type DayInfo,
  type Flag,
  type LeaderRow,
  MAX_DROPS,
  type MyRun,
  type PracticeRequest,
  type PracticeResponse,
  type Streak,
  type StyleResponse,
  type SubmitRequest,
  type SubmitResponse,
  TRAP_SEATS,
  better,
  fromScore,
  scoreOf,
} from '../../shared/api';
import { type DayConfig, BIOME_INFO, biomeFor, dayAt, dayStartMs, islandNo, makeDay, twistFor } from '../../shared/day';
import { endLine, mmss, postTitle, shareCard } from '../../shared/format';
import type { Cause, FounderTrap } from '../../shared/match';
import { BOOTCAMP_XP, GUN_IDS, cleanStats, dropXp, levelOf, parseStyle, styleAllowed, styleCode, styleName } from '../../shared/progress';
import { verifyRun } from '../../shared/verify';
import { onLand } from '../../shared/world';
import { K, KEEP, num } from './keys';
import { award, getProfile, readCards, saveCard } from './progress';
import { track } from './stats';

export { K };

export const today = (): number => dayAt(Date.now());

export const dayInfo = (d: number): DayInfo => ({ day: d, no: islandNo(d), biome: biomeFor(d), twist: twistFor(d), endsAt: dayStartMs(d + 1) });

export const getDay = (d: number): DayConfig => makeDay(d);

export const currentUsername = async (): Promise<string | null> => {
  if (context.username) return context.username;
  try {
    return (await reddit.getCurrentUsername()) ?? null;
  } catch {
    return null;
  }
};

/** Which island a post belongs to. */
export const postDayOf = async (postId: string | undefined): Promise<number> => {
  const pd = context.postData;
  if (pd && typeof pd.day === 'number') return pd.day;
  if (postId) {
    const v = await redis.get(K.postDay(postId));
    if (v) return parseInt(v, 10);
  }
  return today();
};

// ---------- streaks and flair ----------

export const getStreak = async (u: string): Promise<Streak> => {
  const h = await redis.hGetAll(K.user(u));
  return { cur: num(h.cur), best: num(h.best), last: num(h.last, -999), freezes: num(h.freezes), crowns: num(h.crowns) };
};

/** The streak as it stands today (a missed day without a freeze resets it). */
export const liveStreak = (s: Streak, d: number): Streak => {
  if (s.last >= d - 1) return s;
  if (s.last === d - 2 && s.freezes > 0) return s;
  return { ...s, cur: 0 };
};

const saveStreak = async (u: string, s: Streak) => {
  await redis.hSet(K.user(u), { cur: String(s.cur), best: String(s.best), last: String(s.last), freezes: String(s.freezes), crowns: String(s.crowns) });
};

const bumpStreak = async (u: string, d: number): Promise<Streak> => {
  const s = await getStreak(u);
  if (s.last === d) return s;
  if (s.last === d - 1) s.cur += 1;
  else if (s.last === d - 2 && s.freezes > 0) {
    s.cur += 1;
    s.freezes -= 1;
  } else s.cur = 1;
  s.last = d;
  s.best = Math.max(s.best, s.cur);
  if (s.cur % 7 === 0) s.freezes = Math.min(2, s.freezes + 1);
  await saveStreak(u, s);
  return s;
};

const flairText = (s: Streak, best: MyRun | null, level: number): string =>
  [`Lv ${level}`, s.crowns > 0 ? `👑×${s.crowns}` : '', s.cur > 0 ? `🔥 ${s.cur}-day streak` : '', best ? (best.won ? '🏆 Won today' : `#${best.place} today`) : '']
    .filter(Boolean)
    .join(' · ');

export const updateFlair = async (u: string, s: Streak, best: MyRun | null, level: number) => {
  const text = flairText(s, best, level);
  if (!text || !context.subredditName) return;
  try {
    await reddit.setUserFlair({ subredditName: context.subredditName, username: u, text, backgroundColor: '#2B2154', textColor: 'light' });
  } catch (err) {
    console.error('flair failed', err);
  }
};

/** Sets someone's flair from what's saved (after a level-up outside a ranked drop). */
export const refreshFlair = async (u: string, d: number) => {
  const [s, best, prof] = await Promise.all([getStreak(u), myBest(d, u), getProfile(u)]);
  await updateFlair(u, liveStreak(s, d), best, prof.level);
};

// ---------- traps ----------

export const getTraps = async (d: number): Promise<FounderTrap[]> => {
  const all = await redis.hGetAll(K.traps(d));
  const out: FounderTrap[] = [];
  for (const k of Object.keys(all)) {
    try {
      const t: unknown = JSON.parse(all[k] ?? '');
      if (t && typeof t === 'object' && 'x' in t && 'y' in t && 'u' in t) {
        const { x, y, u } = t;
        if (typeof x === 'number' && typeof y === 'number' && typeof u === 'string') out.push({ x, y, u });
      }
    } catch {
      /* skip a broken entry */
    }
  }
  return out;
};

// ---------- drops ----------

const randomToken = (): string => Math.random().toString(36).slice(2) + Date.now().toString(36);

export const startDrop = async (u: string, d: number) => {
  if (d !== today()) return { ok: false as const, reason: 'expired' };
  const meKey = K.me(d, u);
  const drops = await redis.hIncrBy(meKey, 'drops', 1);
  await redis.expire(meKey, KEEP);
  if (drops > MAX_DROPS) return { ok: false as const, reason: 'drops' };
  const token = randomToken();
  const seed = Math.floor(Math.random() * 2 ** 31);
  await redis.hSet(meKey, { token, startedAt: String(Date.now()), seed: String(seed) });
  const [traps, flags, champ] = await Promise.all([getTraps(d), getFlags(d), getChamp(d)]);
  await markLive(u, d);
  await track('ranked_start', u, d, `drop ${drops} of ${MAX_DROPS}`);
  return { ok: true as const, token, seed, traps: traps.filter((t) => t.u !== u), drop: drops, flags, champ };
};

// ---------- Redditors on the island ----------

/** Someone just started a drop (for "dropping now"). */
export const markLive = async (u: string, d: number): Promise<void> => {
  try {
    await redis.zAdd(K.live(d), { member: u, score: Date.now() });
    await redis.expire(K.live(d), KEEP);
  } catch (err) {
    console.error('live mark failed', err);
  }
};

/** How many Redditors started a drop in the last 15 minutes, and today. Never throws. */
export const liveCounts = async (d: number): Promise<{ live: number; players: number }> => {
  try {
    const [recent, players] = await Promise.all([redis.zRange(K.live(d), Date.now() - 15 * 60_000, '+inf', { by: 'score' }), redis.zCard(K.live(d))]);
    return { live: recent.length, players };
  } catch (err) {
    console.error('live count failed', err);
    return { live: 0, players: 0 };
  }
};

const isCause = (v: unknown): v is Cause => v === 'gun' || v === 'storm' || v === 'lightning' || v === 'trap' || v === 'blast' || v === 'quit';

const parseFlag = (u: string, raw: string | undefined): Flag | null => {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    const g = (k: string): unknown => Reflect.get(v, k);
    const x = g('x');
    const y = g('y');
    const place = g('p');
    const kills = g('k');
    if (typeof x !== 'number' || typeof y !== 'number' || typeof place !== 'number' || typeof kills !== 'number') return null;
    const by = g('by');
    const bt = g('bt');
    const cause = g('c');
    return { u, x, y, place, kills, won: place === 1, by: typeof by === 'string' ? by : null, bt: typeof bt === 'number' ? bt : -1, cause: isCause(cause) ? cause : null, st: styleCode(parseStyle(g('st'))), lv: 1 };
  } catch {
    return null;
  }
};

/** Where today's Redditors fell on their best drops (at most 80, best placed first). */
export const getFlags = async (d: number): Promise<Flag[]> => {
  try {
    return await readFlags(d);
  } catch (err) {
    console.error('flags failed', err);
    return [];
  }
};

const readFlags = async (d: number): Promise<Flag[]> => {
  const all = await redis.hGetAll(K.falls(d));
  const flags = Object.keys(all)
    .map((u) => parseFlag(u, all[u]))
    .filter((f): f is Flag => f !== null)
    .sort((a, b) => a.place - b.place)
    .slice(0, 80);
  const cards = await readCards(flags.map((f) => f.u));
  for (const f of flags) {
    const c = cards.get(f.u);
    if (c) {
      f.lv = c.lv;
      f.st = c.st;
    }
  }
  return flags;
};

/** Yesterday's champion, for the statue on today's island. */
export const getChamp = async (d: number): Promise<Champ | null> => {
  try {
    const c = await champion(d - 1);
    if (!c) return null;
    const cards = await readCards([c.u]);
    return { u: c.u, kills: c.kills, st: cards.get(c.u)?.st ?? styleCode(parseStyle(null)), day: d - 1 };
  } catch (err) {
    console.error('champ failed', err);
    return null;
  }
};

/** One line describing a result, for the play log. Wins start with "WON". */
export const runSummary = (r: Pick<MyRun, 'won' | 'place' | 'kills' | 'survivedMs' | 'cause' | 'killer' | 'killerTier' | 'weapon' | 'caughtBy'>): string => {
  const k = `${r.kills} kill${r.kills === 1 ? '' : 's'}`;
  return r.won ? `WON · ${k} · ${mmss(r.survivedMs)}` : `#${r.place} · ${k} · ${mmss(r.survivedMs)} · ${endLine(r)}`;
};

const isRun = (v: unknown): v is MyRun => !!v && typeof v === 'object' && 'place' in v && 'kills' in v && 'survivedMs' in v && 'won' in v;

const parseRun = (raw: string | undefined): MyRun | null => {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return isRun(v) ? v : null;
  } catch {
    return null;
  }
};

export const myBest = async (d: number, u: string): Promise<MyRun | null> => parseRun(await redis.hGet(K.best(d), u));

export const myState = async (u: string, d: number) => {
  const [me, best, seat, catches] = await Promise.all([redis.hGetAll(K.me(d, u)), myBest(d, u), redis.hGet(K.trapSeat(d), u), redis.hGet(K.catches(d), u)]);
  return { best, drops: num(me.drops), commented: me.commented === '1', trapSeat: num(seat), trapCatches: num(catches) };
};

export const submitDrop = async (u: string, req: SubmitRequest): Promise<SubmitResponse> => {
  const d = req.day;
  const now = today();
  const lateOk = d === now - 1 && Date.now() - dayStartMs(now) < 15 * 60 * 1000;
  if (d !== now && !lateOk) return { type: 'submit', ok: false, reason: 'expired' };
  const meKey = K.me(d, u);
  const me = await redis.hGetAll(meKey);
  if (!me.token || me.token !== req.token) return { type: 'submit', ok: false, reason: 'token' };
  const cfg = getDay(d);
  const elapsed = Date.now() - num(me.startedAt, Date.now());
  const bad = verifyRun(cfg, req, elapsed);
  if (bad) {
    console.error(`rejected run from ${u}: ${bad}`);
    await track('ranked_end', u, d, `not ranked: failed check (${bad})`);
    return { type: 'submit', ok: false, reason: `invalid:${bad}` };
  }
  // One result per token.
  const lock = await redis.hSetNX(meKey, `used:${req.token}`, '1');
  if (!lock) return { type: 'submit', ok: false, reason: 'used' };

  // The first traps planted today become Founder traps on everyone's island.
  let trapSeat = num(await redis.hGet(K.trapSeat(d), u));
  if (!trapSeat && req.trap && onLand(cfg.world, req.trap[0], req.trap[1], 0.99)) {
    const n = num(await redis.get(K.trapCount(d)));
    if (n < TRAP_SEATS) {
      const seat = await redis.incrBy(K.trapCount(d), 1);
      if (seat <= TRAP_SEATS) {
        trapSeat = seat;
        await redis.hSet(K.traps(d), { [String(seat)]: JSON.stringify({ x: Math.round(req.trap[0] * 10) / 10, y: Math.round(req.trap[1] * 10) / 10, u }) });
        await redis.hSet(K.trapSeat(d), { [u]: String(seat) });
        await Promise.all([redis.expire(K.traps(d), KEEP), redis.expire(K.trapSeat(d), KEEP), redis.expire(K.trapCount(d), KEEP)]);
      }
    }
  }
  // Credit the Founder whose trap caught you.
  if (req.caughtBy && req.caughtBy !== u) {
    const owner = await redis.hGet(K.trapSeat(d), req.caughtBy);
    if (owner) {
      await redis.hIncrBy(K.catches(d), req.caughtBy, 1);
      await redis.expire(K.catches(d), KEEP);
    }
  }

  const runs = await redis.incrBy(K.runs(d), 1);
  if (req.won) await redis.incrBy(K.wins(d), 1);
  await Promise.all([redis.expire(K.runs(d), KEEP), redis.expire(K.wins(d), KEEP)]);

  const prev = await myBest(d, u);
  const run: MyRun = {
    place: req.place,
    kills: req.kills,
    dmg: Math.round(req.dmg),
    survivedMs: Math.round(req.survivedMs),
    won: req.won,
    cause: req.cause,
    killer: req.killer,
    killerTier: req.killerTier,
    weapon: req.weapon,
    rank: 0,
    runs,
    commented: me.commented === '1',
    trapSeat,
    trapCatches: num(await redis.hGet(K.catches(d), u)),
    caughtBy: req.caughtBy,
  };
  const improved = better(run, prev);
  if (improved) await redis.zAdd(K.lb(d), { member: u, score: scoreOf(run) });
  const [card, idx] = await Promise.all([redis.zCard(K.lb(d)), redis.zRank(K.lb(d), u)]);
  const rank = idx === undefined ? card : card - idx;
  run.rank = rank;
  const best: MyRun = improved ? run : { ...(prev ?? run), rank, runs, trapSeat, trapCatches: run.trapCatches };
  await redis.hSet(K.best(d), { [u]: JSON.stringify(best) });
  await Promise.all([redis.expire(K.lb(d), KEEP), redis.expire(K.best(d), KEEP)]);
  const profile = await getProfile(u);
  // A flag where you fell on your best drop, for everyone else's island.
  if (improved) {
    const n = Math.floor(req.path.length / 2);
    const at = n > 0 ? [req.path[n * 2 - 2], req.path[n * 2 - 1]] : req.land;
    if (at && onLand(cfg.world, at[0], at[1], 1.02)) {
      await redis.hSet(K.falls(d), { [u]: JSON.stringify({ x: at[0], y: at[1], p: run.place, k: run.kills, by: run.killer, bt: run.killerTier, c: run.cause, st: profile.style }) });
      await redis.expire(K.falls(d), KEEP);
    }
  }
  // Missions and XP. The checked result wins over the game's own count.
  const stats = cleanStats(req.stats);
  stats.kills = Math.min(stats.kills, run.kills);
  for (const g of GUN_IDS) stats.wk[g] = Math.min(stats.wk[g], run.kills);
  stats.nadeKills = Math.min(stats.nadeKills, run.kills);
  stats.dmg = run.dmg;
  stats.place = run.place;
  stats.survived = Math.floor(run.survivedMs / 1000);
  stats.won = run.won ? 1 : 0;
  const prog = await award(u, d, stats, dropXp(run.place, run.kills, run.won));
  const level = levelOf(prog.xp);
  const streak = await bumpStreak(u, d);
  await updateFlair(u, streak, best, level);
  await saveCard(u, level, profile.style);
  await track('ranked_end', u, d, `${runSummary(run)} · +${prog.gain.after - prog.gain.before} XP`);
  return { type: 'submit', ok: true, run, best, improved, streak, dropsLeft: Math.max(0, MAX_DROPS - num(me.drops)), gain: prog.gain, xp: prog.xp, missions: prog.missions };
};

/** A finished practice drop: logged, and counted towards today's missions. */
export const practiceDone = async (u: string | null, req: PracticeRequest): Promise<PracticeResponse> => {
  const d = today();
  const detail = typeof req.detail === 'string' ? req.detail.slice(0, 120) : '';
  if (!u) {
    await track('practice_end', null, Number.isInteger(req.day) ? req.day : d, detail);
    return { type: 'practice', ok: false, gain: null, xp: 0, missions: [] };
  }
  const prog = await award(u, d, cleanStats(req.stats), 0);
  const gained = prog.gain.after - prog.gain.before;
  await track('practice_end', u, Number.isInteger(req.day) ? req.day : d, gained > 0 ? `${detail} · +${gained} XP` : detail);
  if (levelOf(prog.gain.after) !== levelOf(prog.gain.before)) {
    const p = await getProfile(u);
    await saveCard(u, p.level, p.style);
    await refreshFlair(u, d);
  }
  return { type: 'practice', ok: true, gain: prog.gain, xp: prog.xp, missions: prog.missions };
};

/** Boot camp finished: XP once, and the Recruit beret. */
export const bootcampDone = async (u: string): Promise<BootcampResponse> => {
  const first = await redis.hSetNX(K.user(u), 'boot', '1');
  const d = today();
  if (!first) {
    const p = await getProfile(u);
    return { type: 'bootcamp', ok: true, gain: null, xp: p.xp };
  }
  const prog = await award(u, d, null, 0, BOOTCAMP_XP);
  const p = await getProfile(u);
  await saveCard(u, p.level, p.style);
  if (levelOf(prog.gain.after) !== levelOf(prog.gain.before)) await refreshFlair(u, d);
  await track('practice_end', u, d, `Finished boot camp · +${BOOTCAMP_XP} XP`);
  return { type: 'bootcamp', ok: true, gain: prog.gain, xp: prog.xp };
};

/** Saves a style, if everything in it is unlocked. */
export const setStyle = async (u: string, code: unknown): Promise<StyleResponse> => {
  const style = parseStyle(code);
  if (typeof code !== 'string' || styleCode(style) !== code) return { type: 'style', ok: false, reason: 'unknown' };
  const p = await getProfile(u);
  if (!styleAllowed(style, { level: p.level, boot: p.boot, crowns: p.crowns })) return { type: 'style', ok: false, reason: 'locked' };
  await redis.hSet(K.user(u), { style: code });
  await saveCard(u, p.level, code);
  return { type: 'style', ok: true };
};

// ---------- leaderboards ----------

export const leaderboard = async (d: number, limit: number, withAvatars: number): Promise<LeaderRow[]> => {
  const rows = await redis.zRange(K.lb(d), 0, limit - 1, { reverse: true, by: 'rank' });
  if (rows.length === 0) return [];
  const avatars = await Promise.all(
    rows.map(async (r, i) => {
      if (i >= withAvatars) return null;
      try {
        return (await reddit.getSnoovatarUrl(r.member)) ?? null;
      } catch {
        return null;
      }
    })
  );
  const cards = await readCards(rows.map((r) => r.member));
  return rows.map((r, i) => {
    const s = fromScore(r.score);
    const c = cards.get(r.member);
    return { rank: i + 1, u: r.member, place: s.place, kills: s.kills, survivedMs: s.survivedMs, won: s.place === 1, avatar: avatars[i] ?? null, lv: c?.lv ?? 1, st: c?.st ?? styleCode(parseStyle(null)) };
  });
};

export const myLeaderRow = async (d: number, u: string): Promise<LeaderRow | null> => {
  const [score, idx, card] = await Promise.all([redis.zScore(K.lb(d), u), redis.zRank(K.lb(d), u), redis.zCard(K.lb(d))]);
  if (score === undefined || idx === undefined) return null;
  const s = fromScore(score);
  const c = (await readCards([u])).get(u);
  return { rank: card - idx, u, place: s.place, kills: s.kills, survivedMs: s.survivedMs, won: s.place === 1, avatar: null, lv: c?.lv ?? 1, st: c?.st ?? styleCode(parseStyle(null)) };
};

export const dayCounts = async (d: number) => {
  const [runs, wins, traps] = await Promise.all([redis.get(K.runs(d)), redis.get(K.wins(d)), redis.get(K.trapCount(d))]);
  return { runs: num(runs ?? undefined), wins: num(wins ?? undefined), trapSeats: Math.min(TRAP_SEATS, num(traps ?? undefined)) };
};

// ---------- posts, comments and champions ----------

const resultsThreadText = (d: number): string =>
  `🏝️ **Island #${islandNo(d)} results thread** · ${BIOME_INFO[biomeFor(d)].name}\n\n` +
  `Finish a drop, then tap **Comment my result** in the game to post your card here. ` +
  `Hot drops, clutch wins, sneaky traps and lightning rage all welcome.`;

/** Creates the day's post (once) with its pinned results thread. Returns the post id. */
export const ensureDayPost = async (d: number): Promise<string> => {
  const existing = await redis.get(K.post(d));
  if (existing) return existing;
  const got = await redis.set(K.postLock(d), '1', { nx: true, expiration: new Date(Date.now() + 60_000) });
  if (!got) {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const again = await redis.get(K.post(d));
      if (again) return again;
    }
    throw new Error('post creation in progress');
  }
  const b = BIOME_INFO[biomeFor(d)];
  const post = await reddit.submitCustomPost({
    title: postTitle(d),
    postData: { day: d },
    textFallback: { text: `Last of 100 #${islandNo(d)} · ${b.name}. A daily battle royale: you against 99 trained bots. Open this post in the Reddit app or on reddit.com to play.` },
  });
  await redis.set(K.post(d), post.id);
  await redis.set(K.postDay(post.id), String(d));
  try {
    const c = await reddit.submitComment({ id: post.id, text: resultsThreadText(d), runAs: 'APP' });
    await c.distinguish(true);
    await redis.set(K.sticky(d), c.id);
  } catch (err) {
    console.error('results thread failed', err);
  }
  return post.id;
};

/**
 * The pinned "always today" post: one link that never goes out of date. It has no day of its own,
 * so it always opens the current island (see postDayOf), while each day still gets its own post and
 * results thread. Made once, pinned to the top of the subreddit, and made again only if it's gone.
 */
export const ensureHubPost = async (): Promise<string> => {
  const existing = await redis.get(K.hub);
  if (existing) {
    try {
      const p = await reddit.getPostById(`t3_${existing.replace('t3_', '')}`);
      if (!p.removed && p.authorName !== '[deleted]') return existing;
    } catch {
      // Deleted: make a new one below.
    }
  }
  const got = await redis.set(K.hubLock, '1', { nx: true, expiration: new Date(Date.now() + 60_000) });
  if (!got) {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const again = await redis.get(K.hub);
      if (again && again !== existing) return again;
    }
    throw new Error('always-today post creation in progress');
  }
  const post = await reddit.submitCustomPost({
    title: "🪂 Last of 100 · Play today's island (a new island every day)",
    postData: { live: true },
    textFallback: { text: "Last of 100: a daily battle royale. You against 99 trained bots on a new island every day. This post always opens today's island. Open it in the Reddit app or on reddit.com to play." },
  });
  await redis.set(K.hub, post.id);
  try {
    await post.sticky(1);
  } catch (err) {
    console.error('could not pin the always-today post', err);
  }
  console.log(`[hub] always-today post ${post.id}`);
  return post.id;
};

const asThingId = (id: string): `t1_${string}` | `t3_${string}` => {
  if (id.startsWith('t1_')) return `t1_${id.slice(3)}`;
  if (id.startsWith('t3_')) return `t3_${id.slice(3)}`;
  return `t3_${id}`;
};

export const commentResult = async (u: string, d: number): Promise<{ ok: boolean; reason?: string }> => {
  const meKey = K.me(d, u);
  const [me, best] = await Promise.all([redis.hGetAll(meKey), myBest(d, u)]);
  if (!best) return { ok: false, reason: 'no-result' };
  if (me.commented === '1') return { ok: false, reason: 'already' };
  const target = (await redis.get(K.sticky(d))) ?? (await redis.get(K.post(d))) ?? context.postId;
  if (!target) return { ok: false, reason: 'no-thread' };
  const p = await getProfile(u);
  const text = shareCard(d, best, { level: p.level, style: styleName(parseStyle(p.style)) }).split('\n').join('  \n');
  const tid = asThingId(target);
  try {
    await reddit.submitComment({ id: tid, text, runAs: 'USER' });
  } catch (err) {
    console.error('comment as user failed, posting as app', err);
    await reddit.submitComment({ id: tid, text: `**${u}**  \n${text}`, runAs: 'APP' });
  }
  await redis.hSet(meKey, { commented: '1' });
  await track('comment', u, d, runSummary(best));
  return { ok: true };
};

export const champion = async (d: number): Promise<{ u: string; kills: number } | null> => {
  const top = await redis.zRange(K.lb(d), 0, 0, { reverse: true, by: 'rank' });
  const first = top[0];
  return first ? { u: first.member, kills: fromScore(first.score).kills } : null;
};

/** Crowns yesterday's best player once: a crown on their flair and a shout-out in the thread. */
export const crownChampion = async (d: number) => {
  const won = await champion(d);
  if (!won) return;
  const already = await redis.set(K.champ(d), won.u, { nx: true });
  if (!already) return;
  const s = await getStreak(won.u);
  s.crowns += 1;
  await saveStreak(won.u, s);
  const prof = await getProfile(won.u);
  await updateFlair(won.u, liveStreak(s, d + 1), null, prof.level);
  const target = (await redis.get(K.sticky(d))) ?? (await redis.get(K.post(d)));
  if (target) {
    try {
      await reddit.submitComment({ id: asThingId(target), text: `👑 **${won.u}** is the champion of Island #${islandNo(d)} with ${won.kills} kill${won.kills === 1 ? '' : 's'}. GG!`, runAs: 'APP' });
    } catch (err) {
      console.error('champion comment failed', err);
    }
  }
};
