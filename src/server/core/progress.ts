// XP, levels, daily missions and styles on the server.
import { redis } from '@devvit/web/server';
import type { XpGain } from '../../shared/api';
import { type MatchStats, type MissionState, MISSION_XP, addStats, levelOf, missionStates, missionsFor, parseMissionSave, parseStyle, styleCode } from '../../shared/progress';
import { K, KEEP, num } from './keys';

export type Profile = { xp: number; level: number; boot: boolean; style: string; crowns: number };

export const getProfile = async (u: string): Promise<Profile> => {
  const h = await redis.hGetAll(K.user(u));
  const xp = num(h.xp);
  return { xp, level: levelOf(xp), boot: h.boot === '1', style: styleCode(parseStyle(h.style)), crowns: num(h.crowns) };
};

/** Today's three missions, with this player's progress. */
export const getMissions = async (d: number, u: string): Promise<MissionState[]> => missionStates(d, parseMissionSave(await redis.hGet(K.me(d, u), 'ms')));

/** Keeps the public card (level and style) that leaderboards and flags show. */
export const saveCard = async (u: string, level: number, style: string): Promise<void> => {
  await redis.hSet(K.cards, { [u]: `${level}|${style}` });
};

/** Levels and styles for these players. Never throws: missing cards just show the defaults. */
export const readCards = async (users: string[]): Promise<Map<string, { lv: number; st: string }>> => {
  const out = new Map<string, { lv: number; st: string }>();
  if (users.length === 0) return out;
  try {
    const vals = await redis.hMGet(K.cards, users);
    users.forEach((u, i) => {
      const v = vals[i];
      if (!v) return;
      const [lv, st] = v.split('|');
      out.set(u, { lv: num(lv, 1), st: styleCode(parseStyle(st)) });
    });
  } catch (err) {
    console.error('cards failed', err);
  }
  return out;
};

/**
 * Adds a drop to today's missions and gives its XP: `drop` for the drop itself (ranked only), plus any
 * missions it finished. Pass null stats to give flat XP (boot camp).
 */
export const award = async (u: string, d: number, stats: MatchStats | null, drop: number, boot = 0): Promise<{ gain: XpGain; xp: number; missions: MissionState[] }> => {
  const meKey = K.me(d, u);
  let save = parseMissionSave(await redis.hGet(meKey, 'ms'));
  const done: { text: string; xp: number }[] = [];
  if (stats) {
    const r = addStats(d, save, stats);
    save = r.save;
    const defs = missionsFor(d);
    for (const i of r.finished) done.push({ text: defs[i].text, xp: MISSION_XP[defs[i].tier] });
    await redis.hSet(meKey, { ms: JSON.stringify(save) });
    await redis.expire(meKey, KEEP);
  }
  const add = drop + boot + done.reduce((a, m) => a + m.xp, 0);
  const xp = add > 0 ? await redis.hIncrBy(K.user(u), 'xp', add) : num(await redis.hGet(K.user(u), 'xp'));
  return { gain: { before: xp - add, after: xp, drop, missions: done, boot }, xp, missions: missionStates(d, save) };
};
