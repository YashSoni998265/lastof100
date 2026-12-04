// UI for levels, missions and styles: the level bar, today's missions, style previews and XP cards.
import { useEffect, useRef } from 'react';
import type { XpGain } from '../../shared/api';
import { type MissionState, type Style, levelInfo, levelOf, missionProgressText, parseStyle, unlocksAt } from '../../shared/progress';
import { drawBust, drawJumper, drawSoldier, outfitFor } from '../game/art';

export const LevelChip = ({ xp, onClick }: { xp: number; onClick?: () => void }) => (
  <button className="pill lvchip" style={{ pointerEvents: 'auto' }} onClick={onClick} aria-label="Your level and style">
    Lv {levelOf(xp)}
  </button>
);

export const LevelBar = ({ xp, compact = false }: { xp: number; compact?: boolean }) => {
  const li = levelInfo(xp);
  return (
    <div className="lvbar">
      <span className="lv display">Lv {li.level}</span>
      <div className="bar grow" style={{ height: compact ? 8 : 10 }}>
        <i style={{ width: `${Math.round((li.into / li.need) * 100)}%`, background: 'linear-gradient(90deg,#8b5cf6,#ff5ec4)' }} />
      </div>
      <span className="xp">
        {li.into}/{li.need} XP
      </span>
    </div>
  );
};

export const MissionList = ({ missions }: { missions: MissionState[] }) => (
  <div className="col gap6">
    {missions.map((m) => (
      <div className={`mission${m.done ? ' done' : ''}`} key={m.id}>
        <span className="tick">{m.done ? '✓' : ''}</span>
        <div className="grow">
          <div className="mt">{m.text}</div>
          {!m.done && m.show !== 'check' && (
            <div className="bar" style={{ height: 5, marginTop: 4 }}>
              <i style={{ width: `${Math.round((m.progress / m.goal) * 100)}%`, background: 'linear-gradient(90deg,#2ee6c5,#5dff8a)' }} />
            </div>
          )}
        </div>
        <div className="col" style={{ alignItems: 'flex-end' }}>
          <span className="mx">+{m.xp} XP</span>
          <span className="mp">{missionProgressText(m)}</span>
        </div>
      </div>
    ))}
  </div>
);

/** What a drop earned, with a level-up (and what it unlocked) if there was one. */
export const XpGainCard = ({ gain, onLocker }: { gain: XpGain; onLocker?: () => void }) => {
  const total = gain.after - gain.before;
  const l0 = levelOf(gain.before);
  const l1 = levelOf(gain.after);
  const unlocked: string[] = [];
  for (let L = l0 + 1; L <= l1; L++) unlocked.push(...unlocksAt(L));
  if (gain.boot > 0) unlocked.push('Recruit beret');
  return (
    <div className="card pad col gap8 xpcard">
      <div className="row between">
        <span className="display" style={{ fontSize: 22, color: '#d8c8ff' }}>
          +{total} XP
        </span>
        {l1 > l0 && <span className="chip gold">⬆ Level {l1}!</span>}
      </div>
      <div className="col gap4" style={{ fontSize: 13, fontWeight: 700 }}>
        {gain.drop > 0 && (
          <div className="row between">
            <span className="muted">Drop</span>
            <span>+{gain.drop}</span>
          </div>
        )}
        {gain.boot > 0 && (
          <div className="row between">
            <span className="muted">Boot camp</span>
            <span>+{gain.boot}</span>
          </div>
        )}
        {gain.missions.map((m) => (
          <div className="row between" key={m.text}>
            <span style={{ color: '#8ff0b0' }}>✅ {m.text}</span>
            <span>+{m.xp}</span>
          </div>
        ))}
        {total === 0 && <span className="muted">Missions and ranked drops earn XP.</span>}
      </div>
      <LevelBar xp={gain.after} compact />
      {unlocked.length > 0 && (
        <div className="row gap8 between" style={{ alignItems: 'center' }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: '#ffd96b' }}>🎁 Unlocked: {unlocked.join(', ')}</span>
          {onLocker && (
            <button className="btn small gold" style={{ minHeight: 38, flex: 'none' }} onClick={onLocker}>
              Try it on
            </button>
          )}
        </div>
      )}
    </div>
  );
};

/** A soldier (top-down) or a parachute, drawn in a style. `spin` turns the soldier slowly. */
export const StylePreview = ({ style, kind, size, spin = false, walk = false }: { style: Style; kind: 'soldier' | 'chute' | 'head'; size: number; spin?: boolean; walk?: boolean }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(size * dpr);
    c.height = Math.round(size * dpr);
    const o = outfitFor(style);
    let raf = 0;
    const t0 = performance.now();
    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      if (kind === 'chute') {
        const k = (size * dpr) / 10.5;
        ctx.setTransform(k, 0, 0, k, (size * dpr) / 2, (size * dpr) / 2 + k * 1.2);
        drawJumper(ctx, 0, 0, -Math.PI / 2, o, true, 4.2, 18, t, 1, 3);
      } else if (kind === 'head') {
        // Shoulders and head, big, so hats are easy to see.
        const k = (size * dpr) / 1.25;
        ctx.setTransform(k, 0, 0, k, (size * dpr) / 2, (size * dpr) / 2 + k * 0.08);
        ctx.rotate(-Math.PI / 2);
        drawBust(ctx, o);
      } else {
        const zoom = 6.2;
        const k = (size * dpr) / zoom;
        ctx.setTransform(k, 0, 0, k, (size * dpr) / 2, (size * dpr) / 2 + k * 1.0);
        const ang = spin ? -Math.PI / 2 + Math.sin(t * 0.8) * 0.9 : -Math.PI / 2;
        drawSoldier(ctx, 0, 0, ang, o, 'rifle', false, 0, { walk: walk ? t * 9 : 0, move: walk ? 0.7 : 0, moveAng: ang, kick: 0, t });
      }
      if (spin || walk || kind === 'chute') raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [style, kind, size, spin, walk]);
  return <canvas ref={ref} style={{ width: size, height: size, display: 'block' }} />;
};

/** A small soldier for leaderboards, drawn from a style code. */
export const StyleBadge = ({ code, size = 30 }: { code: string; size?: number }) => <StylePreview style={parseStyle(code)} kind="head" size={size} />;
