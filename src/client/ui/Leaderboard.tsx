import { useEffect, useState } from 'react';
import type { LeaderboardResponse, LeaderRow } from '../../shared/api';
import { islandNo } from '../../shared/day';
import { mmss } from '../../shared/format';
import { parseStyle, styleName } from '../../shared/progress';
import type { Api } from '../net';
import { Avatar, Icon, userLabel } from './common';
import { StyleBadge } from './progress';

export const Leaderboard = ({ api, day, onBack, me }: { api: Api; day: number; onBack: () => void; me: string | null }) => {
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .leaderboard(day)
      .then((d) => live && setData(d))
      .catch(() => live && setErr(true));
    return () => {
      live = false;
    };
  }, [api, day]);

  const rows = data?.rows ?? [];
  const podium = [rows[1], rows[0], rows[2]];
  const colors = ['#C9D2E8', '#FFC83D', '#E59A5B'];
  const heights = [44, 60, 32];
  const name = (r: LeaderRow) => (r.u === me ? 'You' : userLabel(r.u));

  return (
    <div className="screen">
      <div className="page">
        <div className="row between">
          <button className="btn small" onClick={onBack} style={{ minHeight: 38 }}>
            ← Back
          </button>
          <span className="chip">Island #{islandNo(day)}</span>
        </div>
        <div className="display" style={{ fontSize: 24 }}>
          Leaderboard
        </div>
        {!data && !err && (
          <div className="row" style={{ justifyContent: 'center', padding: 30 }}>
            <div className="spin" />
          </div>
        )}
        {err && <div className="card pad">Could not load the leaderboard. Try again in a moment.</div>}
        {data && rows.length === 0 && <div className="card pad">No ranked drops yet. Be the first on the board!</div>}
        {rows.length > 0 && (
          <div className="row" style={{ alignItems: 'flex-end', justifyContent: 'center', gap: 10, marginTop: 8 }}>
            {podium.map((r, i) =>
              r ? (
                <div className="col" key={r.u} style={{ alignItems: 'center', width: 104 }}>
                  {i === 1 && <Icon name="crown" size={28} color="#FFC83D" />}
                  <div style={{ position: 'relative' }}>
                    <Avatar name={r.u} size={i === 1 ? 62 : 50} ring={colors[i]} url={r.avatar} />
                    <span className="podbadge">
                      <StyleBadge code={r.st} size={i === 1 ? 30 : 26} />
                    </span>
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 700, marginTop: 6, maxWidth: 104, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name(r)}</div>
                  <div className="muted" style={{ fontSize: 10.5, fontWeight: 700, maxWidth: 104, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Lv {r.lv} · {styleName(parseStyle(r.st))}
                  </div>
                  <div className="display" style={{ fontSize: 13, color: '#D9D4FF' }}>
                    {r.won ? '👑 Won' : `#${r.place}`} · ☠ {r.kills}
                  </div>
                  <div style={{ width: '100%', height: heights[i], marginTop: 6, borderRadius: '12px 12px 4px 4px', background: `linear-gradient(180deg,${colors[i]}55,${colors[i]}18)`, border: `1px solid ${colors[i]}88`, display: 'grid', placeItems: 'center', fontFamily: 'var(--display)', fontSize: 20, color: colors[i] }}>
                    {i === 1 ? 1 : i === 0 ? 2 : 3}
                  </div>
                </div>
              ) : (
                <div key={`empty${i}`} style={{ width: 104 }} />
              )
            )}
          </div>
        )}
        <div className="col" style={{ gap: 2 }}>
          {rows.slice(3).map((r) => (
            <div className={`lbrow${r.u === me ? ' me' : ''}`} key={r.u}>
              <span className="rk">{r.rank}</span>
              <Avatar name={r.u} size={30} url={r.avatar} />
              <StyleBadge code={r.st} size={30} />
              <span className="nm">
                {name(r)}
                <small>
                  Lv {r.lv} · {styleName(parseStyle(r.st))}
                </small>
              </span>
              {r.won && <span className="fl">👑 Won</span>}
              <span className="tm">
                {r.won ? '' : `#${r.place} · `}☠ {r.kills}
              </span>
            </div>
          ))}
        </div>
        {data?.me && !rows.slice(0, 50).some((r) => r.u === data.me?.u) && (
          <div className="lbrow me">
            <span className="rk">{data.me.rank}</span>
            <Avatar name={data.me.u} size={30} ring="#FFD23F" />
            <StyleBadge code={data.me.st} size={30} />
            <span className="nm">
              You
              <small>
                Lv {data.me.lv} · {styleName(parseStyle(data.me.st))}
              </small>
            </span>
            <span className="tm">
              {data.me.won ? '👑' : `#${data.me.place}`} · ☠ {data.me.kills} · {mmss(data.me.survivedMs)}
            </span>
          </div>
        )}
        {data && (
          <div className="center muted" style={{ fontSize: 12.5, fontWeight: 600 }}>
            {data.runs.toLocaleString()} ranked drops · best placement, then kills · the top player is crowned at 00:00 UTC
          </div>
        )}
      </div>
    </div>
  );
};
