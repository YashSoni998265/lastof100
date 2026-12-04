import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { type DayConfig, zoneAt } from '../../shared/day';
import { hashStr } from '../../shared/rng';
import { ICON_PATHS, type IconName, islandPicture } from '../game/art';
import { AV_COLORS, avatarShade } from '../game/avatar';

export const Logo = ({ small = false }: { small?: boolean }) => (
  <div className={`logo${small ? ' small' : ''}`}>
    <span className="word">LAST OF</span>
    <span className="ring">100</span>
  </div>
);

/** A player's avatar: their Reddit avatar if we have one, otherwise a generated one. */
export const Avatar = ({ name, size = 32, ring = '#fff', url = null }: { name: string; size?: number; ring?: string; url?: string | null }) => {
  const [broken, setBroken] = useState(false);
  if (url && !broken) {
    return (
      <span style={{ width: size, height: size, borderRadius: '50%', background: ring, padding: 2, display: 'inline-block', flex: 'none' }}>
        <img src={url} alt="" width={size - 4} height={size - 4} onError={() => setBroken(true)} style={{ borderRadius: '50%', background: '#2a2f45', objectFit: 'cover', width: size - 4, height: size - 4 }} />
      </span>
    );
  }
  const h = hashStr(name);
  const c = AV_COLORS[h % AV_COLORS.length];
  const c2 = AV_COLORS[(h >>> 5) % AV_COLORS.length];
  const v = (h >>> 9) % 4;
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} style={{ flex: 'none' }}>
      <circle cx="20" cy="20" r="19.5" fill={ring} />
      <circle cx="20" cy="20" r="17" fill={avatarShade(c, 60)} />
      {v === 1 && <path d="M9.5 15 L11 5 L18 11 Z M30.5 15 L29 5 L22 11 Z" fill={c} />}
      <circle cx="20" cy="22" r="13.5" fill={c} />
      {v === 2 && (
        <>
          <path d="M8.5 19 Q20 3 31.5 19 Z" fill={c2} />
          <rect x="7.5" y="16.5" width="25" height="5" rx="2.5" fill={avatarShade(c2, -40)} />
          <circle cx="20" cy="6" r="3" fill={c2} />
        </>
      )}
      {v === 3 && (
        <>
          <path d="M8 22 Q8 8 20 8 Q32 8 32 22" fill="none" stroke="#2A2F45" strokeWidth="3" />
          <rect x="5" y="19" width="6" height="9" rx="3" fill={c2} />
          <rect x="29" y="19" width="6" height="9" rx="3" fill={c2} />
        </>
      )}
      <circle cx="15" cy="22" r="3.3" fill="#fff" />
      <circle cx="25" cy="22" r="3.3" fill="#fff" />
      <circle cx="15.8" cy="22.7" r="1.7" fill="#1B1E2E" />
      <circle cx="25.8" cy="22.7" r="1.7" fill="#1B1E2E" />
      <path d="M16.5 28 Q20 30.6 23.5 28" stroke="#1B1E2E" strokeWidth="1.7" fill="none" strokeLinecap="round" />
    </svg>
  );
};

export const Icon = ({ name, size = 22, color = 'currentColor', style }: { name: IconName; size?: number; color?: string; style?: CSSProperties }) => {
  const stroke = name === 'swap' || name === 'target';
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} style={{ display: 'block', flex: 'none', ...style }} aria-hidden="true">
      {stroke ? <path d={ICON_PATHS[name]} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /> : <path d={ICON_PATHS[name]} fill={color} fillRule="evenodd" />}
    </svg>
  );
};

/** Renders a picture of the day's island into a canvas that fills its parent. */
export const IslandView = ({ cfg, zoom = 1, zone = true, t = 30, className, style }: { cfg: DayConfig; zoom?: number; zone?: boolean; t?: number; className?: string; style?: CSSProperties }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(1, r.width);
      const H = Math.max(1, r.height);
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const w = cfg.world;
      const pic = islandPicture(w, cfg.biome, W * dpr > 600 ? 1024 : 640);
      const span = w.base * 2.5 * zoom;
      const s = Math.max(W, H) / span;
      const ox = W / 2 - w.cx * s;
      const oy = H / 2 - w.cy * s;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#1b4a63';
      ctx.fillRect(0, 0, W, H);
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
      ctx.drawImage(pic, 0, 0, w.size, w.size);
      if (zone) {
        const z = zoneAt(cfg, t);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const zx = z.x * s + ox;
        const zy = z.y * s + oy;
        const zr = z.r * s;
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.arc(zx, zy, zr, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(70,40,150,0.45)';
        ctx.fill('evenodd');
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(zx, zy, zr, 0, Math.PI * 2);
        ctx.stroke();
      }
    };
    draw();
    const ro = new ResizeObserver(() => draw());
    ro.observe(c);
    return () => ro.disconnect();
  }, [cfg, zoom, zone, t]);
  return <canvas ref={ref} className={className} style={{ display: 'block', width: '100%', height: '100%', ...style }} />;
};

export const useCountdown = (endsAt: number): string => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.max(0, endsAt - now);
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const userLabel = (u: string): string => `u/${u}`;

export const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
