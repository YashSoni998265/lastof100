// The play log: who saw the post, who opened the game and who actually played.
// Only moderators can read it. Everything stays in the subreddit's own Redis.
import { context, reddit, redis } from '@devvit/web/server';
import type { DayStats, LogEntry, StatsResponse } from '../../shared/api';

const DAY_KEEP = 60 * 60 * 24 * 120;
/** How many log lines to keep (newest first). */
const LOG_MAX = 3000;

const S = {
  all: 'st:all',
  openers: 'st:openers',
  players: 'st:players',
  matches: 'st:matches',
  log: 'st:log',
  day: (d: number) => `st:d:${d}`,
  viewers: (d: number) => `st:d:${d}:viewers`,
  dayOpeners: (d: number) => `st:d:${d}:openers`,
  dayPlayers: (d: number) => `st:d:${d}:players`,
  mod: (u: string) => `st:mod:${u}`,
};

export type LogKind = 'card' | 'open' | 'ranked_start' | 'ranked_end' | 'practice_start' | 'practice_end' | 'comment';

const num = (v: string | undefined): number => {
  const n = parseInt(v ?? '0', 10);
  return Number.isFinite(n) ? n : 0;
};

const addLog = async (e: LogKind, u: string | null, d: number, x: string): Promise<void> => {
  const t = Date.now();
  // A random tag keeps two identical lines in the same millisecond apart.
  await redis.zAdd(S.log, { member: JSON.stringify({ t, u, e, d, x, r: Math.random().toString(36).slice(2, 7) }), score: t });
  if (Math.random() < 0.05) {
    const n = await redis.zCard(S.log);
    if (n > LOG_MAX) await redis.zRemRangeByRank(S.log, 0, n - LOG_MAX - 1);
  }
};

/** Records something a player did. Never throws: the log must not get in the way of the game. */
export const track = async (e: LogKind, u: string | null, d: number, x = ''): Promise<void> => {
  try {
    const dk = S.day(d);
    const now = String(Date.now());
    const ops: Promise<unknown>[] = [];
    if (e === 'card') {
      ops.push(redis.hIncrBy(dk, 'cards', 1), redis.hIncrBy(S.all, 'cards', 1));
      if (u) ops.push(redis.hSetNX(S.viewers(d), u, now));
    } else if (e === 'open') {
      ops.push(redis.hIncrBy(dk, 'opens', 1), redis.hIncrBy(S.all, 'opens', 1), addLog(e, u, d, x));
      if (u) ops.push(redis.hSetNX(S.dayOpeners(d), u, now), redis.hSetNX(S.openers, u, now));
    } else if (e === 'ranked_start' || e === 'practice_start') {
      const f = e === 'ranked_start' ? 'ranked' : 'practice';
      ops.push(redis.hIncrBy(dk, f, 1), redis.hIncrBy(S.all, f, 1), addLog(e, u, d, x));
      if (u) ops.push(redis.hIncrBy(S.dayPlayers(d), u, 1), redis.hSetNX(S.players, u, now), redis.zIncrBy(S.matches, u, 1));
    } else if (e === 'ranked_end' || e === 'practice_end') {
      ops.push(redis.hIncrBy(dk, e === 'ranked_end' ? 'rankedDone' : 'practiceDone', 1), addLog(e, u, d, x));
      if (x.startsWith('WON')) ops.push(redis.hIncrBy(dk, 'wins', 1), redis.hIncrBy(S.all, 'wins', 1));
    } else if (e === 'comment') {
      ops.push(redis.hIncrBy(dk, 'comments', 1), addLog(e, u, d, x));
    }
    await Promise.all(ops);
    await Promise.all([redis.expire(dk, DAY_KEEP), redis.expire(S.viewers(d), DAY_KEEP), redis.expire(S.dayOpeners(d), DAY_KEEP), redis.expire(S.dayPlayers(d), DAY_KEEP)]);
    if (e !== 'card') console.log(`[play] ${u ? `u/${u}` : 'logged-out visitor'} ${e}${x ? ` · ${x}` : ''} · island #${d + 1}`);
  } catch (err) {
    console.error('track failed', err);
  }
};

/** Is this user a moderator of the subreddit? Cached for ten minutes. */
export const isModerator = async (u: string | null): Promise<boolean> => {
  const sub = context.subredditName;
  if (!u || !sub) return false;
  try {
    const cached = await redis.get(S.mod(u));
    if (cached) return cached === '1';
  } catch {
    /* fall through to the API */
  }
  let mod = false;
  try {
    const list = await reddit.getModerators({ subredditName: sub, username: u }).all();
    mod = list.some((m) => m.username.toLowerCase() === u.toLowerCase());
  } catch (err) {
    console.error('moderator check failed', err);
  }
  try {
    await redis.set(S.mod(u), mod ? '1' : '0', { expiration: new Date(Date.now() + 10 * 60_000) });
  } catch {
    /* not critical */
  }
  return mod;
};

const isLog = (v: unknown): v is LogEntry =>
  !!v && typeof v === 'object' && 't' in v && typeof v.t === 'number' && 'e' in v && typeof v.e === 'string' && 'd' in v && typeof v.d === 'number' && 'x' in v && typeof v.x === 'string' && 'u' in v && (v.u === null || typeof v.u === 'string');

const dayStats = async (d: number): Promise<DayStats> => {
  const [h, viewers, openers, players] = await Promise.all([redis.hGetAll(S.day(d)), redis.hLen(S.viewers(d)), redis.hLen(S.dayOpeners(d)), redis.hLen(S.dayPlayers(d))]);
  return {
    day: d,
    cards: num(h.cards),
    viewers,
    opens: num(h.opens),
    openers,
    players,
    ranked: num(h.ranked),
    rankedDone: num(h.rankedDone),
    practice: num(h.practice),
    practiceDone: num(h.practiceDone),
    wins: num(h.wins),
    comments: num(h.comments),
  };
};

export const getStats = async (today: number, days = 14): Promise<StatsResponse> => {
  const [all, openers, players, logRaw, topRaw, perDay] = await Promise.all([
    redis.hGetAll(S.all),
    redis.hLen(S.openers),
    redis.hLen(S.players),
    redis.zRange(S.log, 0, 199, { reverse: true, by: 'rank' }),
    redis.zRange(S.matches, 0, 14, { reverse: true, by: 'rank' }),
    Promise.all(Array.from({ length: days }, (_, i) => dayStats(today - i))),
  ]);
  const recent: LogEntry[] = [];
  for (const r of logRaw) {
    try {
      const v: unknown = JSON.parse(r.member);
      if (isLog(v)) recent.push({ t: v.t, u: v.u, e: v.e, d: v.d, x: v.x });
    } catch {
      /* skip a broken line */
    }
  }
  return {
    type: 'stats',
    allTime: { cards: num(all.cards), opens: num(all.opens), openers, players, matches: num(all.ranked) + num(all.practice), wins: num(all.wins) },
    days: perDay,
    recent,
    top: topRaw.map((r) => ({ u: r.member, matches: r.score })),
  };
};
