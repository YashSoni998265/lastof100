// Checks that a submitted result is believable. The match runs on the player's device, so the
// server can't replay it; instead the result has to fit the rules, the clock and the island.
import type { SubmitRequest } from './api';
import type { DayConfig } from './day';
import { paceAlive } from './match';
import { onLand } from './world';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Returns null if the run looks fine, or a short reason it was rejected. */
export const verifyRun = (cfg: DayConfig, r: SubmitRequest, elapsedMs: number): string | null => {
  if (!Number.isInteger(r.place) || r.place < 1 || r.place > 100) return 'place';
  if (r.won !== (r.place === 1)) return 'won';
  if (!Number.isInteger(r.kills) || r.kills < 0 || r.kills > 100 - r.place) return 'kills';
  if (!finite(r.survivedMs) || r.survivedMs < 0 || r.survivedMs > (cfg.endT + 95) * 1000) return 'time';
  // You can't survive longer than the time that passed since you dropped.
  if (r.survivedMs > elapsedMs + 4000) return 'clock';
  if (!finite(r.dmg) || r.dmg < 0 || r.dmg > 40_000) return 'dmg';
  if (r.kills > 0 && r.dmg < r.kills * 25) return 'dmg';
  const t = r.survivedMs / 1000;
  // Your placement has to fit how many could still be standing when you fell.
  const pace = paceAlive(cfg, t);
  if (!r.won && r.place < Math.floor(pace * 0.35) - 3) return 'pace';
  if (r.won && t < cfg.shrinks[2].t0) return 'pace';
  if (!Number.isInteger(r.killerTier) || r.killerTier < -1 || r.killerTier > 3) return 'data';
  if (r.killer !== null && (typeof r.killer !== 'string' || r.killer.length > 40)) return 'data';
  if (r.caughtBy !== null && (typeof r.caughtBy !== 'string' || r.caughtBy.length > 40)) return 'data';
  const w = cfg.world;
  const inside = (p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]) && onLand(w, p[0], p[1], 1.02);
  if (r.land !== null && !inside(r.land)) return 'land';
  if (r.trap !== null && !inside(r.trap)) return 'trap';
  // Your track, one point a second: no teleporting, no running faster than anyone can.
  const path = r.path;
  if (!Array.isArray(path) || path.length % 2 !== 0 || path.length > 2 * 420) return 'path';
  const n = path.length / 2;
  if (Math.abs(n - Math.floor(t)) > 4) return 'path';
  for (let i = 0; i < n; i++) {
    const x = path[i * 2];
    const y = path[i * 2 + 1];
    if (!finite(x) || !finite(y) || x < 0 || y < 0 || x > w.size || y > w.size) return 'path';
    if (i > 0) {
      const d = Math.hypot(x - path[i * 2 - 2], y - path[i * 2 - 1]);
      const inAir = i < cfg.plane.dur + 45;
      if (d > (inAir ? 70 : 13)) return 'speed';
    }
  }
  return null;
};
