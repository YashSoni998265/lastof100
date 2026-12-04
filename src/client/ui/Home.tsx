import { useMemo } from 'react';
import { type InitResponse, MAX_DROPS, TRAP_SEATS } from '../../shared/api';
import { BIOME_INFO, TWIST_INFO, dayStartMs, makeDay } from '../../shared/day';
import { mmss } from '../../shared/format';
import { parseStyle, styleName } from '../../shared/progress';
import { Avatar, Icon, IslandView, Logo, useCountdown, userLabel } from './common';
import { settings, supports3D, useSettings } from '../settings';
import { openPost } from './devvit';
import { LevelBar, LevelChip, MissionList, StyleBadge } from './progress';

type Props = {
  init: InitResponse;
  avatar: string | null;
  onRanked: () => void;
  onPractice: () => void;
  onResults: () => void;
  onHowTo: () => void;
  onLeaderboard: () => void;
  onIslands: () => void;
  onStats: () => void;
  onSettings: () => void;
  onBootcamp: () => void;
  onLocker: () => void;
  busy: boolean;
};

export const Home = ({ init, avatar, onRanked, onPractice, onResults, onHowTo, onLeaderboard, onIslands, onStats, onSettings, onBootcamp, onLocker, busy }: Props) => {
  const d = init.day;
  const cfg = useMemo(() => makeDay(d.day), [d.day]);
  const biome = BIOME_INFO[d.biome];
  const twist = TWIST_INFO[d.twist];
  const isToday = d.day === init.today;
  const countdown = useCountdown(d.endsAt);
  const best = init.me.best;
  const left = Math.max(0, MAX_DROPS - init.me.drops);
  const seatsPct = Math.round((init.trapSeats / TRAP_SEATS) * 100);
  const newHere = !init.me.boot && init.me.xp === 0 && !best;
  const missionsDone = init.me.missions.filter((m) => m.done).length;
  const dayCountdown = useCountdown(dayStartMs(init.today + 1));
  const prefs = useSettings();

  return (
    <div className="screen">
      <div className="page">
        <div className="row between">
          <Logo small />
          <div className="row gap8">
            {init.username ? <LevelChip xp={init.me.xp} onClick={onLocker} /> : init.me.streak.cur > 0 && <span className="pill" style={{ color: '#FFB79A' }}>🔥 {init.me.streak.cur}</span>}
            <button className="iconbtn" style={{ pointerEvents: 'auto' }} aria-label="Settings" onClick={onSettings}>
              ⚙️
            </button>
            {init.username && <Avatar name={init.username} size={34} ring="#FFD23F" url={avatar} />}
          </div>
        </div>

        {!isToday && (
          <div className="banner-old">
            <span className="grow">This was Island #{d.no}. Today's island is live!</span>
            {init.todayPostId && (
              <button className="btn small gold" style={{ minHeight: 36 }} onClick={() => openPost(init.todayPostId ?? '')}>
                Play today
              </button>
            )}
          </div>
        )}

        <div className="card" style={{ position: 'relative', height: 240, overflow: 'hidden' }}>
          <IslandView cfg={cfg} zoom={0.85} t={isToday ? 40 : 60} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 120, background: 'linear-gradient(0deg, rgba(11,16,38,.95), rgba(11,16,38,0))' }} />
          <div className="row gap6" style={{ position: 'absolute', left: 12, top: 12 }}>
            <span className="pill">ISLAND #{d.no}</span>
            <span className="pill">
              {biome.emoji} {biome.name.toUpperCase()}
            </span>
          </div>
          {isToday && (init.live > 0 || init.players > 0) && (
            <div style={{ position: 'absolute', left: 12, top: 50 }}>
              <span className="pill livepill">
                <i className="dot" />
                {init.live > 0 ? `${init.live} dropping now` : `${init.players} played today`}
              </span>
            </div>
          )}
          <div style={{ position: 'absolute', left: 16, right: 16, bottom: 14 }}>
            <div className="display" style={{ fontSize: 22 }}>
              {twist.emoji} {twist.name} {twist.day}
            </div>
            <div className="muted" style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
              {twist.blurb} You vs 99 trained bots.
            </div>
          </div>
        </div>

        {isToday && (
          <div className="card pad">
            <div className="row between">
              <div className="section-title row gap6">
                <Icon name="trap" size={16} color="#ffb020" /> FOUNDER TRAPS
              </div>
              <div className="display" style={{ fontSize: 15 }}>
                {init.trapSeats}
                <span className="muted">/{TRAP_SEATS}</span>
              </div>
            </div>
            <div className="bar" style={{ margin: '9px 0 10px' }}>
              <i style={{ width: `${seatsPct}%`, background: 'linear-gradient(90deg,#ff9a2a,#ffd23f)' }} />
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.4, color: '#DCDDF5' }}>
              {init.trapSeats < TRAP_SEATS ? (
                <>
                  Plant your trap during a ranked drop. The first {TRAP_SEATS} traps each day hide on <b>everyone's</b> island, and you see how many Redditors you caught.
                </>
              ) : (
                <>All {TRAP_SEATS} trap seats are taken today. Watch your step: Redditors' traps are hidden all over the island.</>
              )}
              {init.me.trapSeat > 0 && (
                <div style={{ marginTop: 6, color: '#ffd23f' }}>
                  Your trap #{init.me.trapSeat} has caught {init.me.trapCatches} player{init.me.trapCatches === 1 ? '' : 's'}.
                </div>
              )}
            </div>
          </div>
        )}

        {newHere && (
          <button className="btn gold tall" onClick={onBootcamp} disabled={busy}>
            <span style={{ fontSize: 20 }}>🎓 NEW HERE? BOOT CAMP</span>
            <span className="sub">A 2-minute guided first drop · +200 XP and a Recruit beret</span>
          </button>
        )}
        {isToday && (
          <button className="btn primary tall" onClick={onRanked} disabled={busy || left === 0}>
            <span style={{ fontSize: 21 }}>{busy ? 'LOADING…' : left === 0 ? 'NO DROPS LEFT TODAY' : '🪂 DROP IN · RANKED'}</span>
            <span className="sub">{init.username ? (left === 0 ? 'Come back tomorrow for a new island' : `Drop ${init.me.drops + 1} of ${MAX_DROPS} · your best result counts`) : 'Log in to play ranked'}</span>
          </button>
        )}
        {supports3D() && (
          <div className="viewpick">
            <span className="vlabel">CAMERA</span>
            <div className="seg grow">
              <button className={prefs.view === 'top' ? 'on' : ''} onClick={() => settings.set({ view: 'top' })}>
                🗺 Top-down
              </button>
              <button className={prefs.view === 'tpp' ? 'on' : ''} onClick={() => settings.set({ view: 'tpp' })}>
                🎥 3D view <span className="newtag">NEW</span>
              </button>
            </div>
          </div>
        )}
        {best && (
          <button className="btn gold tall" onClick={onResults}>
            <span style={{ fontSize: 18 }}>
              {best.won ? '👑 YOU WON' : `🏅 YOUR BEST: #${best.place}`} · ☠ {best.kills} · {mmss(best.survivedMs)}
            </span>
            <span className="sub">See your result and share it</span>
          </button>
        )}
        {init.username && (
          <div className="card pad col gap10">
            <div className="row between">
              <div className="section-title">🎯 TODAY'S MISSIONS · {missionsDone}/3</div>
              <span className="muted" style={{ fontSize: 11.5, fontWeight: 700 }}>
                new in {dayCountdown}
              </span>
            </div>
            <MissionList missions={init.me.missions} />
            <LevelBar xp={init.me.xp} compact />
            <div className="muted" style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.4 }}>
              Ranked and practice drops both count. XP raises your level, which shows on your flair and unlocks new styles.
            </div>
          </div>
        )}
        <button className="btn tall" style={{ minHeight: 58 }} onClick={onPractice} disabled={busy}>
          <span style={{ fontSize: 16 }}>🎯 PRACTICE</span>
          <span className="sub">Softer bots · not ranked · unlimited</span>
        </button>
        <div className="row gap10">
          <button className="btn small grow" onClick={onLocker}>
            <StyleBadge code={init.me.style} size={26} /> Your style
          </button>
          <button className="btn small grow" onClick={onBootcamp} disabled={busy}>
            🎓 Boot camp
          </button>
        </div>
        <div className="row gap10">
          <button className="btn small grow" onClick={onHowTo}>
            ❔ How to play
          </button>
          <button className="btn small grow" onClick={onLeaderboard}>
            🏆 Ranks
          </button>
          <button className="btn small grow" onClick={onIslands}>
            🗺 Islands
          </button>
        </div>

        <div className="row gap8">
          <div className="stat grow">
            <div className="v">🔥 {init.me.streak.cur}</div>
            <div className="k">Day streak</div>
          </div>
          <div className="stat grow">
            <div className="v">{init.wins.toLocaleString()}</div>
            <div className="k">Wins today</div>
          </div>
          <div className="stat grow">
            <div className="v">👑 {init.me.streak.crowns}</div>
            <div className="k">Crowns</div>
          </div>
        </div>

        {init.isMod && (
          <button className="btn small" onClick={onStats}>
            📊 Player log · moderators only
          </button>
        )}

        {init.champion && (
          <div className="card pad row gap10" style={{ borderColor: 'rgba(255,200,61,.4)' }}>
            <StyleBadge code={init.champion.st} size={40} />
            <div className="grow" style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>
              Yesterday's champion: <b>{userLabel(init.champion.u)}</b> · ☠ {init.champion.kills}
              <div className="muted" style={{ fontSize: 12 }}>
                Their statue ({styleName(parseStyle(init.champion.st))}) stands on today's island.
              </div>
            </div>
            <span style={{ fontSize: 20 }}>👑</span>
          </div>
        )}

        <div className="center muted" style={{ fontSize: 12.5, fontWeight: 600 }}>
          {isToday ? (
            <>
              Next island drops in <b style={{ color: '#fff' }} className="display">{countdown}</b> · {init.runs.toLocaleString()} drops today
            </>
          ) : (
            <>{init.runs.toLocaleString()} drops on this island</>
          )}
        </div>
      </div>
    </div>
  );
};
