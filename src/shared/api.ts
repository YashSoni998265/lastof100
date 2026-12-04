// Request and response shapes shared by the game client and the server.
import type { Biome, Twist } from './day';
import type { Cause, FounderTrap } from './match';
import type { MatchStats, MissionState } from './progress';
import type { WeaponId } from './weapons';

/** Ranked drops each player gets per island; the best one counts. */
export const MAX_DROPS = 3;
/** The first this-many traps planted each day become Founder traps on everyone's island. */
export const TRAP_SEATS = 60;

export type DayInfo = { day: number; no: number; biome: Biome; twist: Twist; endsAt: number };

export type Streak = { cur: number; best: number; last: number; freezes: number; crowns: number };

/** One ranked result. */
export type MyRun = {
  place: number;
  kills: number;
  dmg: number;
  survivedMs: number;
  won: boolean;
  cause: Cause | null;
  killer: string | null;
  killerTier: number;
  weapon: WeaponId | null;
  /** Rank on the island's leaderboard (best runs only). */
  rank: number;
  /** Ranked runs played on this island by everyone. */
  runs: number;
  commented: boolean;
  /** Your Founder trap seat today (1–60), or 0. */
  trapSeat: number;
  /** Players your trap has caught today. */
  trapCatches: number;
  /** Whose trap caught you on this run. */
  caughtBy: string | null;
};

/** `lv` is the player's level and `st` their style code. */
export type LeaderRow = { rank: number; u: string; place: number; kills: number; survivedMs: number; won: boolean; avatar: string | null; lv: number; st: string };

/** Where a Redditor fell on today's island (their best drop), shown as a flag. */
export type Flag = { u: string; x: number; y: number; place: number; kills: number; won: boolean; by: string | null; bt: number; cause: Cause | null; st: string; lv: number };

/** Yesterday's champion: they get a statue on today's island. */
export type Champ = { u: string; kills: number; st: string; day: number };

/** What a drop (or boot camp) earned: XP from the drop, missions finished, and your XP before and after. */
export type XpGain = { before: number; after: number; drop: number; missions: { text: string; xp: number }[]; boot: number };

export type InitResponse = {
  type: 'init';
  username: string | null;
  avatar: string | null;
  /** The island this post is for. */
  day: DayInfo;
  /** The island playing right now. */
  today: number;
  todayPostId: string | null;
  runs: number;
  wins: number;
  trapSeats: number;
  me: {
    best: MyRun | null;
    drops: number;
    streak: Streak;
    trapSeat: number;
    trapCatches: number;
    xp: number;
    /** Today's missions. */
    missions: MissionState[];
    /** Style code, e.g. "neon.horns.galaxy". */
    style: string;
    /** Finished boot camp. */
    boot: boolean;
  };
  top: LeaderRow[];
  champion: Champ | null;
  /** Redditors who started a drop in the last 15 minutes. */
  live: number;
  /** Redditors who dropped today. */
  players: number;
  /** Moderators get the player log. */
  isMod: boolean;
};

export type StartRequest = { day: number };
export type StartResponse =
  | { type: 'start'; ok: true; token: string; seed: number; traps: FounderTrap[]; drop: number; flags: Flag[]; champ: Champ | null }
  | { type: 'start'; ok: false; reason: string };

/** What's on an island today: Founder traps, Redditors' flags and the champion's statue. */
export type IslandResponse = { type: 'island'; day: number; traps: FounderTrap[]; flags: Flag[]; champ: Champ | null };

export type SubmitRequest = {
  day: number;
  token: string;
  place: number;
  kills: number;
  dmg: number;
  survivedMs: number;
  won: boolean;
  cause: Cause | null;
  killer: string | null;
  killerTier: number;
  weapon: WeaponId | null;
  land: [number, number] | null;
  trap: [number, number] | null;
  caughtBy: string | null;
  path: number[];
  /** What you did, for missions. */
  stats: MatchStats;
};
export type SubmitResponse =
  | { type: 'submit'; ok: true; run: MyRun; best: MyRun; improved: boolean; streak: Streak; dropsLeft: number; gain: XpGain; xp: number; missions: MissionState[] }
  | { type: 'submit'; ok: false; reason: string };

export type LeaderboardResponse = { type: 'leaderboard'; day: number; rows: LeaderRow[]; me: LeaderRow | null; runs: number };

/** A finished practice drop: logged, and counted towards today's missions. */
export type PracticeRequest = { day: number; stats: MatchStats; detail: string };
export type PracticeResponse = { type: 'practice'; ok: boolean; gain: XpGain | null; xp: number; missions: MissionState[] };

export type StyleRequest = { style: string };
export type StyleResponse = { type: 'style'; ok: boolean; reason?: string };

export type BootcampResponse = { type: 'bootcamp'; ok: boolean; gain: XpGain | null; xp: number };

export type CommentRequest = { day: number };
export type CommentResponse = { type: 'comment'; ok: boolean; reason?: string };

export type ErrorResponse = { type: 'error'; message: string };

/** Leaderboard score: placement first, then kills, then time survived. */
export const scoreOf = (r: { place: number; kills: number; survivedMs: number }): number =>
  (101 - r.place) * 1_000_000 + Math.min(99, r.kills) * 10_000 + Math.min(9_999, Math.floor(r.survivedMs / 100));

export const fromScore = (score: number): { place: number; kills: number; survivedMs: number } => ({
  place: 101 - Math.floor(score / 1_000_000),
  kills: Math.floor((score % 1_000_000) / 10_000),
  survivedMs: (score % 10_000) * 100,
});

/** Is run a better than run b? */
export const better = (a: MyRun, b: MyRun | null): boolean => !b || scoreOf(a) > scoreOf(b);

// ---------- play log (for moderators) ----------

/** Things the game reports so moderators can see who actually plays. */
export type TrackEvent = 'card' | 'open' | 'practice_start' | 'practice_end';
export type TrackRequest = { e: TrackEvent; day: number; detail?: string };

/** One line of the activity log. `u` is null for logged-out visitors. */
export type LogEntry = { t: number; u: string | null; e: string; d: number; x: string };

export type DayStats = {
  day: number;
  /** Times the post's card was shown in a feed. */
  cards: number;
  /** Logged-in people who saw the card. */
  viewers: number;
  /** Times the game was opened. */
  opens: number;
  /** Logged-in people who opened the game. */
  openers: number;
  /** People who played at least one match. */
  players: number;
  ranked: number;
  rankedDone: number;
  practice: number;
  practiceDone: number;
  wins: number;
  comments: number;
};

export type StatsResponse = {
  type: 'stats';
  allTime: { cards: number; opens: number; openers: number; players: number; matches: number; wins: number };
  days: DayStats[];
  recent: LogEntry[];
  top: { u: string; matches: number }[];
};
