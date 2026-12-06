import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { Champ, Flag } from '../../shared/api';
import type { DayConfig } from '../../shared/day';
import type { FounderTrap, MatchResult } from '../../shared/match';
import type { MatchStats, MissionState } from '../../shared/progress';
import { ITEM_NAMES, type NadeKind, WEAPONS } from '../../shared/weapons';
import { type EngineOpts, type FeedItem, Engine, type Hud, type KillCam, type Toast } from '../game/engine';
import { audio } from '../game/audio';
import { settings, supports3D, useSettings } from '../settings';
import { Icon, mmss } from './common';
import { SettingsPanel } from './SettingsPanel';

type Props = {
  cfg: DayConfig;
  username: string;
  practice: boolean;
  seed: number;
  founderTraps: FounderTrap[];
  onFinish: (r: MatchResult, s: MatchStats) => void;
  /** The run is final (you fell or won), before the kill cam or celebration. */
  onResult?: (r: MatchResult, s: MatchStats) => void;
  style: string;
  flags: Flag[];
  champ: Champ | null;
  missions: { day: number; list: MissionState[] } | null;
  /** Boot camp: the guided first drop. */
  bootcamp?: boolean;
  onBootcamp?: () => void;
  onBootcampSkip?: () => void;
  test?: { autopilot: boolean; speed: number; seek: number; pause: boolean };
};

const TIER = ['', '', '', '★ '];
const TIER_NAME = ['Rookie', 'Regular', 'Veteran', 'Elite'];
const tierColor = (t: number) => (t === -1 ? '#ffb020' : t === 3 ? '#ff8a8a' : '#e8ecff');
const isTouch = () => typeof window !== 'undefined' && 'ontouchstart' in window;

/** The small buttons sit on two arcs around FIRE: [angle in degrees, distance from FIRE's centre in px]. */
const ARC = { reload: [180, 76], crouch: [225, 76], heal: [270, 76], frag: [200, 128], smoke: [236, 128], trap: [270, 128] } as const;
const arc = (k: keyof typeof ARC, left: boolean): CSSProperties => {
  const [deg, r] = ARC[k];
  const a = (deg * Math.PI) / 180;
  return { transform: `translate(${(Math.cos(a) * r * (left ? -1 : 1)).toFixed(1)}px, ${(Math.sin(a) * r).toFixed(1)}px)` };
};

/** The card after you fall: who got you, how, and what next. */
const KillCard = ({ k, winner, onWatch, onResults }: { k: KillCam; winner: Hud['winner']; onWatch: (ev: ReactPointerEvent) => void; onResults: (ev: ReactPointerEvent) => void }) => {
  const how =
    k.cause === 'storm'
      ? 'The storm got you'
      : k.cause === 'lightning'
        ? 'Lightning got you'
        : k.cause === 'trap'
          ? k.trap
            ? `Caught in u/${k.trap}'s trap`
            : 'A bear trap got you'
          : k.cause === 'blast'
            ? 'Your own grenade got you'
            : 'You fell';
  const weapon = k.cause === 'blast' ? 'a frag grenade' : !k.weapon || k.weapon === 'fists' ? 'their fists' : `a ${WEAPONS[k.weapon].name}`;
  return (
    <div className="killcam" onPointerDown={(ev) => ev.stopPropagation()}>
      <div className="kc-head">
        <span className="chip red display" style={{ letterSpacing: 1 }}>
          ELIMINATED
        </span>
        <span className="display kc-place">
          #{k.place}
          <small> of 100</small>
        </span>
      </div>
      {k.killer ? (
        <>
          <div className="kc-who">
            <span className="kc-tier" style={{ color: tierColor(k.tier) }}>
              {TIER_NAME[k.tier] ?? 'Bot'}
            </span>
            <b style={{ color: tierColor(k.tier) }}>
              {TIER[Math.max(0, k.tier)]}
              {k.killer}
            </b>{' '}
            got you
          </div>
          <div className="kc-detail">
            With {weapon} from {k.dist} m.{' '}
            {k.hp === 0 ? <b className="close">You took them down with you.</b> : k.hp <= 30 ? <b className="close">So close: they had {k.hp} HP left!</b> : <>They had {k.hp} HP left.</>}
          </div>
        </>
      ) : (
        <div className="kc-who">{how}</div>
      )}
      <div className="kc-stats">
        {k.kills} kill{k.kills === 1 ? '' : 's'} · survived {mmss(k.survived)}
      </div>
      {winner && <div className="kc-winner">🏆 {winner.name ? `${TIER[Math.max(0, winner.tier)]}${winner.name} won the island` : 'Nobody made it to the end'}</div>}
      <div className="row gap8 kc-btns">
        {!winner && (
          <button className="btn" onPointerDown={onWatch}>
            <Icon name="eye" size={18} color="#fff" /> Watch the rest
          </button>
        )}
        <button className="btn primary" onPointerDown={onResults}>
          See results →
        </button>
      </div>
    </div>
  );
};

export const Play = ({ cfg, username, practice, seed, founderTraps, onFinish, onResult, style, flags, champ, missions, bootcamp = false, onBootcamp, onBootcampSkip, test }: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const bigRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const finishRef = useRef(onFinish);
  const resultRef = useRef(onResult);
  const bootRef = useRef(onBootcamp);
  useEffect(() => {
    finishRef.current = onFinish;
    resultRef.current = onResult;
    bootRef.current = onBootcamp;
  }, [onFinish, onResult, onBootcamp]);
  // What the engine starts with (read once when the drop starts).
  const startRef = useRef({ style, flags, champ, missions });
  const [hud, setHud] = useState<Hud | null>(null);
  const [feed, setFeed] = useState<(FeedItem & { at: number })[]>([]);
  const [toasts, setToasts] = useState<(Toast & { at: number })[]>([]);
  const [muted, setMuted] = useState(audio.isMuted());
  const [bigMap, setBigMap] = useState(false);
  const [menu, setMenu] = useState<'none' | 'pause' | 'settings' | 'leave'>(() => {
    // Test hook: ?ui=pause or ?ui=settings opens the menu.
    const ui = new URLSearchParams(window.location.search).get('ui');
    return ui === 'pause' || ui === 'settings' ? ui : 'none';
  });
  const [touch] = useState(isTouch);
  const prefs = useSettings();
  // The 3D view, if it's chosen in settings and this device can draw it (decided once per drop).
  const [use3d, setUse3d] = useState(() => {
    const q = new URLSearchParams(window.location.search).get('view');
    return (q ? q === 'tpp' : settings.get().view === 'tpp') && supports3D();
  });
  const [loading3d, setLoading3d] = useState(use3d);
  const overRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    let eng: Engine | null = null;
    let mini = 0;
    const unmute = audio.onMute((m) => setMuted(m));
    const start = (makeView?: EngineOpts['makeView']) => {
      const e = new Engine({
        canvas,
        cfg,
        name: username,
        seed,
        practice,
        founderTraps,
        onHud: (h) => setHud(h),
        onFeed: (f) => setFeed((prev) => [...prev.slice(-3), { ...f, at: Date.now() }]),
        onToast: (t) => setToasts((prev) => [...prev.filter((x) => x.text !== t.text).slice(-2), { ...t, at: Date.now() }]),
        onFinish: (r, st) => finishRef.current(r, st),
        onResult: (r, st) => resultRef.current?.(r, st),
        onBootcamp: () => bootRef.current?.(),
        style: startRef.current.style,
        flags: startRef.current.flags,
        champ: startRef.current.champ,
        missions: startRef.current.missions,
        bootcamp,
        makeView,
        autopilot: test?.autopilot ?? false,
        timeScale: test?.speed ?? 1,
      });
      eng = e;
      engineRef.current = e;
      e.start();
      if (test && test.seek > 0) {
        e.fastForward(test.seek);
        if (test.pause) e.setPaused(true);
      }
      // Test hooks: ?ui=watch watches after you fall, ?ui=victory skips to winning, ?ui=nade aims a grenade.
      const hook = new URLSearchParams(window.location.search).get('ui');
      if (hook === 'watch') e.watch();
      if (hook === 'victory') e.debugVictory();
      if (hook === 'nade') e.debugNade();
      if (hook === 'hide') e.debugHide();
      if (hook === 'results') e.debugAutoResults = true;
      if (hook === 'statue' || hook === 'flags') e.debugVisit(hook);
      if (hook === 'frag' || hook === 'smoke') e.debugThrow(hook);
      mini = window.setInterval(() => {
        if (miniRef.current) e.drawMap(miniRef.current, false);
        if (bigRef.current) e.drawMap(bigRef.current, true);
      }, 150);
    };
    if (use3d) {
      // Load the 3D view only when it's used, so the top-down game stays light.
      import('../game/three/view3d')
        .then((mod) => {
          if (!alive) return;
          const over = overRef.current;
          if (!over) return;
          try {
            start((c, m) => new mod.View3D(c, over, m, settings.get().quality === 'low'));
            setLoading3d(false);
          } catch (err) {
            console.error('3D view failed, using the map view', err);
            setUse3d(false);
            setLoading3d(false);
          }
        })
        .catch((err) => {
          console.error(err);
          if (alive) {
            setUse3d(false);
            setLoading3d(false);
          }
        });
    } else start();
    return () => {
      alive = false;
      window.clearInterval(mini);
      unmute();
      eng?.destroy();
      engineRef.current = null;
    };
  }, [cfg, username, seed, practice, founderTraps, test, bootcamp, use3d]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setFeed((f) => (f.some((x) => now - x.at > 6000) ? f.filter((x) => now - x.at < 6000) : f));
      setToasts((f) => (f.some((x) => now - x.at > 2800) ? f.filter((x) => now - x.at < 2800) : f));
    }, 400);
    return () => window.clearInterval(id);
  }, []);

  const act = useCallback((ev: ReactPointerEvent, fn: (e: Engine) => void) => {
    ev.stopPropagation();
    ev.preventDefault();
    audio.unlock();
    const e = engineRef.current;
    if (e) fn(e);
  }, []);
  const ui = (ev: ReactPointerEvent, fn: () => void) => {
    ev.stopPropagation();
    ev.preventDefault();
    audio.unlock();
    fn();
  };
  const stage = hud?.stage ?? 'plane';
  const ground = stage === 'ground' && hud && !hud.over && !hud.dead;
  const cur = hud?.guns[hud.cur] ?? null;
  const left = prefs.leftHanded;
  /** Boot camp: the button the coach is pointing at. */
  const ct = (k: 'jump' | 'fire' | 'heal' | 'crouch' | 'frag') => (hud?.coach?.ui === k ? ' coach-target' : '');
  const nadeBtn = (kind: NadeKind, n: number) => (
    <button
      className={`abtn nade${n > 0 ? '' : ' dim'}${hud?.aiming === kind ? ' on' : ''}${kind === 'frag' ? ct('frag') : ''}`}
      style={arc(kind, left)}
      aria-label={kind === 'frag' ? 'Throw a frag grenade' : 'Throw a smoke grenade'}
      onPointerDown={(ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        engineRef.current?.nadeDown(kind, ev.pointerId, ev.clientX, ev.clientY);
      }}
      onPointerMove={(ev) => engineRef.current?.nadeMove(ev.pointerId, ev.clientX, ev.clientY)}
      onPointerUp={(ev) => engineRef.current?.nadeUp(ev.pointerId)}
      onPointerCancel={(ev) => engineRef.current?.nadeUp(ev.pointerId, true)}
    >
      <Icon name={kind} size={22} color={kind === 'frag' ? '#ff9a52' : '#e4eaf0'} />
      <span className="q">{n}</span>
    </button>
  );

  return (
    <div className="play">
      <canvas key={use3d ? 'gl' : '2d'} ref={canvasRef} className="game" />
      {use3d && <canvas ref={overRef} className="game overlay3d" />}
      {loading3d && (
        <div className="loading3d">
          <div className="spin" />
          <span>Building the island in 3D…</span>
        </div>
      )}
      <div className="hud">
        <div className="tl">
          <div className="row gap6">
            <div className="alive">
              <Icon name="person" size={18} color="#fff" />
              <div>
                <div className="n">{hud?.alive ?? 100}</div>
                <div className="l">ALIVE</div>
              </div>
            </div>
            {stage === 'ground' && (
              <div className="alive kills">
                <Icon name="skull" size={17} color="#ffd23f" />
                <div>
                  <div className="n">{hud?.kills ?? 0}</div>
                  <div className="l">KILLS</div>
                </div>
              </div>
            )}
          </div>
          {stage !== 'plane' && hud && (
            <span className={`pill zone${hud.urgent ? ' urgent' : ''}`}>
              <Icon name="storm" size={14} color={hud.urgent ? '#ff9ad5' : '#c9b8ff'} />
              {hud.zoneText}
              {hud.zoneSecs > 0 && <b>{mmss(hud.zoneSecs)}</b>}
            </span>
          )}
          <div className="feed">
            {feed.map((f) => (
              <div className={`it${f.me ? ` me-${f.me}` : ''}`} key={f.id}>
                {f.killer ? (
                  <>
                    <b style={{ color: f.me === 'killer' ? '#ffb020' : tierColor(f.killerTier) }}>{f.me === 'killer' ? 'You' : `${TIER[Math.max(0, f.killerTier)]}${f.killer}`}</b>
                    <Icon name={f.cause === 'blast' ? 'frag' : f.w && f.w !== 'fists' ? f.w : 'fists'} size={15} color="#cfd6ff" style={{ margin: '0 2px' }} />
                  </>
                ) : (
                  <Icon name={f.cause === 'lightning' ? 'bolt' : f.cause === 'trap' ? 'trap' : 'storm'} size={14} color={f.cause === 'lightning' ? '#ffe36b' : '#c9b8ff'} />
                )}
                <b style={{ color: f.me === 'victim' ? '#ffb020' : tierColor(f.victimTier) }}>{f.me === 'victim' ? 'You' : `${TIER[Math.max(0, f.victimTier)]}${f.victim}`}</b>
              </div>
            ))}
          </div>
        </div>

        <div className="tr">
          <button className="minimap" aria-label="Open the map" onPointerDown={(ev) => ui(ev, () => setBigMap(true))}>
            <canvas ref={miniRef} width={220} height={220} />
          </button>
          <div className="row gap6">
            {bootcamp ? <span className="chip gold">BOOT CAMP</span> : practice && <span className="chip">PRACTICE</span>}
            {prefs.simple && <span className="chip teal">SIMPLE</span>}
            <button
              className="iconbtn"
              aria-label={muted ? 'Unmute' : 'Mute'}
              onPointerDown={(ev) => ui(ev, () => audio.setMuted(!muted))}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            {hud && !hud.over && !hud.dead && (
              <button
                className="iconbtn pausebtn"
                aria-label="Pause"
                onPointerDown={(ev) =>
                  act(ev, (e) => {
                    e.pause(true);
                    setMenu('pause');
                  })
                }
              >
                ⏸
              </button>
            )}
          </div>
          {ground && hud.radar > 0 && <span className="chip teal">📡 {hud.radar}s</span>}
          {ground && hud.energy > 0 && <span className="chip gold">⚡ {hud.energy}s</span>}
        </div>

        <div className={`toasts${hud?.coach ? ' low' : ''}`}>
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.tone}`}>
              {t.text}
            </div>
          ))}
        </div>

        {hud?.coach && (
          <div className={`coachcard${hud.coach.done ? ' done' : ''}`} onPointerDown={(ev) => ev.stopPropagation()}>
            <div className="row between">
              <span className="cstep">{hud.coach.done ? '🎖 BOOT CAMP' : `BOOT CAMP · STEP ${hud.coach.n} OF ${hud.coach.of}`}</span>
              {!hud.coach.done && (
                <button className="cskip" onPointerDown={(ev) => ui(ev, () => onBootcampSkip?.())}>
                  Skip
                </button>
              )}
            </div>
            <div className="ctitle">{hud.coach.title}</div>
            <div className="ctext">{hud.coach.text}</div>
          </div>
        )}

        {stage === 'plane' && hud && (
          <div className="bottom">
            <div className="hint">
              {hud.marker ? (
                hud.marker.reach ? (
                  <>
                    📍 Marker set. {hud.jumpNow ? 'Jump now!' : 'Wait for JUMP NOW, or tap somewhere else.'}
                  </>
                ) : (
                  <>📍 That spot is far from the flight path. You'll land as close as you can.</>
                )
              ) : (
                <>👆 Tap the map to mark where you want to land.</>
              )}
              <br />
              <span style={{ opacity: 0.85 }}>
                Bots fight each other too: be the last one alive. Doors close in <b style={{ color: '#ffc83d' }}>{hud.doorsIn}s</b>
              </span>
            </div>
            <button className={`btn jumpbtn ${hud.jumpNow ? 'gold jumpnow' : 'primary'}${ct('jump')}`} onPointerDown={(ev) => act(ev, (e) => e.jump())}>
              {hud.jumpNow ? 'JUMP NOW!' : 'JUMP'}
            </button>
          </div>
        )}
        {(stage === 'fall' || stage === 'chute') && hud && (
          <>
            <div className="altimeter">
              <div className="v">{hud.alt}</div>
              <div className="l">METRES</div>
              <div className="bar">
                <i style={{ height: `${Math.min(100, (hud.alt / 520) * 100)}%` }} />
              </div>
            </div>
            <div className="bottom">
              <div className="hint">
                {hud.marker ? (
                  hud.marker.reach ? (
                    <>📍 Gliding to your marker · {hud.marker.dist} m</>
                  ) : (
                    <>📍 Marker {hud.marker.dist} m away: too far, steer towards it</>
                  )
                ) : (
                  <>{touch ? 'Drag to steer, or tap the map to set a marker' : 'Steer with WASD, or click the map to set a marker'}</>
                )}
              </div>
              {stage === 'fall' && hud.alt < 490 && (
                <button className="btn small chutebtn" onPointerDown={(ev) => act(ev, (e) => e.jump())}>
                  <Icon name="chute" size={18} color="#fff" /> Open parachute
                </button>
              )}
            </div>
          </>
        )}

        {ground && (
          <>
            <div className="vitals">
              <div className="vbar shield">
                <i style={{ width: `${(hud.shield / hud.shieldMax) * 100}%` }} />
              </div>
              <div className={`vbar hp${hud.hp < 30 ? ' low' : ''}`}>
                <i style={{ width: `${hud.hp}%` }} />
                <span>{Math.ceil(hud.hp)}</span>
              </div>
              {hud.armorMax > 0 && (
                <div className="vbar armor">
                  <i style={{ width: `${(hud.armor / hud.armorMax) * 100}%` }} />
                </div>
              )}
              <div className="row gap6 status">
                {hud.healing && <span className="chip teal">Healing {Math.round(hud.healing.p * 100)}%</span>}
                {hud.rooted && <span className="chip red">🪤 Trapped</span>}
                {hud.outside && <span className="chip storm">In the storm</span>}
                {hud.inBush && <span className={`chip ${hud.crouch ? 'leaf' : 'teal'}`}>{hud.crouch ? '🌿 Hidden' : '🌿 In a bush'}</span>}
              </div>
            </div>

            {/* Auto-run: tap to keep running hands-free, tap again to stop. */}
            <button className={`abtn autorun${hud.autoRun ? ' on' : ''}`} onPointerDown={(ev) => act(ev, (e) => e.toggleAutoRun())} aria-label={hud.autoRun ? 'Stop auto-run' : 'Auto-run'} aria-pressed={hud.autoRun}>
              <Icon name="run" size={26} color={hud.autoRun ? '#8ff0b0' : '#fff'} />
              <span className="lab">{hud.autoRun ? 'ON' : 'AUTO'}</span>
            </button>

            <div className="actions">
              <div className="slots2">
                {hud.guns.map((g, i) => (
                  <button key={i} className={`gslot${i === hud.cur ? ' on' : ''}${!g ? ' empty' : ''}`} onPointerDown={(ev) => act(ev, (e) => (i !== hud.cur ? e.swap() : undefined))} aria-label={g ? WEAPONS[g.id].name : 'Empty slot'}>
                    <Icon name={g ? g.id : 'fists'} size={30} color={g ? '#fff' : 'rgba(255,255,255,.4)'} />
                    <span className="ammo">{g ? `${g.mag}/${g.max}` : 'Fists'}</span>
                  </button>
                ))}
              </div>
              <button className={`abtn${cur && cur.mag < cur.max ? '' : ' dim'}`} style={arc('reload', left)} onPointerDown={(ev) => act(ev, (e) => e.reload())} aria-label="Reload">
                <Icon name="reload" size={22} color="#fff" />
                {hud.reload >= 0 && <span className="ring" style={{ background: `conic-gradient(#ffd23f ${hud.reload * 360}deg, transparent 0)` }} />}
              </button>
              <button className={`abtn${hud.crouch ? ' on' : ''}${ct('crouch')}`} style={arc('crouch', left)} onPointerDown={(ev) => act(ev, (e) => e.crouch())} aria-label={hud.crouch ? 'Stand up' : 'Crouch'}>
                <Icon name="crouch" size={24} color={hud.crouch ? '#8ff0b0' : '#fff'} />
              </button>
              <button className={`abtn${hud.canHeal ? '' : ' dim'}${ct('heal')}`} style={arc('heal', left)} onPointerDown={(ev) => act(ev, (e) => e.heal())} aria-label="Heal">
                <Icon name="heal" size={22} color="#5dff8a" />
                <span className="q">{hud.bandages + hud.medkits}</span>
              </button>
              {nadeBtn('frag', hud.frags)}
              {nadeBtn('smoke', hud.smokes)}
              {hud.trapKits > 0 && (
                <button className="abtn" style={arc('trap', left)} onPointerDown={(ev) => act(ev, (e) => e.trap())} aria-label="Plant your trap">
                  <Icon name="trap" size={22} color="#ffb020" />
                </button>
              )}
              <button
                className={`firebtn${ct('fire')}`}
                aria-label="Fire"
                onPointerDown={(ev) => {
                  ev.stopPropagation();
                  ev.preventDefault();
                  ev.currentTarget.setPointerCapture(ev.pointerId);
                  engineRef.current?.fireDown(ev.pointerId, ev.clientX, ev.clientY);
                }}
                onPointerMove={(ev) => engineRef.current?.fireMove(ev.pointerId, ev.clientX, ev.clientY)}
                onPointerUp={(ev) => engineRef.current?.fireUp(ev.pointerId)}
                onPointerCancel={(ev) => engineRef.current?.fireUp(ev.pointerId)}
              >
                <Icon name="target" size={34} color="#fff" />
                <span>FIRE</span>
              </button>
            </div>

            {hud.offer && (
              <div className="offer">
                <button className="btn gold small" onPointerDown={(ev) => act(ev, (e) => e.take())}>
                  Take {ITEM_NAMES[hud.offer]}
                  {cur ? ` (drop ${WEAPONS[cur.id].name})` : ''}
                </button>
              </div>
            )}
            {hud.target && (
              <div className="targetchip">
                <b style={{ color: tierColor(hud.target.tier) }}>
                  {TIER[Math.max(0, hud.target.tier)]}
                  {hud.target.name}
                </b>
              </div>
            )}
            {hud.aiming && <div className="aimhint">{hud.aiming === 'frag' ? 'Frag' : 'Smoke'}: {touch ? 'drag to aim, let go to throw' : 'aim with the mouse, let go to throw'}</div>}
            {!touch && <div className="keyhint">WASD move · click fire{use3d ? ' · right-drag or ←/→ look' : ''} · R reload · Q swap · H heal · C crouch · hold G frag / V smoke · T trap · F take · M map</div>}
          </>
        )}

        {hud?.outside && ground && (
          <div className="safechip">
            <span className="pill storm-pill">
              <span style={{ display: 'inline-block', transform: `rotate(${hud.safeAng}rad)` }}>➜</span>
              Safe zone {hud.safeDist}m
            </span>
          </div>
        )}
        {hud?.idle === 2 && ground && <div className="stormbanner">THEY KNOW WHERE YOU ARE. MOVE!</div>}

        {hud?.dead && hud.quit && (
          <div className="overlay">
            <span className="chip red display" style={{ fontSize: 13, letterSpacing: 1 }}>
              YOU LEFT THE DROP
            </span>
            <div className="bigtitle gradtext" style={{ fontSize: 92 }}>
              #{hud.place}
            </div>
            <div className="display" style={{ fontSize: 17, color: '#d9d4ff' }}>
              of 100 · {hud.kills} kill{hud.kills === 1 ? '' : 's'}
            </div>
          </div>
        )}
        {hud?.killcam && <KillCard k={hud.killcam} winner={hud.winner} onWatch={(ev) => act(ev, (e) => e.watch())} onResults={(ev) => act(ev, (e) => e.results())} />}
        {hud?.watching && !hud.winner && !hud.killcam && (
          <div className="spectate" onPointerDown={(ev) => ev.stopPropagation()}>
            <div className="sp-text">
              <div className="row gap6" style={{ alignItems: 'center' }}>
                <Icon name="eye" size={16} color="#cfd6ff" />
                <span>
                  Watching{' '}
                  <b style={{ color: tierColor(hud.watching.tier) }}>
                    {TIER[Math.max(0, hud.watching.tier)]}
                    {hud.watching.name}
                  </b>
                </span>
              </div>
              <div className="sp-sub">
                {hud.watching.kills} kill{hud.watching.kills === 1 ? '' : 's'} · {hud.watching.hp} HP · {hud.alive} left · 2× speed
              </div>
            </div>
            <button className="btn small primary" onPointerDown={(ev) => act(ev, (e) => e.results())}>
              Results →
            </button>
          </div>
        )}
        {hud?.winner && hud.dead && !hud.killcam && (
          <div className="winnerbanner" onPointerDown={(ev) => ev.stopPropagation()}>
            <Icon name="crown" size={46} color="#ffc83d" />
            <div className="display wb-name">
              {hud.winner.name ? (
                <>
                  <span style={{ color: tierColor(hud.winner.tier) }}>
                    {TIER[Math.max(0, hud.winner.tier)]}
                    {hud.winner.name}
                  </span>{' '}
                  wins!
                </>
              ) : (
                'Nobody made it'
              )}
            </div>
            <div className="wb-sub">
              {hud.winner.name ? `${hud.winner.kills} kill${hud.winner.kills === 1 ? '' : 's'} · ` : ''}You placed #{hud.place}
            </div>
            <button className="btn primary" onPointerDown={(ev) => act(ev, (e) => e.results())}>
              See results →
            </button>
          </div>
        )}
        {hud?.won && hud.victory && (
          <div className="overlay win">
            <div className="col center gap8">
              <Icon name="crown" size={64} color="#ffc83d" />
              <div className="bigtitle goldtext">
                LAST ONE
                <br />
                STANDING
              </div>
            </div>
            <div className="col center gap10">
              <div className="display" style={{ fontSize: 18 }}>
                #1 of 100 · {hud.kills} kill{hud.kills === 1 ? '' : 's'} · {mmss(hud.survived)}
              </div>
              <button className="btn gold" onPointerDown={(ev) => act(ev, (e) => e.results())}>
                Continue →
              </button>
            </div>
          </div>
        )}

        {bigMap && (
          <div className="bigmap" onPointerDown={(ev) => ui(ev, () => setBigMap(false))}>
            <canvas
              ref={bigRef}
              width={720}
              height={720}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                ev.preventDefault();
                const r = ev.currentTarget.getBoundingClientRect();
                const eng = engineRef.current;
                if (!eng) return;
                const [x, y] = eng.mapToWorld((ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
                eng.setMarker(x, y);
                eng.drawMap(ev.currentTarget, true);
              }}
            />
            <div className="row gap8">
              {hud?.marker && (
                <button className="btn small" onPointerDown={(ev) => act(ev, (e) => e.clearMarker())}>
                  Clear marker
                </button>
              )}
              <button className="btn small primary" onPointerDown={(ev) => ui(ev, () => setBigMap(false))}>
                Close map
              </button>
            </div>
            <div className="hint">Tap the map to set a {stage === 'ground' ? 'waypoint' : 'landing marker'}</div>
          </div>
        )}

        {menu !== 'none' && (
          <div className="pause" onPointerDown={(ev) => ev.stopPropagation()}>
            <div className="page">
              {menu === 'settings' ? (
                <SettingsPanel onDone={() => setMenu('pause')} />
              ) : menu === 'leave' ? (
                <div className="col gap10" style={{ marginTop: '18vh', textAlign: 'center' }}>
                  <div className="display" style={{ fontSize: 26 }}>
                    Leave this drop?
                  </div>
                  <div className="muted" style={{ fontWeight: 700, lineHeight: 1.45 }}>
                    {practice ? 'This practice drop will end.' : `It counts as being eliminated now, at #${hud?.place ?? 100} with ${hud?.kills ?? 0} kill${hud?.kills === 1 ? '' : 's'}.`}
                  </div>
                  <button
                    className="btn danger"
                    onClick={() => {
                      setMenu('none');
                      engineRef.current?.leave();
                    }}
                  >
                    Leave drop
                  </button>
                  <button className="btn" onClick={() => setMenu('pause')}>
                    Keep playing
                  </button>
                </div>
              ) : (
                <div className="col gap10" style={{ marginTop: '14vh', textAlign: 'center' }}>
                  <div className="bigtitle gradtext" style={{ fontSize: 44 }}>
                    PAUSED
                  </div>
                  <div className="muted" style={{ fontWeight: 700 }}>
                    #{hud?.place ?? 100} alive · {hud?.kills ?? 0} kill{hud?.kills === 1 ? '' : 's'}
                  </div>
                  <button
                    className="btn primary"
                    style={{ minHeight: 58, fontSize: 20 }}
                    onClick={() => {
                      setMenu('none');
                      engineRef.current?.pause(false);
                    }}
                  >
                    ▶ Resume
                  </button>
                  <button className="btn" onClick={() => setMenu('settings')}>
                    ⚙️ Settings
                  </button>
                  <button className="btn danger" onClick={() => (bootcamp ? onBootcampSkip?.() : setMenu('leave'))}>
                    {bootcamp ? 'Leave boot camp' : 'Leave drop'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <KeyMap onMap={() => setBigMap((b) => !b)} />
    </div>
  );
};

/** Keyboard shortcut for the map. */
const KeyMap = ({ onMap }: { onMap: () => void }) => {
  const ref = useRef(onMap);
  useEffect(() => {
    ref.current = onMap;
  }, [onMap]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code === 'KeyM' && !e.repeat) ref.current();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return null;
};
