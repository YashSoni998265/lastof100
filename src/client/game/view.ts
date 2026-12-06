// What the engine needs from a way of drawing the match: the classic top-down map (render.ts), or 3D
// behind your shoulder (three/view3d.ts). The game itself is the same either way.
import type { Flag } from '../../shared/api';
import type { Agent, MatchEvent } from '../../shared/match';
import type { NadeKind } from '../../shared/weapons';
import type { Outfit } from './art';
import type { Surface } from './audio';

export type Pointer = { active: boolean; ox: number; oy: number; x: number; y: number };

/** The movement joystick: full speed this many pixels from where your thumb landed. */
export const STICK_R = 64;

export type Overlay = {
  joystick: Pointer;
  /** Directions (radians) you were hit from, with times. */
  hits: { ang: number; t: number }[];
  hitMarker: { t: number; kill: boolean };
  flash: number;
};

export type View = {
  /** True for the 3D view: movement and aim follow the camera. */
  readonly tpp: boolean;
  /** You're dragging to look around right now (the camera won't steer itself). */
  looking: boolean;
  /** You're moving yourself right now (stick, keys or auto-run): the 3D camera won't swing after you. */
  steering: boolean;
  marker: { x: number; y: number } | null;
  heat: number[];
  onStep: ((q: Agent, surface: Surface, dist: number) => void) | null;
  you: Outfit;
  flags: { f: Flag; o: Outfit }[];
  statue: { x: number; y: number; u: string; kills: number; no: number; o: Outfit } | null;
  coach: { x: number; y: number; label: string } | null;
  glowLoot: number;
  nadeAim: { x: number; y: number; kind: NadeKind } | null;
  focus: number;
  victoryAt: number | null;
  tension: number;
  shakeOn: boolean;
  readonly overviewImage: HTMLCanvasElement;
  setLow(low: boolean): void;
  resize(): void;
  snap(): void;
  celebrate(now: number): void;
  addShake(k: number): void;
  prewarm(x: number, y: number, radius: number, max: number): void;
  frame(a: number, now: number, ov: Overlay): void;
  onEvent(e: MatchEvent): void;
  toWorld(sx: number, sy: number): [number, number];
  toScreen(x: number, y: number): [number, number];
  /** Which way the camera faces (world radians). */
  yaw(): number;
  /** Turns the camera by a drag of (dx, dy) screen pixels. */
  turn(dx: number, dy: number): void;
  /** Swings the camera towards a world direction (aim help), at most `rate` radians a second. */
  assist(ang: number, dt: number, rate: number): void;
  destroy(): void;
};
