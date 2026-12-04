// Your style: pick an outfit, a hat and a parachute. More unlock as you level up.
import { useState } from 'react';
import { CHUTES, HATS, type Owner, SUITS, type Style, type Unlock, isUnlocked, parseStyle, styleCode, styleName } from '../../shared/progress';
import { LevelBar, StylePreview } from './progress';

type Tab = 'suit' | 'hat' | 'chute';
const TABS: Tab[] = ['suit', 'hat', 'chute'];

type Props = {
  code: string;
  xp: number;
  owner: Owner;
  /** Saves a style code; resolves false if the server said no. */
  onSave: (code: string) => Promise<boolean>;
  onBack: () => void;
};

export const Locker = ({ code, xp, owner, onSave, onBack }: Props) => {
  const [style, setStyle] = useState<Style>(() => parseStyle(code));
  const [tab, setTab] = useState<Tab>(() => {
    // Test hook: ?tab=hat or ?tab=chute.
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'hat' || t === 'chute' ? t : 'suit';
  });
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const pick = (next: Style) => {
    const prev = style;
    setStyle(next);
    setSaving(true);
    setNote(null);
    void onSave(styleCode(next))
      .then((ok) => {
        if (!ok) {
          setStyle(prev);
          setNote('Could not save that. Try again.');
        }
      })
      .catch(() => {
        setStyle(prev);
        setNote('Could not save that. Check your connection.');
      })
      .finally(() => setSaving(false));
  };

  const items: { id: string; name: string; unlock: Unlock; preview: Style; kind: 'soldier' | 'chute' | 'head' }[] =
    tab === 'suit'
      ? SUITS.map((s) => ({ id: s.id, name: s.name, unlock: s.unlock, preview: { ...style, suit: s.id }, kind: 'soldier' }))
      : tab === 'hat'
        ? HATS.map((h) => ({ id: h.id, name: h.name, unlock: h.unlock, preview: { ...style, hat: h.id }, kind: 'head' }))
        : CHUTES.map((c) => ({ id: c.id, name: c.name, unlock: c.unlock, preview: { ...style, chute: c.id }, kind: 'chute' }));
  const current = tab === 'suit' ? style.suit : tab === 'hat' ? style.hat : style.chute;

  return (
    <div className="screen">
      <div className="page">
        <div className="row between">
          <button className="btn small" onClick={onBack} style={{ minHeight: 38 }}>
            ← Back
          </button>
          <span className="chip">{saving ? 'Saving…' : '✓ Saved'}</span>
        </div>
        <div className="display" style={{ fontSize: 24 }}>
          Your style
        </div>
        <div className="card pad locker-hero">
          <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
            <StylePreview style={style} kind="soldier" size={150} spin walk />
            <StylePreview style={style} kind="chute" size={150} />
          </div>
          <div className="center display" style={{ fontSize: 20, marginTop: 4 }}>
            {styleName(style)}
          </div>
          <div className="center muted" style={{ fontSize: 12.5, fontWeight: 700 }}>
            Shown in every drop, on the leaderboard, on your flag and on your result card.
          </div>
          <div style={{ marginTop: 10 }}>
            <LevelBar xp={xp} />
          </div>
        </div>
        {note && <div className="card pad" style={{ borderColor: 'rgba(255,90,106,.6)', fontWeight: 700 }}>{note}</div>}
        <div className="row gap6 tabs">
          {TABS.map((t) => (
            <button key={t} className={`btn small grow${tab === t ? ' primary' : ''}`} onClick={() => setTab(t)}>
              {t === 'suit' ? '🧥 Outfit' : t === 'hat' ? '🪖 Hat' : '🪂 Parachute'}
            </button>
          ))}
        </div>
        <div className="lockergrid">
          {items.map((it) => {
            const open = isUnlocked(it.unlock, owner);
            const on = it.id === current;
            return (
              <button
                key={it.id}
                className={`lockitem${on ? ' on' : ''}${open ? '' : ' locked'}`}
                disabled={!open || saving}
                onClick={() => {
                  if (!open || on) return;
                  pick(it.preview);
                }}
              >
                <StylePreview style={it.preview} kind={it.kind} size={78} />
                <span className="nm">{it.name}</span>
                <span className="lk">{on ? '✓ Wearing' : open ? 'Tap to wear' : `🔒 ${it.unlock.crown ? 'Win a crown' : it.unlock.boot ? 'Finish boot camp' : `Level ${it.unlock.level}`}`}</span>
              </button>
            );
          })}
        </div>
        <div className="center muted" style={{ fontSize: 12.5, fontWeight: 600 }}>
          Earn XP from ranked drops and daily missions to unlock more.
        </div>
      </div>
    </div>
  );
};
