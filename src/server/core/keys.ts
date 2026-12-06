// Redis keys. Everything lives in the subreddit's own Redis.

/** Seconds to keep per-day data. */
export const KEEP = 60 * 60 * 24 * 45;

/** Bump when the rules change, so results from older rules are never mixed in. */
const RULES = 'r3';

export const K = {
  post: (d: number) => `d:${d}:post`,
  postLock: (d: number) => `d:${d}:postlock`,
  sticky: (d: number) => `d:${d}:sticky`,
  /** The pinned "always today" post (it has no day of its own, so it always opens the current island). */
  hub: 'hub:post',
  hubLock: 'hub:lock',
  postDay: (postId: string) => `post:${postId}`,
  lb: (d: number) => `${RULES}:d:${d}:lb`,
  best: (d: number) => `${RULES}:d:${d}:best`,
  runs: (d: number) => `${RULES}:d:${d}:runs`,
  wins: (d: number) => `${RULES}:d:${d}:wins`,
  me: (d: number, u: string) => `${RULES}:d:${d}:u:${u}`,
  traps: (d: number) => `${RULES}:d:${d}:traps`,
  trapCount: (d: number) => `${RULES}:d:${d}:trapn`,
  trapSeat: (d: number) => `${RULES}:d:${d}:trapseat`,
  catches: (d: number) => `${RULES}:d:${d}:catches`,
  champ: (d: number) => `${RULES}:d:${d}:champ`,
  /** Where each Redditor fell on their best drop (a flag on the island). */
  falls: (d: number) => `${RULES}:d:${d}:falls`,
  /** Who started a drop today, scored by when (for "dropping now"). */
  live: (d: number) => `${RULES}:d:${d}:live`,
  /** Streak, crowns, XP, style and boot camp, per player. */
  user: (u: string) => `u:${u}`,
  /** Everyone's level and style in one place, for leaderboards and flags: u → "level|style". */
  cards: 'cards',
};

export const num = (v: string | null | undefined, dflt = 0): number => {
  if (v === undefined || v === null) return dflt;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : dflt;
};
