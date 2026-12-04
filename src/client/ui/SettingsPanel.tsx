import type { ReactNode } from 'react';
import { audio } from '../game/audio';
import { type Quality, settings, supports3D, useSettings } from '../settings';

const Toggle = ({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode }) => (
  <button
    className="setrow"
    role="switch"
    aria-checked={on}
    onClick={() => {
      audio.unlock();
      audio.click();
      onChange(!on);
    }}
  >
    <div className="grow" style={{ textAlign: 'left' }}>
      <div className="setlabel">{label}</div>
      {hint && <div className="sethint">{hint}</div>}
    </div>
    <span className={`switch${on ? ' on' : ''}`}>
      <i />
    </span>
  </button>
);

const Slider = ({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) => (
  <label className="setrow">
    <div className="setlabel" style={{ width: 110, flex: 'none' }}>
      {label}
    </div>
    <input className="grow range" type="range" min={0} max={100} step={5} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    <span className="display" style={{ width: 36, textAlign: 'right', fontSize: 13 }}>
      {value}
    </span>
  </label>
);

const QUALITY: { v: Quality; label: string }[] = [
  { v: 'auto', label: 'Auto' },
  { v: 'low', label: 'Smooth' },
  { v: 'high', label: 'Sharp' },
];

/** All the comfort settings. Used as its own screen and inside the pause menu. */
export const SettingsPanel = ({ onDone }: { onDone: () => void }) => {
  const s = useSettings();
  return (
    <div className="col gap8">
      <div className="display" style={{ fontSize: 24 }}>
        Settings
      </div>
      <div className="card setcard">
        <Toggle on={s.simple} onChange={(v) => settings.set({ simple: v })} label="Simple mode" hint="Shoots when an enemy is in range, picks a quiet landing spot, jumps for you, heals when it's safe and takes better guns. Great for new and younger players." />
        <Toggle on={s.leftHanded} onChange={(v) => settings.set({ leftHanded: v })} label="Left-handed controls" hint="FIRE and the action buttons move to the left side." />
        <Toggle on={s.bigText} onChange={(v) => settings.set({ bigText: v })} label="Bigger text and buttons" />
        <Toggle on={s.vibration} onChange={(v) => settings.set({ vibration: v })} label="Vibration" hint="On phones that support it." />
        <Toggle on={s.shake} onChange={(v) => settings.set({ shake: v })} label="Camera shake" hint="Turn off if motion bothers you." />
      </div>
      <div className="card setcard">
        <div className="setrow" style={{ cursor: 'default' }}>
          <div className="grow">
            <div className="setlabel">Camera</div>
            <div className="sethint">{supports3D() ? '3D puts the camera behind your shoulder: drag the right side of the screen to look around. Starts with your next drop.' : 'This device can’t show the 3D view.'}</div>
          </div>
        </div>
        <div className="seg">
          <button className={s.view === 'top' ? 'on' : ''} onClick={() => settings.set({ view: 'top' })}>
            🗺 Top-down
          </button>
          <button className={s.view === 'tpp' ? 'on' : ''} disabled={!supports3D()} onClick={() => settings.set({ view: 'tpp' })}>
            🎥 3D behind you
          </button>
        </div>
      </div>
      <div className="card setcard">
        <Slider value={s.sfx} onChange={(v) => settings.set({ sfx: v })} label="Sound effects" />
        <Slider value={s.music} onChange={(v) => settings.set({ music: v })} label="Music" />
      </div>
      <div className="card setcard">
        <div className="setrow" style={{ cursor: 'default' }}>
          <div className="grow">
            <div className="setlabel">Graphics</div>
            <div className="sethint">Smooth runs better on older phones. Auto switches by itself if the game slows down.</div>
          </div>
        </div>
        <div className="seg">
          {QUALITY.map((q) => (
            <button key={q.v} className={s.quality === q.v ? 'on' : ''} onClick={() => settings.set({ quality: q.v })}>
              {q.label}
            </button>
          ))}
        </div>
      </div>
      <button className="btn primary" onClick={onDone}>
        Done
      </button>
    </div>
  );
};
