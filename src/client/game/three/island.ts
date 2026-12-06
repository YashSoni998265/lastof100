// The island in 3D, built from the same daily world as the top-down view: ground (with sharp close-up
// tiles around you), sea, buildings with roofs and windows, trees, bushes, rocks and soft shadows.
import * as THREE from 'three';
import type { Biome } from '../../../shared/day';
import { mulberry32 } from '../../../shared/rng';
import type { Building, World } from '../../../shared/world';
import { PAL, type Palette, SUN, groundPicture, makeCanvas, paintGround, shade } from '../art';
import { Decals, rgbaOf } from './gl';

export const CHUNK = 64;

const WALLS: Record<Biome, string[]> = {
  pine: ['#d8d0c2', '#b89a78', '#cfc6b4', '#a98f73'],
  dune: ['#e6d2ab', '#d9c093', '#efe0c0', '#cdb084'],
  frost: ['#d4cdc2', '#a99481', '#c9c4bb', '#8f8173'],
  ember: ['#6e645b', '#5d554e', '#7a6f63', '#54504b'],
  marsh: ['#b3aa8e', '#8f8064', '#a59c80', '#7f7458'],
};

/** A repeating wall texture: plaster with a window in the middle of each 3 m tile. */
const wallTexture = (): THREE.CanvasTexture => {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);
  // Faint plaster texture.
  const R = mulberry32(7);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(0,0,0,${R() * 0.05})`;
    ctx.fillRect(R() * 128, R() * 128, 2, 2);
  }
  ctx.fillStyle = '#e9e4da';
  ctx.fillRect(38, 34, 52, 50);
  ctx.fillStyle = '#3b4a57';
  ctx.fillRect(42, 38, 44, 42);
  ctx.fillStyle = 'rgba(190,215,235,0.35)';
  ctx.fillRect(44, 40, 18, 18);
  ctx.fillStyle = '#e9e4da';
  ctx.fillRect(62, 38, 4, 42);
  ctx.fillRect(42, 57, 44, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

type Geo = { pos: number[]; nrm: number[]; col: number[]; uv: number[] };
const newGeo = (): Geo => ({ pos: [], nrm: [], col: [], uv: [] });

/** Adds a quad (a, b, c, d counter-clockwise seen from the front) with a flat normal. */
const quadTo = (g: Geo, a: number[], b: number[], c: number[], d: number[], col: THREE.Color, uv: number[]): void => {
  const ab = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const ad = new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
  const n = new THREE.Vector3().crossVectors(ab, ad).normalize();
  const pts = [a, b, c, a, c, d];
  const idx = [0, 1, 2, 0, 2, 3];
  for (let k = 0; k < 6; k++) {
    const p = pts[k];
    const i = idx[k];
    g.pos.push(p[0], p[1], p[2]);
    g.nrm.push(n.x, n.y, n.z);
    g.col.push(col.r, col.g, col.b);
    g.uv.push(uv[i * 2], uv[i * 2 + 1]);
  }
};

const triTo = (g: Geo, a: number[], b: number[], c: number[], col: THREE.Color, uvAt: number): void => {
  const ab = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const ac = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const n = new THREE.Vector3().crossVectors(ab, ac).normalize();
  for (const p of [a, b, c]) {
    g.pos.push(p[0], p[1], p[2]);
    g.nrm.push(n.x, n.y, n.z);
    g.col.push(col.r, col.g, col.b);
    g.uv.push(uvAt, uvAt);
  }
};

const toBuffer = (g: Geo): THREE.BufferGeometry => {
  const b = new THREE.BufferGeometry();
  b.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
  b.setAttribute('normal', new THREE.Float32BufferAttribute(g.nrm, 3));
  b.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3));
  b.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
  return b;
};

const roofColor = (b: Building, pal: Palette): string => {
  if (pal.snowRoofs) return '#eef2f5';
  let base = pal.roofs[b.roof % pal.roofs.length];
  if (b.kind === 'warehouse') base = pal.flatRoofs ? '#b9ab90' : '#868c92';
  if (b.kind === 'barn' && !pal.flatRoofs) base = '#8e3b2f';
  if (b.kind === 'tower') base = '#8f8c86';
  if (b.kind === 'shed') base = shade(base, -0.12);
  return base;
};

const wallColor = (b: Building, biome: Biome): string => {
  if (b.kind === 'warehouse') return '#9aa1a6';
  if (b.kind === 'barn') return '#8e3b2f';
  if (b.kind === 'tower') return '#8f8c86';
  const set = WALLS[biome];
  return set[b.roof % set.length];
};

/** All buildings in one mesh: walls (with windows on houses and towers) and roofs. */
const buildingsMesh = (w: World, pal: Palette, biome: Biome, tex: THREE.Texture): THREE.Mesh => {
  const walls = newGeo();
  const roofs = newGeo();
  const plain = 0.02; // a UV spot with no window
  for (const b of w.buildings) {
    const h = b.h;
    const wc = new THREE.Color(wallColor(b, biome));
    const rc = new THREE.Color(roofColor(b, pal));
    const windows = b.kind === 'house' || b.kind === 'tower';
    const flat = pal.flatRoofs || b.kind === 'warehouse' || b.kind === 'shed' || b.kind === 'tower';
    const { x0, y0, x1, y1 } = b;
    const uvWall = (len: number): number[] => (windows ? [0, 0, len / 3, 0, len / 3, h / 3, 0, h / 3] : [plain, plain, plain, plain, plain, plain, plain, plain]);
    // Four walls, facing out (three's z is the world's y).
    quadTo(walls, [x0, 0, y1], [x1, 0, y1], [x1, h, y1], [x0, h, y1], wc, uvWall(x1 - x0));
    quadTo(walls, [x1, 0, y0], [x0, 0, y0], [x0, h, y0], [x1, h, y0], wc, uvWall(x1 - x0));
    quadTo(walls, [x1, 0, y1], [x1, 0, y0], [x1, h, y0], [x1, h, y1], wc, uvWall(y1 - y0));
    quadTo(walls, [x0, 0, y0], [x0, 0, y1], [x0, h, y1], [x0, h, y0], wc, uvWall(y1 - y0));
    const ruv = [plain, plain, plain, plain, plain, plain, plain, plain];
    if (flat) {
      quadTo(roofs, [x0, h, y1], [x1, h, y1], [x1, h, y0], [x0, h, y0], rc, ruv);
      // A low parapet edge so flat roofs don't look like boxes.
      const e = 0.35;
      const ec = new THREE.Color(shade(roofColor(b, pal), -0.15));
      quadTo(roofs, [x0, h + e, y1], [x1, h + e, y1], [x1, h, y1], [x0, h, y1], ec, ruv);
      quadTo(roofs, [x1, h + e, y0], [x0, h + e, y0], [x0, h, y0], [x1, h, y0], ec, ruv);
    } else if (b.ridgeX) {
      const ym = (y0 + y1) / 2;
      const rise = (y1 - y0) * 0.38;
      const o = 0.45;
      quadTo(roofs, [x0 - o, h - 0.2, y1 + o], [x1 + o, h - 0.2, y1 + o], [x1 + o, h + rise, ym], [x0 - o, h + rise, ym], rc, ruv);
      quadTo(roofs, [x1 + o, h - 0.2, y0 - o], [x0 - o, h - 0.2, y0 - o], [x0 - o, h + rise, ym], [x1 + o, h + rise, ym], new THREE.Color(shade(roofColor(b, pal), -0.12)), ruv);
      triTo(walls, [x1, h, y1], [x1, h, y0], [x1, h + rise, ym], wc, plain);
      triTo(walls, [x0, h, y0], [x0, h, y1], [x0, h + rise, ym], wc, plain);
    } else {
      const xm = (x0 + x1) / 2;
      const rise = (x1 - x0) * 0.38;
      const o = 0.45;
      quadTo(roofs, [x1 + o, h - 0.2, y1 + o], [x1 + o, h - 0.2, y0 - o], [xm, h + rise, y0 - o], [xm, h + rise, y1 + o], rc, ruv);
      quadTo(roofs, [x0 - o, h - 0.2, y0 - o], [x0 - o, h - 0.2, y1 + o], [xm, h + rise, y1 + o], [xm, h + rise, y0 - o], new THREE.Color(shade(roofColor(b, pal), -0.12)), ruv);
      triTo(walls, [x0, h, y1], [x1, h, y1], [xm, h + rise, y1], wc, plain);
      triTo(walls, [x1, h, y0], [x0, h, y0], [xm, h + rise, y0], wc, plain);
    }
  }
  const wg = toBuffer(walls);
  const rg = toBuffer(roofs);
  const merged = new THREE.BufferGeometry();
  const cat = (name: string, size: number) => {
    const a = wg.getAttribute(name).array;
    const b = rg.getAttribute(name).array;
    const out = new Float32Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    merged.setAttribute(name, new THREE.BufferAttribute(out, size));
  };
  cat('position', 3);
  cat('normal', 3);
  cat('color', 3);
  cat('uv', 2);
  const nw = walls.pos.length / 3;
  merged.addGroup(0, nw, 0);
  merged.addGroup(nw, roofs.pos.length / 3, 1);
  const mats = [new THREE.MeshLambertMaterial({ vertexColors: true, map: tex }), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })];
  const mesh = new THREE.Mesh(merged, mats);
  mesh.frustumCulled = false;
  return mesh;
};

/** Shadows that buildings cast on the ground, one soft-edged dark shape each. */
const buildingShadows = (w: World): THREE.Mesh => {
  const g = newGeo();
  const black = new THREE.Color(0, 0, 0);
  const z = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const b of w.buildings) {
    const dx = SUN.x * b.h * 0.55;
    const dy = SUN.y * b.h * 0.55;
    quadTo(g, [b.x0 + dx, 0.03, b.y1 + dy], [b.x1 + dx, 0.03, b.y1 + dy], [b.x1 + dx, 0.03, b.y0 + dy], [b.x0 + dx, 0.03, b.y0 + dy], black, z);
  }
  const mesh = new THREE.Mesh(toBuffer(g), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.26, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  return mesh;
};

const mergeGeos = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    g.computeVertexNormals();
    pos.push(...g.getAttribute('position').array);
    nrm.push(...g.getAttribute('normal').array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return out;
};

/** One palm frond star (7 drooping leaves) or a dead tree's bare branches, as a single shape. */
const palmCrown = (): THREE.BufferGeometry => {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.BoxGeometry(1, 0.06, 0.32);
    leaf.translate(0.5, 0, 0);
    leaf.rotateZ(-0.45);
    leaf.rotateY((i / 7) * Math.PI * 2);
    parts.push(leaf);
  }
  return mergeGeos(parts);
};

const deadBranches = (): THREE.BufferGeometry => {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const br = new THREE.CylinderGeometry(0.03, 0.07, 1, 5);
    br.translate(0, 0.5, 0);
    br.rotateZ(0.7 + (i % 2) * 0.25);
    br.rotateY((i / 4) * Math.PI * 2 + 0.4);
    br.translate(0, 0.55 + i * 0.12, 0);
    parts.push(br);
  }
  return mergeGeos(parts);
};

const reedClump = (): THREE.BufferGeometry => {
  const parts: THREE.BufferGeometry[] = [];
  const R = mulberry32(31);
  for (let i = 0; i < 9; i++) {
    const c = new THREE.ConeGeometry(0.16, 1, 4);
    c.translate(0, 0.5, 0);
    c.rotateZ((R() - 0.5) * 0.6);
    c.rotateX((R() - 0.5) * 0.6);
    const a = R() * Math.PI * 2;
    const d = Math.sqrt(R()) * 0.6;
    c.translate(Math.cos(a) * d, 0, Math.sin(a) * d);
    parts.push(c);
  }
  return mergeGeos(parts);
};

const CELL = 160;

/** Roughly where a tree's leaves are (for keeping the camera out of them): radius and height band. */
export const canopyOf = (kind: Palette['treeKind'], r: number): { r: number; lo: number; hi: number } | null => {
  if (kind === 'dead') return null;
  if (kind === 'palm') return { r: r * 1.1, lo: 5 + r, hi: 7.5 + r * 2 };
  if (kind === 'pine' || kind === 'snow') {
    const trunkH = 1.2 + r * 0.35;
    return { r: r * 0.9, lo: trunkH * 0.85, hi: trunkH + r * 2.6 };
  }
  const trunkH = 1.8 + r * 0.55;
  return { r: r * 0.95, lo: trunkH - 0.2, hi: trunkH + r * 1.5 };
};

export class Island {
  readonly group = new THREE.Group();
  /** Trees, bushes and rocks: whole-island meshes (seen from the air) and the same split into map cells (near the ground). */
  private far = new THREE.Group();
  private near = new THREE.Group();
  private cells: { mesh: THREE.InstancedMesh; x: number; y: number }[] = [];
  private bushCell: { mesh: THREE.InstancedMesh; j: number }[] = [];
  readonly pal: Palette;
  readonly bushes: THREE.InstancedMesh;
  /** The bush you're in, drawn see-through so you can see yourself. */
  readonly openBush: THREE.Mesh;
  private openIdx = -1;
  private w: World;
  private res: number;
  private maxChunks: number;
  private chunks = new Map<string, { mesh: THREE.Mesh; tex: THREE.CanvasTexture; used: number }>();
  private chunkGeo: THREE.PlaneGeometry;
  private frameNo = 0;
  private aniso: number;
  private hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  private bushMats: THREE.Matrix4[] = [];
  /** Leaves (canopies, and the tops of conifers): the whole-island mesh and where each tree went in the per-cell copies. */
  private treeParts: { src: THREE.InstancedMesh; where: { mesh: THREE.InstancedMesh; j: number }[] }[] = [];
  /** Trees drawn see-through right now: their real transforms, and the see-through copies standing in for them. */
  private ghostTrees = new Map<number, { saved: THREE.Matrix4[]; ghosts: THREE.Mesh[] }>();
  private spareGhosts: THREE.Mesh[] = [];

  constructor(w: World, biome: Biome, low: boolean, aniso: number) {
    this.w = w;
    this.pal = PAL[biome];
    this.res = low ? 4 : 6;
    this.maxChunks = low ? 22 : 34;
    this.aniso = aniso;
    const pal = this.pal;
    const size = w.size;

    // Sea, all the way to the horizon.
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: new THREE.Color(pal.deep) }));
    sea.position.set(size / 2, -0.6, size / 2);
    this.group.add(sea);

    // The whole island's ground, as one picture (close-up tiles sharpen it around you).
    const gtex = new THREE.CanvasTexture(groundPicture(w, biome, low ? 1024 : 2048));
    gtex.colorSpace = THREE.SRGBColorSpace;
    gtex.anisotropy = aniso;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: gtex }));
    ground.position.set(size / 2, 0, size / 2);
    this.group.add(ground);
    this.chunkGeo = new THREE.PlaneGeometry(CHUNK, CHUNK).rotateX(-Math.PI / 2);

    this.group.add(buildingShadows(w));
    this.group.add(buildingsMesh(w, pal, biome, wallTexture()));

    // Soft shadows under trees, bushes and rocks (they never move, so one layer, filled once).
    const shadows = new Decals(w.trees.length + w.bushes.length + w.rocks.length + 8);
    shadows.begin();
    for (const t of w.trees) shadows.push(t.x + SUN.x * 2.2, 0.04, t.y + SUN.y * 2.2, t.r * 1.25, 2, 0, 0, 0, 0.42);
    for (const b of w.bushes) shadows.push(b.x + SUN.x * 0.5, 0.04, b.y + SUN.y * 0.5, b.r * 0.95, 2, 0, 0, 0, 0.32);
    for (const r of w.rocks) shadows.push(r.x + SUN.x * 0.5, 0.04, r.y + SUN.y * 0.5, r.r * 1.2, 2, 0, 0, 0, 0.35);
    shadows.end();
    this.group.add(shadows.mesh);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const R = mulberry32(w.seed * 13 + 5);
    const treeCols = pal.trees.map((c) => new THREE.Color(c));
    const kind = pal.treeKind;
    const nT = w.trees.length;

    // Trunks.
    const trunkGeo = new THREE.CylinderGeometry(kind === 'palm' ? 0.13 : 0.16, kind === 'palm' ? 0.22 : 0.26, 1, 6).translate(0, 0.5, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: kind === 'dead' ? 0x4a3d33 : kind === 'palm' ? 0x8a7350 : 0x5b4632 }), nT);
    // Canopies: two layers for conifers, one blob for the others.
    const canopyGeo =
      kind === 'pine' || kind === 'snow'
        ? new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0)
        : kind === 'palm'
          ? palmCrown()
          : kind === 'dead'
            ? deadBranches()
            : new THREE.IcosahedronGeometry(1, kind === 'willow' ? 1 : 0);
    const canopyMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: kind !== 'willow' });
    const canopy = new THREE.InstancedMesh(canopyGeo, canopyMat, nT);
    const topGeo = new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0);
    const tops = kind === 'pine' || kind === 'snow' ? new THREE.InstancedMesh(topGeo, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), nT) : null;
    const snow = new THREE.Color('#f4f8fb');
    w.trees.forEach((t, i) => {
      const r = t.r;
      const yaw = R() * Math.PI * 2;
      const lean = kind === 'palm' ? (R() - 0.5) * 0.25 : 0;
      const trunkH = kind === 'palm' ? 6 + r * 1.2 : kind === 'dead' ? 3 + r * 0.8 : kind === 'pine' || kind === 'snow' ? 1.2 + r * 0.35 : 1.8 + r * 0.55;
      q.setFromEuler(new THREE.Euler(lean, yaw, lean * 0.5));
      m.compose(v.set(t.x, 0, t.y), q, s.set(1, trunkH, 1));
      trunks.setMatrixAt(i, m);
      // A little lighter than the map colours: in 3D the shaded sides darken them anyway.
      const col = treeCols[t.v % treeCols.length].clone().offsetHSL(0, 0.04, 0.08 + (R() - 0.5) * 0.06);
      if (kind === 'pine' || kind === 'snow') {
        m.compose(v.set(t.x, trunkH * 0.9, t.y), q.setFromAxisAngle(up, yaw), s.set(r, r * 1.9, r));
        canopy.setMatrixAt(i, m);
        canopy.setColorAt(i, col);
        if (tops) {
          m.compose(v.set(t.x, trunkH * 0.9 + r * 1.15, t.y), q, s.set(r * 0.66, r * 1.45, r * 0.66));
          tops.setMatrixAt(i, m);
          tops.setColorAt(i, kind === 'snow' ? snow : col.clone().offsetHSL(0, 0, 0.03));
        }
      } else if (kind === 'palm') {
        const topX = t.x + Math.sin(lean) * trunkH * 0.5;
        m.compose(v.set(topX, trunkH, t.y), q.setFromAxisAngle(up, yaw), s.set(r * 1.25, r * 1.1, r * 1.25));
        canopy.setMatrixAt(i, m);
        canopy.setColorAt(i, col);
      } else if (kind === 'dead') {
        m.compose(v.set(t.x, trunkH * 0.55, t.y), q.setFromAxisAngle(up, yaw), s.set(r * 0.8, trunkH * 0.6, r * 0.8));
        canopy.setMatrixAt(i, m);
        canopy.setColorAt(i, new THREE.Color('#3b332c'));
      } else {
        const squash = kind === 'willow' ? 0.75 : 0.85;
        m.compose(v.set(t.x, trunkH + r * squash * 0.65, t.y), q.setFromAxisAngle(up, yaw), s.set(r * 1.05, r * squash, r * 1.05));
        canopy.setMatrixAt(i, m);
        canopy.setColorAt(i, col);
      }
    });
    const treeAt = w.trees.map((t): [number, number] => [t.x, t.y]);
    for (const im of [trunks, canopy, tops]) {
      if (!im) continue;
      im.frustumCulled = false;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.far.add(im);
      const where = this.split(im, treeAt);
      if (im !== trunks) this.treeParts.push({ src: im, where });
    }

    // Bushes: a little over waist high, so you hide by crouching.
    const bushGeo = kind === 'willow' ? reedClump() : new THREE.IcosahedronGeometry(1, 1);
    this.bushes = new THREE.InstancedMesh(bushGeo, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), Math.max(1, w.bushes.length));
    w.bushes.forEach((b, i) => {
      const reed = kind === 'willow';
      m.compose(v.set(b.x, reed ? 0 : 0.5, b.y), q.setFromAxisAngle(up, R() * Math.PI * 2), reed ? s.set(b.r * 0.9, 1.6, b.r * 0.9) : s.set(b.r * 0.85, 1.05, b.r * 0.85));
      this.bushes.setMatrixAt(i, m);
      this.bushMats.push(m.clone());
      const base = kind === 'dead' ? '#4a4a32' : kind === 'palm' ? '#7a7a3c' : kind === 'snow' ? '#3d5a45' : shade(pal.trees[b.v % pal.trees.length], 0.06);
      this.bushes.setColorAt(i, new THREE.Color(base).offsetHSL(0, 0.04, 0.07 + (R() - 0.5) * 0.05));
    });
    this.bushes.frustumCulled = false;
    this.bushes.instanceMatrix.needsUpdate = true;
    if (this.bushes.instanceColor) this.bushes.instanceColor.needsUpdate = true;
    this.far.add(this.bushes);
    this.bushCell = this.split(
      this.bushes,
      w.bushes.map((b): [number, number] => [b.x, b.y])
    );
    this.openBush = new THREE.Mesh(bushGeo, new THREE.MeshLambertMaterial({ color: 0x6f9a55, transparent: true, opacity: 0.38, depthWrite: false, flatShading: true }));
    this.openBush.visible = false;
    this.group.add(this.openBush);

    // Rocks.
    if (w.rocks.length) {
      const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), w.rocks.length);
      const rc = new THREE.Color(pal.rock);
      w.rocks.forEach((r, i) => {
        m.compose(v.set(r.x, r.r * 0.25, r.y), q.setFromEuler(new THREE.Euler(R() * 0.5, R() * Math.PI * 2, R() * 0.5)), s.set(r.r, r.r * 0.7, r.r));
        rocks.setMatrixAt(i, m);
        rocks.setColorAt(i, rc.clone().offsetHSL(0, 0, (R() - 0.5) * 0.08));
      });
      rocks.frustumCulled = false;
      this.far.add(rocks);
      this.split(
        rocks,
        w.rocks.map((r): [number, number] => [r.x, r.y])
      );
    }
    this.group.add(this.far, this.near);
    this.near.visible = false;
  }

  /**
   * Copies a whole-island instanced mesh into one mesh per map cell, so the parts behind the camera
   * or far away aren't drawn. Returns where each instance ended up.
   */
  private split(src: THREE.InstancedMesh, at: [number, number][]): { mesh: THREE.InstancedMesh; j: number }[] {
    const by = new Map<number, number[]>();
    at.forEach(([x, y], i) => {
      const k = Math.floor(y / CELL) * 1000 + Math.floor(x / CELL);
      const list = by.get(k);
      if (list) list.push(i);
      else by.set(k, [i]);
    });
    const where: { mesh: THREE.InstancedMesh; j: number }[] = [];
    const mm = new THREE.Matrix4();
    const cc = new THREE.Color();
    for (const [k, idx] of by) {
      const im = new THREE.InstancedMesh(src.geometry, src.material, idx.length);
      idx.forEach((i, j) => {
        src.getMatrixAt(i, mm);
        im.setMatrixAt(j, mm);
        if (src.instanceColor) {
          src.getColorAt(i, cc);
          im.setColorAt(j, cc);
        }
        where[i] = { mesh: im, j };
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.frustumCulled = true;
      this.near.add(im);
      this.cells.push({ mesh: im, x: ((k % 1000) + 0.5) * CELL, y: (Math.floor(k / 1000) + 0.5) * CELL });
    }
    return where;
  }

  /** Near the ground: draw only the cells around (x, y), out to `reach` metres. High up: the whole island at once. */
  setView(x: number, y: number, high: boolean, reach: number): void {
    this.far.visible = high;
    this.near.visible = !high;
    if (high) return;
    const r = reach + CELL * 0.71;
    for (const c of this.cells) c.mesh.visible = Math.abs(c.x - x) < r && Math.abs(c.y - y) < r && Math.hypot(c.x - x, c.y - y) < r;
  }

  /** Smooth graphics: smaller close-up tiles, and fewer of them. */
  setLow(low: boolean): void {
    this.res = low ? 4 : 6;
    this.maxChunks = low ? 22 : 34;
  }

  /** Shows the bush you're in as see-through (or none with -1). */
  openBushAt(i: number): void {
    if (i === this.openIdx) return;
    const put = (k: number, m: THREE.Matrix4) => {
      this.bushes.setMatrixAt(k, m);
      this.bushes.instanceMatrix.needsUpdate = true;
      const c = this.bushCell[k];
      if (c) {
        c.mesh.setMatrixAt(c.j, m);
        c.mesh.instanceMatrix.needsUpdate = true;
      }
    };
    if (this.openIdx >= 0) put(this.openIdx, this.bushMats[this.openIdx]);
    this.openIdx = i;
    if (i >= 0 && this.bushMats[i]) {
      put(i, this.hidden);
      this.bushMats[i].decompose(this.openBush.position, this.openBush.quaternion, this.openBush.scale);
      this.openBush.visible = true;
    } else this.openBush.visible = false;
  }

  /**
   * Draws these trees' leaves see-through (the trees between the camera and you) and puts back the
   * ones no longer in the way. Like the bush you hide in: the solid copy is hidden and a faint one
   * stands in its place.
   */
  seeThroughTrees(list: number[]): void {
    for (const [i, g] of this.ghostTrees) {
      if (list.includes(i)) continue;
      this.treeParts.forEach((part, k) => this.putTree(part, i, g.saved[k]));
      for (const gm of g.ghosts) {
        gm.visible = false;
        this.spareGhosts.push(gm);
      }
      this.ghostTrees.delete(i);
    }
    for (const i of list) {
      if (this.ghostTrees.has(i)) continue;
      const saved: THREE.Matrix4[] = [];
      const ghosts: THREE.Mesh[] = [];
      for (const part of this.treeParts) {
        const mat = new THREE.Matrix4();
        part.src.getMatrixAt(i, mat);
        saved.push(mat);
        const gm = this.spareGhosts.pop() ?? this.newGhost();
        gm.geometry = part.src.geometry;
        const gmat = gm.material as THREE.MeshLambertMaterial;
        if (part.src.instanceColor) part.src.getColorAt(i, gmat.color);
        else gmat.color.set(0xffffff);
        mat.decompose(gm.position, gm.quaternion, gm.scale);
        gm.visible = true;
        ghosts.push(gm);
        this.putTree(part, i, this.hidden);
      }
      this.ghostTrees.set(i, { saved, ghosts });
    }
  }

  private putTree(part: { src: THREE.InstancedMesh; where: { mesh: THREE.InstancedMesh; j: number }[] }, i: number, m: THREE.Matrix4): void {
    // Upload just this tree, not the whole island's worth of trees.
    part.src.setMatrixAt(i, m);
    part.src.instanceMatrix.addUpdateRange(i * 16, 16);
    part.src.instanceMatrix.needsUpdate = true;
    const w = part.where[i];
    if (w) {
      w.mesh.setMatrixAt(w.j, m);
      w.mesh.instanceMatrix.addUpdateRange(w.j * 16, 16);
      w.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private newGhost(): THREE.Mesh {
    const gm = new THREE.Mesh(undefined, new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, flatShading: true }));
    gm.renderOrder = 2;
    gm.visible = false;
    this.group.add(gm);
    return gm;
  }

  /** Sharp ground tiles around (x, y), baking a couple per frame. */
  updateChunks(x: number, y: number, radius: number, budget: number): void {
    this.frameNo++;
    const gx0 = Math.max(0, Math.floor((x - radius) / CHUNK));
    const gy0 = Math.max(0, Math.floor((y - radius) / CHUNK));
    const last = Math.floor(this.w.size / CHUNK);
    const gx1 = Math.min(last, Math.floor((x + radius) / CHUNK));
    const gy1 = Math.min(last, Math.floor((y + radius) / CHUNK));
    let baked = 0;
    const t0 = performance.now();
    // Nearest first.
    const want: [number, number, number][] = [];
    for (let cy = gy0; cy <= gy1; cy++)
      for (let cx = gx0; cx <= gx1; cx++) {
        const d = Math.hypot((cx + 0.5) * CHUNK - x, (cy + 0.5) * CHUNK - y);
        if (d <= radius + CHUNK * 0.7) want.push([d, cx, cy]);
      }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cy] of want) {
      const key = `${cx},${cy}`;
      const hit = this.chunks.get(key);
      if (hit) {
        hit.used = this.frameNo;
        hit.mesh.visible = true;
        continue;
      }
      if (baked >= budget || performance.now() - t0 > 7) continue;
      baked++;
      this.bake(cx, cy);
    }
    // Hide tiles that are far away; forget the oldest when there are too many.
    for (const [, c] of this.chunks) if (c.used !== this.frameNo) c.mesh.visible = false;
    if (this.chunks.size > this.maxChunks) {
      let oldK = '';
      let oldU = Infinity;
      for (const [k, c] of this.chunks)
        if (c.used < oldU) {
          oldU = c.used;
          oldK = k;
        }
      const old = this.chunks.get(oldK);
      if (old) {
        this.group.remove(old.mesh);
        old.tex.dispose();
        if (Array.isArray(old.mesh.material)) old.mesh.material.forEach((mm) => mm.dispose());
        else old.mesh.material.dispose();
        this.chunks.delete(oldK);
      }
    }
  }

  /** Bakes a few tiles ahead of time (while you fall towards them). */
  prewarm(x: number, y: number, radius: number, max: number): void {
    if (this.chunks.size >= this.maxChunks - 4) return;
    let n = 0;
    const r = Math.ceil(radius / CHUNK);
    const gx = Math.floor(x / CHUNK);
    const gy = Math.floor(y / CHUNK);
    const last = Math.floor(this.w.size / CHUNK);
    for (let d = 0; d <= r && n < max; d++)
      for (let j = gy - d; j <= gy + d && n < max; j++)
        for (let i = gx - d; i <= gx + d && n < max; i++) {
          if (Math.max(Math.abs(i - gx), Math.abs(j - gy)) !== d || i < 0 || j < 0 || i > last || j > last) continue;
          if (this.chunks.has(`${i},${j}`)) continue;
          this.bake(i, j);
          n++;
        }
  }

  private bake(cx: number, cy: number): void {
    const res = this.res;
    const [c, ctx] = makeCanvas(CHUNK * res, CHUNK * res);
    const x0 = cx * CHUNK;
    const y0 = cy * CHUNK;
    ctx.setTransform(res, 0, 0, res, -x0 * res, -y0 * res);
    paintGround(ctx, this.w, this.pal, x0, y0, x0 + CHUNK, y0 + CHUNK, true);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.aniso;
    const mesh = new THREE.Mesh(this.chunkGeo, new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    mesh.position.set(x0 + CHUNK / 2, 0.01, y0 + CHUNK / 2);
    mesh.renderOrder = 0;
    this.group.add(mesh);
    this.chunks.set(`${cx},${cy}`, { mesh, tex, used: this.frameNo });
  }

  /** The colour of the sky and fog for this island. */
  static sky(biome: Biome, twist: string): { sky: string; fog: string } {
    if (twist === 'night') return { sky: '#0b1226', fog: '#0b1226' };
    if (twist === 'fog') return { sky: '#c7ced4', fog: '#c7ced4' };
    const by: Record<Biome, { sky: string; fog: string }> = {
      pine: { sky: '#9cc8e8', fog: '#b6d3e6' },
      dune: { sky: '#a9d8f0', fog: '#d8e6ea' },
      frost: { sky: '#c9dbe8', fog: '#dde7ee' },
      ember: { sky: '#5a4a48', fog: '#5e5150' },
      marsh: { sky: '#a6c4c0', fog: '#b9cfca' },
    };
    return by[biome];
  }

  dispose(): void {
    for (const [, c] of this.chunks) c.tex.dispose();
    this.chunks.clear();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const mm = o.material;
        if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
        else mm.dispose();
      }
    });
  }
}

/** For gl.ts consumers that need a colour quickly. */
export const linear = (css: string): [number, number, number, number] => rgbaOf(css, [0, 0, 0, 1]);
