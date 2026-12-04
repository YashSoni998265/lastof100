import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Champ, type Flag, type InitResponse, MAX_DROPS, type MyRun, type PracticeResponse, type Streak, type SubmitRequest, type SubmitResponse, type XpGain } from '../../shared/api';
import { makeDay } from '../../shared/day';
import type { FounderTrap, MatchResult } from '../../shared/match';
import { type MatchStats, type MissionState, emptyStats, levelOf, parseStyle, styleName } from '../../shared/progress';
import { audio } from '../game/audio';
import { type Api, getApi } from '../net';
import { BootDone } from './BootDone';
import { Home } from './Home';
import { Locker } from './Locker';
import { HowTo } from './HowTo';
import { Islands } from './Islands';
import { Leaderboard } from './Leaderboard';
import { Play } from './Play';
import { Results } from './Results';
import { SettingsPanel } from './SettingsPanel';
import { Stats } from './Stats';
import { settings } from '../settings';
import { login, myAvatarUrl, toast } from './devvit';

type Mode = 'ranked' | 'practice' | 'bootcamp';
type PlayState = { mode: Mode; day: number; seed: number; traps: FounderTrap[]; flags: Flag[]; champ: Champ | null; token: string | null; key: number };
export type ResultState = {
  mode: Mode;
  day: number;
  token: string | null;
  result: MatchResult | null;
  run: MyRun | null;
  best: MyRun | null;
  improved: boolean;
  streak: Streak | null;
  dropsLeft: number;
  saving: boolean;
  error: string | null;
  commenting: boolean;
  /** What the drop earned, and today's missions after it. */
  gain: XpGain | null;
  missions: MissionState[] | null;
  /** What you did in the drop (kept so a failed save can be retried). */
  stats: MatchStats | null;
};
type Screen =
  | { s: 'loading' }
  | { s: 'error'; msg: string }
  | { s: 'home' }
  | { s: 'howto'; next: Mode | null }
  | { s: 'play'; play: PlayState }
  | { s: 'results'; res: ResultState }
  | { s: 'leaderboard'; day: number; back: Screen }
  | { s: 'islands'; back: Screen }
  | { s: 'stats' }
  | { s: 'settings' }
  | { s: 'locker'; back: Screen }
  | { s: 'bootdone'; gain: XpGain | null; saved: boolean };

const params = new URLSearchParams(window.location.search);
const TEST = {
  autopilot: params.has('auto'),
  speed: parseFloat(params.get('speed') ?? '1') || 1,
  seek: parseFloat(params.get('seek') ?? '0') || 0,
  pause: params.has('pause'),
};
// Test hook: ?simple turns on simple mode.
if (params.has('simple')) settings.set({ simple: true });
const runBody = (day: number, token: string, r: MatchResult, stats: MatchStats): SubmitRequest => ({
  day,
  token,
  place: r.place,
  kills: r.kills,
  dmg: r.dmg,
  survivedMs: r.survivedMs,
  won: r.won,
  cause: r.cause,
  killer: r.killer,
  killerTier: r.killerTier,
  weapon: r.weapon,
  land: r.land,
  trap: r.trap,
  caughtBy: r.caughtBy,
  path: r.path,
  stats,
});
const practiceLine = (r: MatchResult): string => {
  const k = `${r.kills} kill${r.kills === 1 ? '' : 's'}`;
  const s = Math.floor(r.survivedMs / 1000);
  const time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return r.won ? `WON · ${k} · ${time}` : `#${r.place} · ${k} · ${time}`;
};
const HOWTO_KEY = 'lastof100-howto-v2';
const seenHowTo = (): boolean => {
  try {
    return localStorage.getItem(HOWTO_KEY) === '1';
  } catch {
    return true;
  }
};
const markHowTo = () => {
  try {
    localStorage.setItem(HOWTO_KEY, '1');
  } catch {
    /* storage unavailable */
  }
};

export const App = () => {
  const [api, setApi] = useState<Api | null>(null);
  const [init, setInit] = useState<InitResponse | null>(null);
  const [screen, setScreen] = useState<Screen>({ s: 'loading' });
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(0);
  const autoStarted = useRef(false);
  /** A run is sent the moment it's final, while the kill cam or the celebration plays. */
  const early = useRef<{ key: number; ranked?: Promise<SubmitResponse>; practice?: Promise<PracticeResponse> } | null>(null);

  const load = useCallback(async (a: Api, from?: 'open') => {
    const data = await a.init(from);
    setInit(data);
    return data;
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const a = await getApi();
        if (!live) return;
        setApi(a);
        await load(a, 'open');
        if (live) setScreen({ s: 'home' });
      } catch (err) {
        console.error(err);
        if (live) setScreen({ s: 'error', msg: 'Could not load the island. Check your connection and try again.' });
      }
    })();
    return () => {
      live = false;
    };
  }, [load]);

  const avatar = init?.avatar ?? myAvatarUrl();

  // Gentle music on the menus; the match runs its own sound.
  useEffect(() => {
    if (screen.s !== 'play' && screen.s !== 'loading') audio.music('menu');
  }, [screen.s]);

  const startPractice = useCallback(async () => {
    if (!api || !init) return;
    audio.unlock();
    setBusy(true);
    const day = init.day.day;
    let traps: FounderTrap[] = [];
    let flags: Flag[] = [];
    let champ: Champ | null = null;
    try {
      const isl = await api.island(day);
      traps = isl.traps;
      flags = isl.flags;
      champ = isl.champ;
    } catch (err) {
      console.error(err);
    }
    setBusy(false);
    void api.track({ e: 'practice_start', day, detail: 'practice' });
    // Test hook: ?seed=N plays the same practice drop every time.
    const seed = params.has('seed') ? parseInt(params.get('seed') ?? '1', 10) : Math.floor(Math.random() * 2 ** 31);
    setScreen({ s: 'play', play: { mode: 'practice', day, seed, traps, flags, champ, token: null, key: ++keyRef.current } });
  }, [api, init]);

  const startBootcamp = useCallback(() => {
    if (!api || !init) return;
    audio.unlock();
    void api.track({ e: 'practice_start', day: init.today, detail: 'boot camp' });
    setScreen({ s: 'play', play: { mode: 'bootcamp', day: init.today, seed: Math.floor(Math.random() * 2 ** 31), traps: [], flags: [], champ: null, token: null, key: ++keyRef.current } });
  }, [api, init]);

  const finishBootcamp = useCallback(async () => {
    if (!api) return;
    setScreen({ s: 'bootdone', gain: null, saved: false });
    try {
      const out = await api.bootcamp();
      setScreen({ s: 'bootdone', gain: out.gain, saved: out.ok });
      void load(api).catch(() => undefined);
    } catch (err) {
      console.error(err);
    }
  }, [api, load]);

  const startRanked = useCallback(async () => {
    if (!api || !init) return;
    audio.unlock();
    if (!init.username) {
      login();
      return;
    }
    setBusy(true);
    try {
      const res = await api.start(init.day.day);
      if (res.ok) {
        setScreen({ s: 'play', play: { mode: 'ranked', day: init.day.day, seed: res.seed, traps: res.traps, flags: res.flags, champ: res.champ, token: res.token, key: ++keyRef.current } });
      } else {
        if (res.reason === 'login') login();
        else if (res.reason === 'drops') toast(`You've used all ${MAX_DROPS} ranked drops today. Practice is unlimited!`);
        else if (res.reason === 'not-today' || res.reason === 'expired') toast("This island has ended. Open today's post to play ranked.");
        await load(api);
        setScreen({ s: 'home' });
      }
    } catch (err) {
      console.error(err);
      toast('Could not start the drop. Try again.');
    } finally {
      setBusy(false);
    }
  }, [api, init, load]);

  const onRankedClick = useCallback(() => {
    if (!seenHowTo()) setScreen({ s: 'howto', next: 'ranked' });
    else void startRanked();
  }, [startRanked]);

  const submit = useCallback(
    async (res: ResultState, stats: MatchStats, sent?: Promise<SubmitResponse>) => {
      if (!api || res.mode !== 'ranked' || !res.token || !res.result) return;
      setScreen({ s: 'results', res: { ...res, saving: true, error: null } });
      try {
        const out = await (sent ?? api.submit(runBody(res.day, res.token, res.result, stats)));
        if (out.ok) {
          setScreen({ s: 'results', res: { ...res, saving: false, error: null, run: out.run, best: out.best, improved: out.improved, streak: out.streak, dropsLeft: out.dropsLeft, gain: out.gain, missions: out.missions } });
          void load(api).catch(() => undefined);
        } else setScreen({ s: 'results', res: { ...res, saving: false, error: out.reason } });
      } catch (err) {
        console.error(err);
        setScreen({ s: 'results', res: { ...res, saving: false, error: 'network' } });
      }
    },
    [api, load]
  );

  /** The run is final (you fell or won): save it now, even if they close the game during the kill cam. */
  const onResult = useCallback(
    (play: PlayState, result: MatchResult, stats: MatchStats) => {
      if (!api || early.current?.key === play.key) return;
      if (play.mode === 'ranked' && play.token) {
        const out = api.submit(runBody(play.day, play.token, result, stats));
        // Any failure shows up on the results screen, which waits for this.
        void out.catch(() => undefined);
        early.current = { key: play.key, ranked: out };
      } else if (play.mode === 'practice') {
        const out = api.practice({ day: play.day, stats, detail: practiceLine(result) });
        void out.catch(() => undefined);
        early.current = { key: play.key, practice: out };
      }
    },
    [api]
  );

  const onFinish = useCallback(
    (play: PlayState, result: MatchResult, stats: MatchStats) => {
      if (play.mode === 'bootcamp') {
        // Winning the boot camp lobby counts as finishing it; leaving it goes home.
        if (result.cause === 'quit') setScreen({ s: 'home' });
        else void finishBootcamp();
        return;
      }
      if (early.current?.key !== play.key) onResult(play, result, stats);
      const mine = early.current?.key === play.key ? early.current : null;
      early.current = null;
      const left = init ? Math.max(0, MAX_DROPS - init.me.drops - (play.mode === 'ranked' ? 1 : 0)) : 0;
      const res: ResultState = { mode: play.mode, day: play.day, token: play.token, result, run: null, best: init?.me.best ?? null, improved: false, streak: null, dropsLeft: left, saving: true, error: null, commenting: false, gain: null, missions: null, stats };
      if (play.mode === 'ranked') {
        void submit(res, stats, mine?.ranked);
        return;
      }
      setScreen({ s: 'results', res });
      void (async () => {
        try {
          const out = await (mine?.practice ?? api?.practice({ day: play.day, stats, detail: practiceLine(result) }));
          setScreen({ s: 'results', res: { ...res, saving: false, gain: out?.ok ? out.gain : null, missions: out?.ok ? out.missions : null } });
          if (out?.ok && api) void load(api).catch(() => undefined);
        } catch {
          setScreen({ s: 'results', res: { ...res, saving: false } });
        }
      })();
    },
    [submit, init, onResult, finishBootcamp, api, load]
  );

  const saveStyle = useCallback(
    async (code: string): Promise<boolean> => {
      if (!api || !init) return false;
      if (!init.username) {
        login();
        return false;
      }
      const out = await api.style(code);
      if (out.ok) setInit((cur) => (cur ? { ...cur, me: { ...cur.me, style: code } } : cur));
      return out.ok;
    },
    [api, init]
  );

  const comment = useCallback(
    async (res: ResultState) => {
      if (!api || !res.best) return;
      setScreen({ s: 'results', res: { ...res, commenting: true } });
      try {
        const out = await api.comment(res.day);
        if (out.ok || out.reason === 'already') {
          toast('Posted to the results thread!');
          setScreen({ s: 'results', res: { ...res, commenting: false, best: { ...res.best, commented: true } } });
        } else {
          toast(out.reason === 'login' ? 'Log in to comment.' : 'Could not post the comment. Try again.');
          setScreen({ s: 'results', res: { ...res, commenting: false } });
        }
      } catch {
        toast('Could not post the comment. Try again.');
        setScreen({ s: 'results', res: { ...res, commenting: false } });
      }
    },
    [api]
  );

  const showMyResult = useCallback(() => {
    if (!init?.me.best) return;
    setScreen({
      s: 'results',
      res: { mode: 'ranked', day: init.day.day, token: null, result: null, run: init.me.best, best: init.me.best, improved: false, streak: init.me.streak, dropsLeft: Math.max(0, MAX_DROPS - init.me.drops), saving: false, error: null, commenting: false, gain: null, missions: null, stats: null },
    });
  }, [init]);

  // Test hooks: ?go=practice|ranked starts a drop straight away; ?screen=… opens a screen.
  useEffect(() => {
    if (!init || autoStarted.current || screen.s !== 'home') return;
    const go = params.get('go');
    const sc = params.get('screen');
    if (!go && !sc) return;
    const id = window.setTimeout(() => {
      autoStarted.current = true;
      if (go === 'practice') void startPractice();
      else if (go === 'ranked') void startRanked();
      else if (go === 'bootcamp') startBootcamp();
      else if (sc === 'locker') setScreen({ s: 'locker', back: { s: 'home' } });
      else if (sc === 'bootdone') void finishBootcamp();
      else if (sc === 'howto') setScreen({ s: 'howto', next: null });
      else if (sc === 'leaderboard') setScreen({ s: 'leaderboard', day: init.day.day, back: { s: 'home' } });
      else if (sc === 'islands') setScreen({ s: 'islands', back: { s: 'home' } });
      else if (sc === 'results') showMyResult();
      else if (sc === 'stats') setScreen({ s: 'stats' });
      else if (sc === 'settings') setScreen({ s: 'settings' });
    }, 0);
    return () => window.clearTimeout(id);
  }, [init, screen.s, startPractice, startRanked, startBootcamp, finishBootcamp, showMyResult]);

  const cfg = useMemo(() => (screen.s === 'play' ? makeDay(screen.play.day) : null), [screen]);

  if (screen.s === 'loading' || !init || !api) {
    if (screen.s === 'error')
      return (
        <div className="screen">
          <div className="page" style={{ alignItems: 'center', textAlign: 'center', marginTop: '30vh' }}>
            <div style={{ fontWeight: 700 }}>{screen.msg}</div>
            <button className="btn primary" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        </div>
      );
    return (
      <div className="screen" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="spin" />
      </div>
    );
  }

  switch (screen.s) {
    case 'home':
      return (
        <Home
          init={init}
          avatar={avatar}
          busy={busy}
          onRanked={onRankedClick}
          onPractice={() => void startPractice()}
          onResults={showMyResult}
          onHowTo={() => setScreen({ s: 'howto', next: null })}
          onLeaderboard={() => setScreen({ s: 'leaderboard', day: init.day.day, back: { s: 'home' } })}
          onIslands={() => setScreen({ s: 'islands', back: { s: 'home' } })}
          onStats={() => setScreen({ s: 'stats' })}
          onSettings={() => setScreen({ s: 'settings' })}
          onBootcamp={startBootcamp}
          onLocker={() => setScreen({ s: 'locker', back: { s: 'home' } })}
        />
      );
    case 'howto':
      return (
        <HowTo
          cta={screen.next === 'ranked' ? "LET'S DROP" : 'GOT IT'}
          onBootcamp={
            screen.next === 'ranked' && !init.me.boot
              ? () => {
                  markHowTo();
                  startBootcamp();
                }
              : undefined
          }
          onDone={() => {
            markHowTo();
            if (screen.next === 'ranked') void startRanked();
            else if (screen.next === 'practice') void startPractice();
            else setScreen({ s: 'home' });
          }}
        />
      );
    case 'play': {
      const play = screen.play;
      return cfg ? (
        <Play
          key={play.key}
          cfg={cfg}
          username={init.username ?? 'you'}
          practice={play.mode !== 'ranked'}
          seed={play.seed}
          founderTraps={play.traps}
          flags={play.flags}
          champ={play.champ}
          style={init.me.style}
          missions={play.mode === 'bootcamp' ? null : { day: init.today, list: init.me.missions }}
          bootcamp={play.mode === 'bootcamp'}
          onBootcamp={() => void finishBootcamp()}
          onBootcampSkip={() => setScreen({ s: 'home' })}
          onFinish={(r, st) => onFinish(play, r, st)}
          onResult={(r, st) => onResult(play, r, st)}
          test={TEST}
        />
      ) : null;
    }
    case 'results': {
      const res = screen.res;
      return (
        <Results
          res={res}
          username={init.username ?? 'you'}
          avatar={avatar}
          isToday={init.day.day === init.today}
          onRetry={() => void submit(res, res.stats ?? emptyStats())}
          onComment={() => void comment(res)}
          onLeaderboard={() => setScreen({ s: 'leaderboard', day: res.day, back: screen })}
          onDropAgain={() => void startRanked()}
          onPractice={() => void startPractice()}
          onHome={() => setScreen({ s: 'home' })}
          onLocker={() => setScreen({ s: 'locker', back: screen })}
          me={init.username ? { level: levelOf(init.me.xp), style: styleName(parseStyle(init.me.style)) } : null}
        />
      );
    }
    case 'locker':
      return (
        <Locker
          code={init.me.style}
          xp={init.me.xp}
          owner={{ level: levelOf(init.me.xp), boot: init.me.boot, crowns: init.me.streak.crowns }}
          onSave={saveStyle}
          onBack={() => setScreen(screen.back)}
        />
      );
    case 'bootdone':
      return (
        <BootDone
          gain={screen.gain}
          saved={screen.saved}
          loggedIn={!!init.username}
          xp={init.me.xp}
          style={init.me.style}
          isToday={init.day.day === init.today}
          onRanked={() => void startRanked()}
          onPractice={() => void startPractice()}
          onLocker={() => setScreen({ s: 'locker', back: { s: 'home' } })}
          onHome={() => setScreen({ s: 'home' })}
        />
      );
    case 'leaderboard':
      return <Leaderboard api={api} day={screen.day} me={init.username} onBack={() => setScreen(screen.back)} />;
    case 'islands':
      return <Islands today={init.today} onBack={() => setScreen(screen.back)} />;
    case 'stats':
      return <Stats api={api} today={init.today} onBack={() => setScreen({ s: 'home' })} />;
    case 'settings':
      return (
        <div className="screen">
          <div className="page">
            <SettingsPanel onDone={() => setScreen({ s: 'home' })} />
          </div>
        </div>
      );
    default:
      return null;
  }
};
