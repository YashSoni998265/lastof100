import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import type {
  BootcampResponse,
  CommentRequest,
  CommentResponse,
  ErrorResponse,
  InitResponse,
  IslandResponse,
  LeaderboardResponse,
  PracticeRequest,
  PracticeResponse,
  StartRequest,
  StartResponse,
  StatsResponse,
  StyleRequest,
  StyleResponse,
  SubmitRequest,
  SubmitResponse,
  TrackRequest,
} from '../../shared/api';
import { DEFAULT_STYLE, missionStates, parseMissionSave, styleCode } from '../../shared/progress';
import {
  K,
  bootcampDone,
  commentResult,
  currentUsername,
  dayCounts,
  dayInfo,
  getChamp,
  getFlags,
  getStreak,
  getTraps,
  leaderboard,
  liveCounts,
  liveStreak,
  markLive,
  myLeaderRow,
  myState,
  postDayOf,
  practiceDone,
  setStyle,
  startDrop,
  submitDrop,
  today,
} from '../core/game';
import { getMissions, getProfile } from '../core/progress';
import { getStats, isModerator, track } from '../core/stats';

export const api = new Hono();

const fail = (message: string): ErrorResponse => ({ type: 'error', message });

api.get('/init', async (c) => {
  try {
    const d = await postDayOf(context.postId);
    const now = today();
    const u = await currentUsername();
    // The feed card and the game say where they were opened from, for the play log.
    const from = c.req.query('v');
    if (from === 'card') await track('card', u, d);
    else if (from === 'open') await track('open', u, d);
    const isMod = from === 'card' ? false : await isModerator(u);
    const [counts, todayPostId, top, champ, live] = await Promise.all([dayCounts(d), redis.get(K.post(now)), leaderboard(d, 10, 3), getChamp(now), liveCounts(now)]);
    let me: InitResponse['me'] = {
      best: null,
      drops: 0,
      streak: { cur: 0, best: 0, last: -999, freezes: 0, crowns: 0 },
      trapSeat: 0,
      trapCatches: 0,
      xp: 0,
      missions: missionStates(now, parseMissionSave(null)),
      style: styleCode(DEFAULT_STYLE),
      boot: false,
    };
    let avatar: string | null = null;
    if (u) {
      const [state, streak, prof, missions] = await Promise.all([myState(u, d), getStreak(u), getProfile(u), getMissions(now, u)]);
      const best = state.best ? { ...state.best, commented: state.commented, trapSeat: state.trapSeat, trapCatches: state.trapCatches } : null;
      me = { best, drops: state.drops, streak: liveStreak(streak, now), trapSeat: state.trapSeat, trapCatches: state.trapCatches, xp: prof.xp, missions, style: prof.style, boot: prof.boot };
      try {
        avatar = (await reddit.getSnoovatarUrl(u)) ?? null;
      } catch {
        avatar = null;
      }
    }
    return c.json<InitResponse>({
      type: 'init',
      username: u,
      avatar,
      day: dayInfo(d),
      today: now,
      todayPostId: todayPostId ?? null,
      runs: counts.runs,
      wins: counts.wins,
      trapSeats: counts.trapSeats,
      me,
      top,
      champion: champ,
      live: live.live,
      players: live.players,
      isMod,
    });
  } catch (err) {
    console.error('init failed', err);
    return c.json<ErrorResponse>(fail('Could not load the island. Please try again.'), 500);
  }
});

api.post('/start', async (c) => {
  try {
    const body = await c.req.json<StartRequest>();
    const u = await currentUsername();
    if (!u) return c.json<StartResponse>({ type: 'start', ok: false, reason: 'login' });
    if (body.day !== today()) return c.json<StartResponse>({ type: 'start', ok: false, reason: 'not-today' });
    const res = await startDrop(u, body.day);
    return c.json<StartResponse>(res.ok ? { type: 'start', ...res } : { type: 'start', ok: false, reason: res.reason });
  } catch (err) {
    console.error('start failed', err);
    return c.json<ErrorResponse>(fail('Could not start the drop.'), 500);
  }
});

/** What's on an island for practice drops: Founder traps, Redditors' flags and the champion's statue. */
api.get('/island', async (c) => {
  try {
    const d = parseInt(c.req.query('day') ?? '', 10);
    const now = today();
    if (!Number.isInteger(d) || d > now || d < now - 30) return c.json<ErrorResponse>(fail('Unknown island.'), 400);
    const u = await currentUsername();
    const [traps, flags, champ] = await Promise.all([getTraps(d), getFlags(d), getChamp(d)]);
    return c.json<IslandResponse>({ type: 'island', day: d, traps: traps.filter((t) => t.u !== u), flags, champ });
  } catch (err) {
    console.error('island failed', err);
    return c.json<ErrorResponse>(fail('Could not load the island.'), 500);
  }
});

/** A finished practice drop: logged, and counted towards today's missions. */
api.post('/practice', async (c) => {
  try {
    const body = await c.req.json<PracticeRequest>();
    return c.json<PracticeResponse>(await practiceDone(await currentUsername(), body));
  } catch (err) {
    console.error('practice failed', err);
    return c.json<PracticeResponse>({ type: 'practice', ok: false, gain: null, xp: 0, missions: [] });
  }
});

/** Boot camp finished. */
api.post('/bootcamp', async (c) => {
  try {
    const u = await currentUsername();
    if (!u) return c.json<BootcampResponse>({ type: 'bootcamp', ok: false, gain: null, xp: 0 });
    return c.json<BootcampResponse>(await bootcampDone(u));
  } catch (err) {
    console.error('bootcamp failed', err);
    return c.json<BootcampResponse>({ type: 'bootcamp', ok: false, gain: null, xp: 0 });
  }
});

/** Pick your outfit, helmet and parachute. */
api.post('/style', async (c) => {
  try {
    const body = await c.req.json<StyleRequest>();
    const u = await currentUsername();
    if (!u) return c.json<StyleResponse>({ type: 'style', ok: false, reason: 'login' });
    return c.json<StyleResponse>(await setStyle(u, body.style));
  } catch (err) {
    console.error('style failed', err);
    return c.json<StyleResponse>({ type: 'style', ok: false, reason: 'error' });
  }
});

/** The game reports practice drops here (ranked drops are logged by the server itself). */
api.post('/track', async (c) => {
  try {
    const body = await c.req.json<TrackRequest>();
    const now = today();
    if ((body.e !== 'practice_start' && body.e !== 'practice_end') || !Number.isInteger(body.day) || body.day > now || body.day < now - 60) return c.json({ ok: false }, 400);
    const detail = typeof body.detail === 'string' ? body.detail.slice(0, 120) : '';
    const u = await currentUsername();
    await track(body.e, u, body.day, detail);
    if (body.e === 'practice_start' && u) await markLive(u, now);
    return c.json({ ok: true });
  } catch (err) {
    console.error('track failed', err);
    return c.json({ ok: false }, 500);
  }
});

/** The play log, for moderators only. */
api.get('/stats', async (c) => {
  try {
    const u = await currentUsername();
    if (!(await isModerator(u))) return c.json<ErrorResponse>(fail('Only moderators can see the player log.'), 403);
    return c.json<StatsResponse>(await getStats(today()));
  } catch (err) {
    console.error('stats failed', err);
    return c.json<ErrorResponse>(fail('Could not load the player log.'), 500);
  }
});

api.post('/submit', async (c) => {
  try {
    const body = await c.req.json<SubmitRequest>();
    const u = await currentUsername();
    if (!u) return c.json<SubmitResponse>({ type: 'submit', ok: false, reason: 'login' });
    return c.json<SubmitResponse>(await submitDrop(u, body));
  } catch (err) {
    console.error('submit failed', err);
    return c.json<ErrorResponse>(fail('Could not save your result.'), 500);
  }
});

api.get('/leaderboard', async (c) => {
  try {
    const q = parseInt(c.req.query('day') ?? '', 10);
    const d = Number.isInteger(q) ? q : await postDayOf(context.postId);
    const u = await currentUsername();
    const [rows, me, counts] = await Promise.all([leaderboard(d, 50, 3), u ? myLeaderRow(d, u) : null, dayCounts(d)]);
    return c.json<LeaderboardResponse>({ type: 'leaderboard', day: d, rows, me, runs: counts.runs });
  } catch (err) {
    console.error('leaderboard failed', err);
    return c.json<ErrorResponse>(fail('Could not load the leaderboard.'), 500);
  }
});

api.post('/comment', async (c) => {
  try {
    const body = await c.req.json<CommentRequest>();
    const u = await currentUsername();
    if (!u) return c.json<CommentResponse>({ type: 'comment', ok: false, reason: 'login' });
    const res = await commentResult(u, body.day);
    return c.json<CommentResponse>({ type: 'comment', ...res });
  } catch (err) {
    console.error('comment failed', err);
    return c.json<CommentResponse>({ type: 'comment', ok: false, reason: 'error' });
  }
});
