// Generated avatars for players without a Reddit avatar (and for menus).
import { hashStr } from '../../shared/rng';

export const AV_COLORS = ['#FF6B6B', '#FFB020', '#2EE6C5', '#5B8CFF', '#B26BFF', '#FF7AD9', '#38C172', '#FF8A3D', '#00B3FF', '#F25F5C', '#9BDE7E', '#FFD166'];

export const avatarShade = (hex: string, amt: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, v));
  const r = c((n >> 16) + amt);
  const g = c(((n >> 8) & 255) + amt);
  const b = c((n & 255) + amt);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
};

export const avatarParts = (name: string) => {
  const h = hashStr(name);
  return { c: AV_COLORS[h % AV_COLORS.length], c2: AV_COLORS[(h >>> 5) % AV_COLORS.length], v: (h >>> 9) % 4 };
};

/** Draws an avatar in a 40×40 box at the current transform. */
export const drawAvatar40 = (ctx: CanvasRenderingContext2D, name: string, ring: string, bot = false) => {
  const { c, c2, v } = avatarParts(name);
  const circle = (x: number, y: number, r: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  circle(20, 20, 19.5, ring);
  circle(20, 20, 17, avatarShade(c, 60));
  if (v === 1) {
    ctx.fillStyle = c;
    ctx.fill(new Path2D('M9.5 15 L11 5 L18 11 Z M30.5 15 L29 5 L22 11 Z'));
  }
  circle(20, 22, 13.5, c);
  if (v === 2) {
    ctx.fillStyle = c2;
    ctx.fill(new Path2D('M8.5 19 Q20 3 31.5 19 Z'));
    ctx.fillStyle = avatarShade(c2, -40);
    ctx.beginPath();
    ctx.roundRect(7.5, 16.5, 25, 5, 2.5);
    ctx.fill();
    circle(20, 6, 3, c2);
  }
  if (v === 3) {
    ctx.strokeStyle = '#2A2F45';
    ctx.lineWidth = 3;
    ctx.stroke(new Path2D('M8 22 Q8 8 20 8 Q32 8 32 22'));
    ctx.fillStyle = c2;
    ctx.beginPath();
    ctx.roundRect(5, 19, 6, 9, 3);
    ctx.roundRect(29, 19, 6, 9, 3);
    ctx.fill();
  }
  circle(15, 22, 3.3, '#fff');
  circle(25, 22, 3.3, '#fff');
  circle(15.8, 22.7, 1.7, '#1B1E2E');
  circle(25.8, 22.7, 1.7, '#1B1E2E');
  ctx.strokeStyle = '#1B1E2E';
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D(bot ? 'M16.5 28.5 L23.5 28.5' : 'M16.5 28 Q20 30.6 23.5 28'));
  if (bot) {
    ctx.strokeStyle = '#2A2F45';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(20, 8.5);
    ctx.lineTo(20, 3.5);
    ctx.stroke();
    circle(20, 3, 2, '#FFD23F');
  }
};

const spriteCache = new Map<string, HTMLCanvasElement>();
/** A cached avatar image, `px` CSS pixels wide, rendered at device resolution. */
export const avatarSprite = (name: string, px: number, ring: string, dpr: number, bot = false): HTMLCanvasElement => {
  const key = `${name}|${px}|${ring}|${dpr}|${bot ? 1 : 0}`;
  let c = spriteCache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    const size = Math.ceil(px * dpr);
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.scale(size / 40, size / 40);
      drawAvatar40(ctx, name, ring, bot);
    }
    spriteCache.set(key, c);
  }
  return c;
};

export const colorFor = (name: string): string => AV_COLORS[hashStr(name) % AV_COLORS.length];
