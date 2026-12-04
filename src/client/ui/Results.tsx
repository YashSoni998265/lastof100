import type { MyRun } from '../../shared/api';
import { endLine, mmss, shareCard } from '../../shared/format';
import type { ResultState } from './App';
import { Avatar, Icon } from './common';
import { MissionList, XpGainCard } from './progress';

type Props = {
  res: ResultState;
  username: string;
  avatar: string | null;
  isToday: boolean;
  onRetry: () => void;
  onComment: () => void;
  onLeaderboard: () => void;
  onDropAgain: () => void;
  onPractice: () => void;
  onHome: () => void;
  onLocker: () => void;
  /** Your level and style name, for the share card. */
  me: { level: number; style: string } | null;
};

const NiceError: Record<string, string> = {
  token: 'This drop expired. Your next drop will count.',
  used: 'This drop was already saved.',
  expired: 'The island changed while you were playing, so this drop could not be ranked.',
  login: 'Log in to Reddit to save ranked drops.',
};

export const Results = ({ res, username, avatar, isToday, onRetry, onComment, onLeaderboard, onDropAgain, onPractice, onHome, onLocker, me }: Props) => {
  const r = res.result;
  // What this screen shows: the drop you just played, or your best one.
  const shown: MyRun | null =
    res.run ??
    (r
      ? { place: r.place, kills: r.kills, dmg: r.dmg, survivedMs: r.survivedMs, won: r.won, cause: r.cause, killer: r.killer, killerTier: r.killerTier, weapon: r.weapon, rank: 0, runs: 0, commented: false, trapSeat: 0, trapCatches: 0, caughtBy: r.caughtBy }
      : res.best);
  if (!shown) return null;
  const won = shown.won;
  const errText = res.error ? (NiceError[res.error] ?? (res.error.startsWith('invalid') ? 'This drop could not be verified, so it was not ranked.' : 'Could not save your result.')) : null;
  const ranked = res.mode === 'ranked';
  const best = res.best;
  const plantedTrap = !!r?.trap;

  return (
    <div className="screen" style={won ? { background: 'radial-gradient(90% 60% at 50% 20%, #5A3A08 0%, #2A1650 55%, #0B1026 100%)' } : undefined}>
      <div className="page">
        <div className="col" style={{ alignItems: 'center', textAlign: 'center', gap: 6, marginTop: 6 }}>
          {won ? (
            <>
              <Icon name="crown" size={56} color="#FFC83D" />
              <Avatar name={username || 'you'} size={92} ring="#FFC83D" url={avatar} />
              <div className="bigtitle goldtext" style={{ fontSize: 34, marginTop: 8 }}>
                LAST ONE STANDING
              </div>
              <div className="display" style={{ fontSize: 17, color: '#ffe9a8' }}>
                You beat all 99 bots
              </div>
            </>
          ) : (
            <>
              <span className="chip red display" style={{ fontSize: 12.5, letterSpacing: 0.5 }}>
                {endLine(shown)}
              </span>
              <div className="bigtitle gradtext" style={{ fontSize: 96 }}>
                #{shown.place}
              </div>
              <div className="display" style={{ fontSize: 19, color: '#D9D4FF' }}>
                of 100
              </div>
            </>
          )}
          <div className="row gap6" style={{ flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
            {!ranked && <span className="chip">Practice · not ranked</span>}
            {ranked && res.improved && <span className="chip gold">★ New best today</span>}
            {ranked && shown.runs > 0 && (
              <span className="chip">
                #{shown.rank} of {shown.runs.toLocaleString()} drops today
              </span>
            )}
          </div>
        </div>

        {res.saving && (
          <div className="card pad row gap10" style={{ justifyContent: 'center' }}>
            <div className="spin" />
            <span style={{ fontWeight: 700 }}>{ranked ? 'Checking and saving your drop…' : 'Counting your missions…'}</span>
          </div>
        )}
        {errText && (
          <div className="card pad col gap8" style={{ borderColor: 'rgba(255,90,106,.6)' }}>
            <span style={{ fontWeight: 700 }}>{errText}</span>
            {res.error === 'network' && (
              <button className="btn small" onClick={onRetry}>
                Try again
              </button>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="stat">
            <div className="v">☠ {shown.kills}</div>
            <div className="k">Kills</div>
          </div>
          <div className="stat">
            <div className="v">{shown.dmg}</div>
            <div className="k">Damage dealt</div>
          </div>
          <div className="stat">
            <div className="v">{mmss(shown.survivedMs)}</div>
            <div className="k">Survived</div>
          </div>
          <div className="stat">
            <div className="v">{100 - shown.place}</div>
            <div className="k">Bots outlasted</div>
          </div>
        </div>

        {res.gain && <XpGainCard gain={res.gain} onLocker={onLocker} />}
        {res.missions && res.missions.length > 0 && (
          <div className="card pad col gap8">
            <div className="section-title">🎯 TODAY'S MISSIONS · {res.missions.filter((m) => m.done).length}/3</div>
            <MissionList missions={res.missions} />
          </div>
        )}

        {ranked && plantedTrap && res.run && (
          <div className="card pad row gap10" style={{ borderColor: 'rgba(255,176,32,.5)' }}>
            <Icon name="trap" size={30} color="#ffb020" />
            <div className="grow" style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>
              {res.run.trapSeat > 0 ? (
                <>
                  Your trap is <b>Founder trap #{res.run.trapSeat}</b>. It is now hidden on today's island for every other player.
                  {res.run.trapCatches > 0 && (
                    <>
                      {' '}
                      It has caught <b style={{ color: '#ffd23f' }}>{res.run.trapCatches}</b> so far!
                    </>
                  )}
                </>
              ) : (
                <>All 60 Founder trap seats were already taken today. Drop earlier tomorrow to claim one!</>
              )}
            </div>
          </div>
        )}
        {shown.caughtBy && (
          <div className="card pad" style={{ fontSize: 13, fontWeight: 600 }}>
            🪤 You stepped in <b>u/{shown.caughtBy}</b>'s trap. Plant yours to get revenge on everyone else.
          </div>
        )}

        {res.streak && ranked && (
          <div className="card pad row between">
            <div className="display" style={{ fontSize: 16 }}>
              🔥 {res.streak.cur}-day streak
            </div>
            <span className="chip">❄ {res.streak.freezes} freeze{res.streak.freezes === 1 ? '' : 's'}</span>
          </div>
        )}

        {ranked && best && (
          <>
            <div>
              <div className="section-title" style={{ margin: '0 0 6px 4px' }}>
                YOUR BEST TODAY · SHARE CARD
              </div>
              <div className="sharecard">{shareCard(res.day, best, me ?? undefined)}</div>
            </div>
            <button className="btn primary" onClick={onComment} disabled={best.commented || res.commenting || res.saving}>
              {best.commented ? '✓ Posted to the results thread' : res.commenting ? 'Posting…' : '💬 Comment my result'}
            </button>
          </>
        )}
        {isToday && res.dropsLeft > 0 && (
          <button className="btn gold tall" onClick={onDropAgain} disabled={res.saving}>
            <span style={{ fontSize: 19 }}>🪂 DROP AGAIN</span>
            <span className="sub">
              {res.dropsLeft} ranked drop{res.dropsLeft === 1 ? '' : 's'} left today · your best counts
            </span>
          </button>
        )}
        <div className="row gap10">
          <button className="btn small grow" onClick={onLeaderboard}>
            🏆 Leaderboard
          </button>
          <button className="btn small grow" onClick={onPractice}>
            🎯 Practice
          </button>
        </div>
        <button className="btn small" onClick={onHome}>
          Home
        </button>
      </div>
    </div>
  );
};
