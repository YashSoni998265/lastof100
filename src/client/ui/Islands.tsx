import { useMemo } from 'react';
import { BIOMES, BIOME_INFO, TWISTS, TWIST_INFO, biomeFor, makeDay, twistFor } from '../../shared/day';
import { IslandView } from './common';

export const Islands = ({ today, onBack }: { today: number; onBack: () => void }) => {
  const cfgs = useMemo(
    () =>
      BIOMES.map((b) => {
        for (let d = today; d < today + 70; d++) if (biomeFor(d) === b) return makeDay(d);
        return makeDay(today);
      }),
    [today]
  );
  const thisWeek = biomeFor(today);
  const twistToday = twistFor(today);
  return (
    <div className="screen">
      <div className="page">
        <div className="row between">
          <button className="btn small" onClick={onBack} style={{ minHeight: 38 }}>
            ← Back
          </button>
        </div>
        <div className="display" style={{ fontSize: 26 }}>
          Islands &amp; Twists
        </div>
        <div className="muted" style={{ fontSize: 13, fontWeight: 600, marginTop: -6 }}>
          A new island every week. A new twist every day.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {cfgs.map((cfg) => {
            const info = BIOME_INFO[cfg.biome];
            const now = cfg.biome === thisWeek;
            return (
              <div key={cfg.biome} className="card" style={{ overflow: 'hidden', borderRadius: 18, borderColor: now ? 'rgba(46,230,197,.65)' : undefined }}>
                <div style={{ position: 'relative', height: 104 }}>
                  <IslandView cfg={cfg} zone={false} zoom={1.05} />
                  {now && (
                    <span className="chip teal" style={{ position: 'absolute', left: 8, top: 8, fontSize: 10.5, background: 'rgba(10,40,40,.85)' }}>
                      THIS WEEK
                    </span>
                  )}
                </div>
                <div style={{ padding: '8px 10px 10px' }}>
                  <div className="display" style={{ fontSize: 15 }}>
                    {info.emoji} {info.name}
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, fontWeight: 600, marginTop: 2 }}>
                    {info.blurb}
                  </div>
                </div>
              </div>
            );
          })}
          <div className="card col center" style={{ borderRadius: 18, alignItems: 'center', justifyContent: 'center', padding: 12, borderStyle: 'dashed' }}>
            <div style={{ fontSize: 26 }}>🏝</div>
            <div className="display" style={{ fontSize: 14, marginTop: 6 }}>
              Every island is new
            </div>
            <div className="muted" style={{ fontSize: 11.5, fontWeight: 600, marginTop: 2 }}>
              Each day's map, crates and storm are generated fresh
            </div>
          </div>
        </div>
        <div className="display" style={{ fontSize: 16, marginTop: 4 }}>
          Daily twists
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 7 }}>
          {TWISTS.map((t) => {
            const info = TWIST_INFO[t];
            const on = t === twistToday;
            return (
              <div key={t} style={{ padding: '8px 4px', borderRadius: 14, textAlign: 'center', background: on ? 'rgba(255,200,61,.14)' : 'rgba(255,255,255,.05)', border: `1px solid ${on ? 'rgba(255,200,61,.6)' : 'var(--line)'}` }}>
                <div className="muted" style={{ fontSize: 10, fontWeight: 800, letterSpacing: 1 }}>
                  {info.day.slice(0, 3).toUpperCase()}
                </div>
                <div style={{ fontSize: 20, margin: '2px 0' }}>{info.emoji}</div>
                <div className="display" style={{ fontSize: 11.5, lineHeight: 1.15 }}>
                  {info.name}
                </div>
              </div>
            );
          })}
        </div>
        <div className="card pad" style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.45 }}>
          <b>Today:</b> {TWIST_INFO[twistToday].emoji} {TWIST_INFO[twistToday].name}. {TWIST_INFO[twistToday].blurb}
        </div>
      </div>
    </div>
  );
};
