// Text shared by the game UI, share cards and Reddit comments.
import type { MyRun } from './api';
import { BIOME_INFO, TWIST_INFO, biomeFor, islandNo, twistFor } from './day';
import { WEAPONS } from './weapons';

export const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const ordinal = (n: number): string => {
  const s = n % 100;
  if (s >= 11 && s <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
};

export const postTitle = (day: number): string => {
  const b = BIOME_INFO[biomeFor(day)];
  const t = TWIST_INFO[twistFor(day)];
  return `Last of 100 #${islandNo(day)} · ${b.name} — ${t.name} ${t.day} ${t.emoji}`;
};

/** How a run ended, in a few words. Names are written without "u/" so nobody gets pinged. */
export const endLine = (r: Pick<MyRun, 'won' | 'cause' | 'killer' | 'killerTier' | 'weapon' | 'caughtBy'>): string => {
  if (r.won) return 'Last one standing';
  if (r.cause === 'storm') return 'Lost to the storm';
  if (r.cause === 'lightning') return 'Struck by lightning';
  if (r.cause === 'trap') return r.caughtBy ? `Caught in ${r.caughtBy}'s trap` : 'Caught in a bear trap';
  if (r.cause === 'quit') return 'Left the drop';
  if (r.killer) return `Taken out by ${r.killerTier === 3 ? '★ ' : ''}${r.killer}${r.weapon ? ` (${WEAPONS[r.weapon].name})` : ''}`;
  return 'Eliminated';
};

/** Spoiler-free result card for the comments. `me` adds your level and style name. */
export const shareCard = (day: number, run: MyRun, me?: { level: number; style: string }): string => {
  const b = BIOME_INFO[biomeFor(day)];
  const k = `${run.kills} kill${run.kills === 1 ? '' : 's'}`;
  const lines = [`LAST OF 100 #${islandNo(day)} · ${b.name} 🪂`];
  if (run.won) lines.push(`👑 Last one standing · ☠ ${k} · ⏱ ${mmss(run.survivedMs)}`);
  else lines.push(`🏅 #${run.place} of 100 · ☠ ${k} · ⏱ ${mmss(run.survivedMs)}`);
  if (!run.won) lines.push(endLine(run));
  if (run.trapSeat > 0) lines.push(`🪤 Founder trap #${run.trapSeat}${run.trapCatches > 0 ? ` · caught ${run.trapCatches}` : ''}`);
  if (me) lines.push(`🎖 Lv ${me.level} · ${me.style}`);
  return lines.join('\n');
};
