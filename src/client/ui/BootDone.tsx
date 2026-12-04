// Boot camp finished: what you earned, and where to go next.
import type { XpGain } from '../../shared/api';
import { parseStyle } from '../../shared/progress';
import { LevelBar, StylePreview, XpGainCard } from './progress';

type Props = {
  gain: XpGain | null;
  saved: boolean;
  loggedIn: boolean;
  xp: number;
  style: string;
  isToday: boolean;
  onRanked: () => void;
  onPractice: () => void;
  onLocker: () => void;
  onHome: () => void;
};

export const BootDone = ({ gain, saved, loggedIn, xp, style, isToday, onRanked, onPractice, onLocker, onHome }: Props) => (
  <div className="screen" style={{ background: 'radial-gradient(90% 60% at 50% 18%, #1f5a34 0%, #1c2a52 60%, #0B1026 100%)' }}>
    <div className="page">
      <div className="col" style={{ alignItems: 'center', textAlign: 'center', gap: 6, marginTop: 10 }}>
        <div style={{ fontSize: 60, lineHeight: 1 }}>🎖</div>
        <div className="bigtitle goldtext" style={{ fontSize: 34 }}>
          BOOT CAMP
          <br />
          COMPLETE
        </div>
        <div className="display" style={{ fontSize: 16, color: '#d6ffe2' }}>
          You know the basics. Now go and be the last one standing.
        </div>
      </div>
      {gain ? (
        <XpGainCard gain={gain} onLocker={onLocker} />
      ) : (
        <div className="card pad col gap8">
          {loggedIn ? saved ? <span style={{ fontWeight: 700 }}>You already finished boot camp before. Welcome back!</span> : <span style={{ fontWeight: 700 }}>Saving your reward…</span> : <span style={{ fontWeight: 700 }}>Log in to Reddit to keep your XP and the Recruit beret.</span>}
          <LevelBar xp={xp} compact />
        </div>
      )}
      <div className="card pad row gap10">
        <StylePreview style={{ ...parseStyle(style), hat: 'beret' }} kind="head" size={64} />
        <div className="grow" style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.4 }}>
          <b style={{ color: '#ffd96b' }}>Recruit beret</b> unlocked. Pick it (and more as you level up) in <b>Your style</b>.
        </div>
      </div>
      {isToday && (
        <button className="btn primary tall" onClick={onRanked}>
          <span style={{ fontSize: 21 }}>🪂 DROP IN · RANKED</span>
          <span className="sub">You vs 99 trained bots · your best drop counts</span>
        </button>
      )}
      <button className="btn tall" style={{ minHeight: 58 }} onClick={onPractice}>
        <span style={{ fontSize: 16 }}>🎯 PRACTICE</span>
        <span className="sub">Softer bots · not ranked · counts for missions</span>
      </button>
      <div className="row gap10">
        <button className="btn small grow" onClick={onLocker}>
          🎨 Your style
        </button>
        <button className="btn small grow" onClick={onHome}>
          Home
        </button>
      </div>
    </div>
  </div>
);
