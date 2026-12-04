import { useCallback, useEffect, useState } from 'react';
import type { LogEntry, StatsResponse } from '../../shared/api';
import { islandNo } from '../../shared/day';
import type { Api } from '../net';

const ago = (t: number, now: number): string => {
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const clock = (t: number): string => {
  const d = new Date(t);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const action = (l: LogEntry): { text: string; icon: string; tone: string } => {
  switch (l.e) {
    case 'open':
      return { text: 'opened the game', icon: '👀', tone: '#cfd6ff' };
    case 'ranked_start':
      return { text: `started a ranked drop (${l.x})`, icon: '🪂', tone: '#9fd2ff' };
    case 'ranked_end':
      return l.x.startsWith('WON') ? { text: `WON a ranked drop! ${l.x.slice(6)}`, icon: '👑', tone: '#ffd23f' } : { text: `finished a ranked drop: ${l.x}`, icon: '🏁', tone: '#e8ecff' };
    case 'practice_start':
      return { text: 'started a practice drop', icon: '🎯', tone: '#b9f5c8' };
    case 'practice_end':
      return l.x.startsWith('WON') ? { text: `won a practice drop: ${l.x.slice(6)}`, icon: '🏆', tone: '#ffd23f' } : { text: `finished practice: ${l.x}`, icon: '🎯', tone: '#e8ecff' };
    case 'comment':
      return { text: `commented their result (${l.x})`, icon: '💬', tone: '#ffb3e6' };
    default:
      return { text: l.e, icon: '•', tone: '#e8ecff' };
  }
};

export const Stats = ({ api, today, onBack }: { api: Api; today: number; onBack: () => void }) => {
  const [data, setData] = useState<StatsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .stats()
      .then((d) => {
        if (!live) return;
        setData(d);
        setErr(null);
        setNow(Date.now());
      })
      .catch((e: unknown) => {
        if (live) setErr(e instanceof Error ? e.message : 'Could not load the player log.');
      });
    return () => {
      live = false;
    };
  }, [api, tick]);
  const load = useCallback(() => setTick((n) => n + 1), []);

  const a = data?.allTime;
  const last = data?.recent.find((l) => l.e !== 'open') ?? data?.recent[0] ?? null;
  const days = (data?.days ?? []).filter((d) => d.day >= 0 && (d.day === today || d.cards + d.opens + d.ranked + d.practice > 0));

  return (
    <div className="screen">
      <div className="page">
        <div className="row between">
          <button className="btn small" onClick={onBack} style={{ minHeight: 38 }}>
            ← Back
          </button>
          <div className="row gap6">
            <span className="chip">Moderators only</span>
            <button className="btn small" onClick={load} style={{ minHeight: 38 }}>
              ↻ Refresh
            </button>
          </div>
        </div>
        <div className="display" style={{ fontSize: 24 }}>
          Player log
        </div>
        {err && <div className="card pad">{err}</div>}
        {!data && !err && (
          <div className="row" style={{ justifyContent: 'center', padding: 30 }}>
            <div className="spin" />
          </div>
        )}
        {data && a && (
          <>
            <div className="card pad" style={{ borderColor: a.players > 0 ? 'rgba(46,230,197,.55)' : 'rgba(255,200,61,.5)' }}>
              <div className="section-title">HAS ANYONE PLAYED?</div>
              <div style={{ fontSize: 14.5, fontWeight: 700, marginTop: 6, lineHeight: 1.45 }}>
                {a.players > 0 ? (
                  <>
                    Yes. <b style={{ color: '#2ee6c5' }}>{a.players}</b> Redditor{a.players === 1 ? ' has' : 's have'} played <b>{a.matches}</b> match{a.matches === 1 ? '' : 'es'} ({a.wins} won).
                  </>
                ) : a.opens > 0 ? (
                  <>
                    The game was opened <b>{a.opens}</b> time{a.opens === 1 ? '' : 's'}, but nobody has started a match yet.
                  </>
                ) : (
                  <>
                    Not yet. The post's card has been shown <b>{a.cards}</b> time{a.cards === 1 ? '' : 's'}, but nobody has opened the game.
                  </>
                )}
                {last && (
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                    Latest: {last.u ? `u/${last.u}` : 'a logged-out visitor'} {action(last).text} · {ago(last.t, now)}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              {[
                ['Card views', a.cards],
                ['Game opens', a.opens],
                ['People opened', a.openers],
                ['People played', a.players],
                ['Matches', a.matches],
                ['Wins', a.wins],
              ].map(([k, v]) => (
                <div className="stat" key={k}>
                  <div className="v">{Number(v).toLocaleString()}</div>
                  <div className="k">{k}</div>
                </div>
              ))}
            </div>

            <div className="card pad">
              <div className="section-title" style={{ marginBottom: 8 }}>
                BY DAY
              </div>
              <div className="stattable">
                <div className="tr head">
                  <span>Island</span>
                  <span>Views</span>
                  <span>Opens</span>
                  <span>Players</span>
                  <span>Matches</span>
                  <span>Wins</span>
                </div>
                {days.map((d) => (
                  <div className={`tr${d.day === today ? ' today' : ''}`} key={d.day}>
                    <span>
                      #{islandNo(d.day)}
                      {d.day === today ? ' · today' : ''}
                    </span>
                    <span title={`${d.viewers} logged-in viewers`}>{d.cards}</span>
                    <span title={`${d.openers} logged-in people`}>{d.opens}</span>
                    <span>{d.players}</span>
                    <span title={`${d.ranked} ranked, ${d.practice} practice`}>{d.ranked + d.practice}</span>
                    <span>{d.wins}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card pad">
              <div className="section-title" style={{ marginBottom: 6 }}>
                RECENT ACTIVITY
              </div>
              {data.recent.length === 0 && <div className="muted" style={{ fontSize: 13 }}>Nothing yet. Activity shows up here the moment someone opens or plays the game.</div>}
              <div className="col" style={{ gap: 2 }}>
                {data.recent.slice(0, 150).map((l) => {
                  const act = action(l);
                  return (
                    <div className="logrow" key={`${l.t}-${l.u ?? ''}-${l.e}`}>
                      <span className="ic">{act.icon}</span>
                      <div className="grow">
                        <div style={{ fontSize: 13, fontWeight: 700, color: act.tone }}>
                          <b style={{ color: '#fff' }}>{l.u ? `u/${l.u}` : 'Logged-out visitor'}</b> {act.text}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>
                          {ago(l.t, now)} · {clock(l.t)} · Island #{islandNo(l.d)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {data.top.length > 0 && (
              <div className="card pad">
                <div className="section-title" style={{ marginBottom: 6 }}>
                  MOST MATCHES
                </div>
                {data.top.map((t, i) => (
                  <div className="row between" key={t.u} style={{ fontSize: 13, fontWeight: 700, padding: '4px 0' }}>
                    <span>
                      {i + 1}. u/{t.u}
                    </span>
                    <span className="display">{t.matches}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="center muted" style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.45 }}>
              Card views count each time the post was shown in a feed. Reddit's own view counter counts differently, so the numbers won't match exactly. The log keeps the latest 3,000 events.
            </div>
          </>
        )}
      </div>
    </div>
  );
};
