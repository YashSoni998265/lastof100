import './styles.css';

import { type MouseEvent, StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import { type InitResponse, MAX_DROPS, TRAP_SEATS } from '../shared/api';
import { TWIST_INFO, dayAt, makeDay } from '../shared/day';
import { mmss } from '../shared/format';
import { getApi, isMock } from './net';
import { Avatar, IslandView, Logo } from './ui/common';
import { ctx } from './ui/devvit';

const postDay = (): number => {
  const q = new URLSearchParams(window.location.search);
  if (q.has('day')) return parseInt(q.get('day') ?? '0', 10);
  const pd = ctx()?.postData;
  if (pd && typeof pd.day === 'number') return pd.day;
  return dayAt(Date.now());
};

const NOW_DAY = dayAt(Date.now());

const Splash = () => {
  const day = useMemo(() => postDay(), []);
  const cfg = useMemo(() => makeDay(day), [day]);
  const [init, setInit] = useState<InitResponse | null>(null);
  useEffect(() => {
    let live = true;
    getApi()
      .then((a) => a.init('card'))
      .then((d) => live && setInit(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const twist = TWIST_INFO[cfg.twist];
  const isToday = init ? init.day.day === init.today : day === NOW_DAY;
  const seats = init?.trapSeats ?? 0;
  const best = init?.me.best ?? null;
  const left = init ? Math.max(0, MAX_DROPS - init.me.drops) : MAX_DROPS;

  const open = (e: MouseEvent) => {
    if (isMock()) {
      window.location.href = `game.html${window.location.search}`;
      return;
    }
    try {
      requestExpandedMode(e.nativeEvent, 'game');
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="splash" onClick={open} role="button" tabIndex={0}>
      <IslandView cfg={cfg} zoom={0.82} t={40} className="bg" style={{ position: 'absolute', inset: 0 }} />
      <div className="shade-top" />
      <div className="shade-bottom" />
      {/* One wrapping row, so a long twist name never runs under the live count on narrow phones. */}
      <div className="row gap6" style={{ position: 'absolute', left: 12, right: 12, top: 12, flexWrap: 'wrap' }}>
        <span className="pill">ISLAND #{day + 1}</span>
        <span className="pill" style={{ color: '#FFE29A' }}>
          {twist.emoji} {twist.name.toUpperCase()}
        </span>
        {isToday && (
          <span className="pill" style={{ marginLeft: 'auto' }}>
            <i style={{ width: 8, height: 8, borderRadius: '50%', background: init && init.live > 0 ? '#3ddc84' : '#FF4F6E', boxShadow: `0 0 8px ${init && init.live > 0 ? '#3ddc84' : '#FF4F6E'}`, display: 'inline-block' }} />
            {init && init.live > 0 ? `${init.live} DROPPING NOW` : 'LIVE'}
          </span>
        )}
      </div>
      <div className="col" style={{ position: 'absolute', left: 0, right: 0, top: '15%', alignItems: 'center', gap: 6 }}>
        <Logo />
        <div className="display" style={{ fontSize: 13, color: '#E6E3FF', textShadow: '0 2px 8px rgba(0,0,0,.7)' }}>
          You vs 99 trained bots · last one standing
        </div>
      </div>
      <div className="col gap10" style={{ position: 'absolute', left: 14, right: 14, bottom: 14 }}>
        {best ? (
          <div className="row gap10" style={{ fontSize: 13, fontWeight: 700, flexWrap: 'wrap' }}>
            <span className="chip gold">
              {best.won ? '👑 You won' : `🏅 Your best: #${best.place}`} · ☠ {best.kills} · {mmss(best.survivedMs)}
            </span>
            <span className="muted">{init?.runs.toLocaleString()} drops today</span>
          </div>
        ) : (
          <>
            <div className="row gap10">
              <div className="avs">
                {(init?.top ?? []).slice(0, 6).map((r) => (
                  <Avatar key={r.u} name={r.u} size={26} url={r.avatar} />
                ))}
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.3 }}>
                {seats < TRAP_SEATS ? `${seats} of ${TRAP_SEATS} Founder traps planted` : `${(init?.runs ?? 0).toLocaleString()} drops today · ${(init?.wins ?? 0).toLocaleString()} wins`}
                <br />
                <span className="muted" style={{ fontWeight: 600 }}>
                  {seats < TRAP_SEATS ? 'Drop now and your trap hides on everyone’s island' : 'Watch your step out there'}
                </span>
              </div>
            </div>
            {seats < TRAP_SEATS && (
              <div className="bar" style={{ height: 8 }}>
                <i style={{ width: `${Math.round((seats / TRAP_SEATS) * 100)}%`, background: 'linear-gradient(90deg,#ff9a2a,#ffd23f)' }} />
              </div>
            )}
          </>
        )}
        <button className="btn primary" style={{ minHeight: 56, fontSize: 20, letterSpacing: 1.5, pointerEvents: 'none' }}>
          {!isToday ? '▶ PRACTICE' : left > 0 ? '🪂 DROP IN' : 'SEE RESULTS'}
        </button>
      </div>
    </div>
  );
};

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Splash />
    </StrictMode>
  );
}
