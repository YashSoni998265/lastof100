// Talks to the game server. With ?mock in the URL it runs fully offline for local testing.
import type {
  BootcampResponse,
  CommentResponse,
  InitResponse,
  IslandResponse,
  LeaderboardResponse,
  PracticeRequest,
  PracticeResponse,
  StartResponse,
  StatsResponse,
  StyleResponse,
  SubmitRequest,
  SubmitResponse,
  TrackRequest,
} from '../shared/api';

export type Api = {
  /** `from` tells the play log whether this is the feed card or the game opening. */
  init(from?: 'card' | 'open'): Promise<InitResponse>;
  /** Reports a practice drop to the play log (best effort). */
  track(req: TrackRequest): Promise<void>;
  stats(): Promise<StatsResponse>;
  start(day: number): Promise<StartResponse>;
  /** Founder traps, Redditors' flags and the champion's statue, for practice drops. */
  island(day: number): Promise<IslandResponse>;
  submit(req: SubmitRequest): Promise<SubmitResponse>;
  /** A finished practice drop (logged, and counted towards missions). */
  practice(req: PracticeRequest): Promise<PracticeResponse>;
  bootcamp(): Promise<BootcampResponse>;
  style(code: string): Promise<StyleResponse>;
  leaderboard(day: number): Promise<LeaderboardResponse>;
  comment(day: number): Promise<CommentResponse>;
};

export const isMock = (): boolean => {
  try {
    return new URLSearchParams(window.location.search).has('mock');
  } catch {
    return false;
  }
};

const call = async <T,>(url: string, body?: unknown): Promise<T> => {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data: unknown = await res.json();
      if (!res.ok) {
        const msg = data && typeof data === 'object' && 'message' in data ? String(data.message) : `HTTP ${res.status}`;
        throw new Error(msg);
      }
      return data as T;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Network error');
};

const real: Api = {
  init: (from) => call<InitResponse>(from ? `/api/init?v=${from}` : '/api/init'),
  track: async (req) => {
    try {
      await fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req), keepalive: true });
    } catch {
      /* the log must never get in the way */
    }
  },
  stats: () => call<StatsResponse>('/api/stats'),
  start: (day) => call<StartResponse>('/api/start', { day }),
  island: (day) => call<IslandResponse>(`/api/island?day=${day}`),
  submit: (req) => call<SubmitResponse>('/api/submit', req),
  practice: (req) => call<PracticeResponse>('/api/practice', req),
  bootcamp: () => call<BootcampResponse>('/api/bootcamp', {}),
  style: (code) => call<StyleResponse>('/api/style', { style: code }),
  leaderboard: (day) => call<LeaderboardResponse>(`/api/leaderboard?day=${day}`),
  comment: (day) => call<CommentResponse>('/api/comment', { day }),
};

let mockApi: Api | null = null;
export const getApi = async (): Promise<Api> => {
  if (!isMock()) return real;
  if (!mockApi) mockApi = (await import('./mock')).makeMockApi();
  return mockApi;
};
