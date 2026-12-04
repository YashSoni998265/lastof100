// People in 3D: every bot drawn together (one draw call per body part), a detailed model for you and
// the champion's statue (in your chosen outfit, hat and parachute), parachutes and the cargo plane.
import * as THREE from 'three';
import type { WeaponId } from '../../../shared/weapons';
import { type Outfit, makeCanvas, shade } from '../art';

/** How long each gun looks, in metres. */
export const GUN_LEN: Record<WeaponId, number> = { fists: 0, pistol: 0.36, smg: 0.62, shotgun: 0.88, rifle: 0.98, sniper: 1.22 };

/** What a person is doing this frame, for posing. */
export type Pose3 = {
  x: number;
  y: number;
  alt: number;
  face: number;
  walk: number;
  move: number;
  crouch: boolean;
  kick: number;
  /** -1 alive, else 0 (just hit) → 1 (gone). */
  dead: number;
  mode: 'ground' | 'fall' | 'chute';
  gun: WeaponId;
  t: number;
  /** Celebration spin and bounce. */
  spin: number;
  bounce: number;
};

const HIP = 0.92;
const SHOULDER = 1.48;

// Rounded limbs and torso (capsules) so people read as people, not boxes.
const legGeo = () => new THREE.CapsuleGeometry(0.088, 0.72, 3, 8).translate(0, -0.445, 0);
const armGeo = () => new THREE.CapsuleGeometry(0.066, 0.5, 3, 8).translate(0, -0.315, 0);
const torsoGeo = () => new THREE.CapsuleGeometry(0.2, 0.26, 4, 10).scale(0.78, 1, 1.18);
const packGeo = () => new THREE.BoxGeometry(0.2, 0.44, 0.36);
const headGeo = () => new THREE.SphereGeometry(0.13, 10, 8);
const helmetGeo = () => new THREE.SphereGeometry(0.158, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
const gunGeo = () => new THREE.BoxGeometry(1, 0.1, 0.08).translate(0.5, 0, 0);

const SKIN = ['#e2b48d', '#c98f66', '#8d5a3b', '#f0c8a6', '#a8714d'];

const e = new THREE.Euler();
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const s = new THREE.Vector3(1, 1, 1);
const one = new THREE.Vector3(1, 1, 1);

/** Local transforms of each body part for a pose (shared by bots and the detailed models). */
type Parts = { root: THREE.Matrix4; torso: THREE.Matrix4; pack: THREE.Matrix4; head: THREE.Matrix4; legL: THREE.Matrix4; legR: THREE.Matrix4; armL: THREE.Matrix4; armR: THREE.Matrix4; gun: THREE.Matrix4 };

const newParts = (): Parts => ({
  root: new THREE.Matrix4(),
  torso: new THREE.Matrix4(),
  pack: new THREE.Matrix4(),
  head: new THREE.Matrix4(),
  legL: new THREE.Matrix4(),
  legR: new THREE.Matrix4(),
  armL: new THREE.Matrix4(),
  armR: new THREE.Matrix4(),
  gun: new THREE.Matrix4(),
});

const set = (m: THREE.Matrix4, x: number, y: number, z: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): void => {
  m.compose(v.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz, 'XYZ')), s.set(sx, sy, sz));
};

/** Works out where each part goes. Model space: +x forward, +y up, +z to the right. */
const pose = (p: Pose3, out: Parts): void => {
  const sw = Math.sin(p.walk);
  const mv = p.move;
  if (p.mode === 'ground') {
    let tip = 0;
    let sink = 0;
    if (p.dead >= 0) {
      tip = Math.min(1, p.dead / 0.22) * (Math.PI / 2 - 0.08);
      sink = p.dead > 0.65 ? (p.dead - 0.65) * 1.2 : 0;
    }
    const crouch = p.crouch && p.dead < 0;
    const bob = p.dead < 0 ? Math.abs(sw) * 0.05 * mv + p.bounce * 0.45 : 0;
    const drop = crouch ? 0.34 : 0;
    out.root.compose(v.set(p.x, p.alt + bob - sink, p.y), q.setFromEuler(e.set(0, -p.face + p.spin, tip, 'YXZ')), one);
    const lean = crouch ? 0.32 : mv * 0.08;
    set(out.torso, 0, HIP + 0.3 - drop, 0, 0, 0, -lean);
    set(out.pack, -0.24, HIP + 0.32 - drop, 0, 0, 0, -lean);
    set(out.head, 0.02 + lean * 0.35, HIP + 0.76 - drop, 0, 0, 0, 0);
    const legSwing = 0.62 * mv * sw;
    if (crouch) {
      set(out.legL, 0.04, HIP - drop, -0.12, 0, 0, 1.05, 1, 0.78, 1);
      set(out.legR, -0.05, HIP - drop, 0.12, 0, 0, 0.55, 1, 0.78, 1);
    } else {
      set(out.legL, 0, HIP, -0.12, 0, 0, legSwing);
      set(out.legR, 0, HIP, 0.12, 0, 0, -legSwing);
    }
    const sh = SHOULDER - drop;
    if (p.gun === 'fists') {
      set(out.armL, 0, sh, -0.3, 0, 0, -legSwing * 0.8);
      set(out.armR, 0, sh, 0.3, 0, 0, legSwing * 0.8);
      out.gun.makeScale(0, 0, 0);
    } else {
      const k = p.kick * 0.25;
      set(out.armL, 0.02, sh, -0.27, -0.35, 0, 1.2 + k - lean * 0.4);
      set(out.armR, 0.02, sh, 0.29, 0.2, 0, 1.38 + k - lean * 0.4);
      set(out.gun, 0.24 - p.kick * 0.06, sh - 0.27, 0.12, 0, 0, k * 0.4, GUN_LEN[p.gun], 1, 1);
    }
  } else if (p.mode === 'fall') {
    // Belly down, head first, arms and legs spread and fluttering.
    const fl = (ph: number) => Math.sin(p.t * 9 + ph) * 0.12;
    out.root.compose(v.set(p.x, p.alt, p.y), q.setFromEuler(e.set(0, -p.face, -Math.PI / 2 + 0.2, 'YXZ')), one);
    set(out.torso, 0, HIP + 0.3, 0, 0, 0, 0);
    set(out.pack, -0.24, HIP + 0.32, 0, 0, 0, 0);
    set(out.head, 0.02, HIP + 0.76, 0, 0, 0, 0);
    set(out.legL, 0, HIP, -0.12, 0.38 + fl(1), 0, -0.5);
    set(out.legR, 0, HIP, 0.12, -0.38 + fl(2), 0, -0.5);
    set(out.armL, 0, SHOULDER, -0.3, 1.6 + fl(3), 0, 0.5);
    set(out.armR, 0, SHOULDER, 0.3, -1.6 + fl(4), 0, 0.5);
    out.gun.makeScale(0, 0, 0);
  } else {
    // Hanging under the canopy, legs dangling, hands up on the toggles.
    const swing = Math.sin(p.t * 2.2) * 0.12;
    out.root.compose(v.set(p.x, p.alt, p.y), q.setFromEuler(e.set(swing * 0.4, -p.face, swing * 0.3, 'YXZ')), one);
    set(out.torso, 0, HIP + 0.3, 0, 0, 0, 0);
    set(out.pack, -0.24, HIP + 0.32, 0, 0, 0, 0);
    set(out.head, 0.02, HIP + 0.76, 0, 0, 0, 0);
    set(out.legL, 0, HIP, -0.12, 0, 0, 0.15 + swing);
    set(out.legR, 0, HIP, 0.12, 0, 0, 0.1 - swing);
    set(out.armL, 0, SHOULDER, -0.28, -0.2, 0, Math.PI - 0.25);
    set(out.armR, 0, SHOULDER, 0.28, 0.2, 0, Math.PI - 0.25);
    out.gun.makeScale(0, 0, 0);
  }
};

/** The parachute: an arched wing above the jumper (model space, apex at the origin). */
const canopyGeo = (): THREE.BufferGeometry => new THREE.CylinderGeometry(3.4, 3.4, 1.9, 18, 1, true, Math.PI / 2 - 0.95, 1.9).rotateZ(Math.PI / 2).translate(0, -3.4, 0);

/** Light stripes across a canopy, tinted by its colour. */
const stripeTexture = (): THREE.CanvasTexture => {
  const [c, ctx] = makeCanvas(128, 16);
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#c9c9c9';
    ctx.fillRect((i * 128) / 7, 0, 128 / 7 + 1, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** Every bot, drawn with one instanced mesh per body part. */
export class Crowd {
  readonly group = new THREE.Group();
  private max: number;
  private torso: THREE.InstancedMesh;
  private pack: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private helmet: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private gun: THREE.InstancedMesh;
  private canopy: THREE.InstancedMesh;
  private parts = newParts();
  private m = new THREE.Matrix4();
  private local = new THREE.Matrix4();
  private n = 0;
  private nc = 0;
  private c = new THREE.Color();

  constructor(max: number) {
    this.max = max;
    const lam = (flat = false) => new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: flat });
    this.torso = new THREE.InstancedMesh(torsoGeo(), lam(), max);
    this.pack = new THREE.InstancedMesh(packGeo(), lam(), max);
    this.head = new THREE.InstancedMesh(headGeo(), lam(), max);
    this.helmet = new THREE.InstancedMesh(helmetGeo(), lam(), max);
    this.legs = new THREE.InstancedMesh(legGeo(), lam(), max * 2);
    this.arms = new THREE.InstancedMesh(armGeo(), lam(), max * 2);
    this.gun = new THREE.InstancedMesh(gunGeo(), new THREE.MeshLambertMaterial({ color: 0x24272c }), max);
    this.canopy = new THREE.InstancedMesh(canopyGeo(), new THREE.MeshLambertMaterial({ color: 0xffffff, map: stripeTexture(), side: THREE.DoubleSide }), max);
    for (const im of [this.torso, this.pack, this.head, this.helmet, this.legs, this.arms, this.gun, this.canopy]) {
      im.frustumCulled = false;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
    }
  }

  begin(): void {
    this.n = 0;
    this.nc = 0;
  }

  /** Adds one person in an outfit and pose. `skin` picks a skin tone; `chute` 0–1 opens a canopy. */
  add(p: Pose3, o: Outfit, skin: number, chute: number): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    const P = this.parts;
    pose(p, P);
    const put = (im: THREE.InstancedMesh, idx: number, local: THREE.Matrix4, color: string | null) => {
      this.m.multiplyMatrices(P.root, local);
      im.setMatrixAt(idx, this.m);
      if (color) im.setColorAt(idx, this.c.set(color));
    };
    put(this.torso, i, P.torso, o.body);
    put(this.pack, i, P.pack, o.pack);
    put(this.head, i, P.head, SKIN[skin % SKIN.length]);
    put(this.helmet, i, P.head, o.band ?? o.helmet);
    put(this.legs, i * 2, P.legL, shade(o.body, -0.28));
    put(this.legs, i * 2 + 1, P.legR, shade(o.body, -0.28));
    put(this.arms, i * 2, P.armL, o.body);
    put(this.arms, i * 2 + 1, P.armR, o.body);
    put(this.gun, i, P.gun, null);
    if (chute > 0.02 && p.mode === 'chute') {
      const j = this.nc++;
      const k = Math.min(1, chute);
      set(this.local, 0, 5.4, 0, 0, 0, 0, 0.3 + 0.7 * k, 0.3 + 0.7 * k, 0.15 + 0.85 * k);
      this.m.multiplyMatrices(P.root, this.local);
      this.canopy.setMatrixAt(j, this.m);
      this.canopy.setColorAt(j, this.c.set(o.body));
    }
  }

  end(): void {
    const n = this.n;
    this.torso.count = n;
    this.pack.count = n;
    this.head.count = n;
    this.helmet.count = n;
    this.gun.count = n;
    this.legs.count = n * 2;
    this.arms.count = n * 2;
    this.canopy.count = this.nc;
    for (const im of [this.torso, this.pack, this.head, this.helmet, this.legs, this.arms, this.gun, this.canopy]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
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

/** A suit's pattern painted onto a small texture. */
const suitTexture = (o: Outfit): THREE.CanvasTexture | null => {
  const pat = o.pattern;
  if (!pat) return null;
  const [c, ctx] = makeCanvas(64, 64);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 64, 64);
  // The base colour comes from the material; the pattern is painted relative to white.
  ctx.fillStyle = pat.color;
  if (pat.kind === 'spots') {
    for (const [x, y, r] of [
      [12, 14, 9],
      [44, 10, 7],
      [30, 34, 10],
      [54, 44, 8],
      [10, 50, 7],
      [40, 58, 6],
    ]) {
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.7, x, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pat.kind === 'stripes') {
    ctx.save();
    ctx.translate(32, 32);
    ctx.rotate(0.6);
    for (let i = -6; i <= 6; i++) ctx.fillRect(-60, i * 10 - 2.5, 120, 5);
    ctx.restore();
  } else {
    ctx.fillRect(0, 0, 64, 5);
    ctx.fillRect(0, 59, 64, 5);
    ctx.fillRect(29, 0, 6, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** A canopy texture in a parachute design (stripes, rainbow, checkers, galaxy, watermelon…). */
const chuteTexture = (o: Outfit): THREE.CanvasTexture => {
  const cols = o.chuteColors ?? [o.body, '#f1f1ee'];
  const kind = o.chute ?? 'stripes';
  const [c, ctx] = makeCanvas(256, 64);
  const n = 7;
  for (let i = 0; i < n; i++) {
    const base = kind === 'melon' ? (i === 0 || i === n - 1 ? cols[0] : cols[1]) : cols[i % cols.length];
    ctx.fillStyle = base;
    ctx.fillRect((i * 256) / n, 0, 256 / n + 1, 64);
    if (kind === 'checker') {
      ctx.fillStyle = cols[(i + 1) % cols.length];
      ctx.fillRect((i * 256) / n, 0, 256 / n + 1, 32);
    }
  }
  if (kind === 'galaxy') {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (let k = 0; k < 40; k++) ctx.fillRect((k * 97) % 256, (k * 37) % 64, 2, 2);
  } else if (kind === 'melon') {
    ctx.fillStyle = '#1d1d1d';
    for (let k = 0; k < 18; k++) ctx.fillRect(48 + ((k * 53) % 160), 10 + ((k * 23) % 44), 3, 5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

const mat = (color: string, map: THREE.Texture | null = null, extra: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color: new THREE.Color(color), map, ...extra });

/** A hat (or helmet) on a head of radius 0.13 centred at the origin. */
const hatFor = (o: Outfit): THREE.Group => {
  const g = new THREE.Group();
  const hat = o.hat ?? 'classic';
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    g.add(mesh);
    return mesh;
  };
  const shell = (r = 0.158, color = o.helmet) => add(new THREE.SphereGeometry(r, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(color), 0, 0.01, 0);
  if (hat === 'classic') {
    shell();
    if (o.band) add(new THREE.TorusGeometry(0.158, 0.022, 6, 20), mat(o.band), 0, 0.015, 0, Math.PI / 2);
  } else if (hat === 'beanie') {
    shell(0.152).scale.set(1, 1.25, 1);
    add(new THREE.SphereGeometry(0.055, 8, 6), mat('#ffffff'), 0, 0.2, 0);
  } else if (hat === 'beret') {
    add(new THREE.CylinderGeometry(0.17, 0.165, 0.06, 16), mat(o.helmet), -0.02, 0.11, 0.03, 0.12, 0, 0.08);
    add(new THREE.SphereGeometry(0.035, 8, 6), mat('#ffc83d', null, { emissive: new THREE.Color('#6b4a00') }), 0.15, 0.1, 0);
  } else if (hat === 'cap') {
    shell(0.152);
    add(new THREE.CylinderGeometry(0.13, 0.13, 0.018, 16, 1, false, 0, Math.PI), mat(shade(o.helmet, -0.18)), 0.1, 0.04, 0, 0, Math.PI / 2, 0);
  } else if (hat === 'bandana') {
    shell(0.15);
    for (const side of [-1, 1]) add(new THREE.BoxGeometry(0.16, 0.03, 0.05), mat(shade(o.helmet, -0.1)), -0.2, 0.02, side * 0.04, 0, side * 0.4, -0.3);
  } else if (hat === 'ears') {
    shell(0.152);
    for (const side of [-1, 1]) add(new THREE.ConeGeometry(0.06, 0.13, 4), mat(o.helmet), 0, 0.16, side * 0.09, side * 0.35, 0, 0);
  } else if (hat === 'horns') {
    shell(0.16);
    for (const side of [-1, 1]) add(new THREE.ConeGeometry(0.045, 0.26, 8), mat('#f3ead2'), 0, 0.12, side * 0.19, side * -1.0, 0, 0);
  } else if (hat === 'halo') {
    add(new THREE.TorusGeometry(0.17, 0.022, 8, 24), mat('#ffd84d', null, { emissive: new THREE.Color('#9a7a10') }), 0, 0.27, 0, Math.PI / 2);
  } else if (hat === 'crown') {
    add(new THREE.CylinderGeometry(0.14, 0.135, 0.09, 12, 1, true), mat('#ffd84d', null, { emissive: new THREE.Color('#5a4300'), side: THREE.DoubleSide }), 0, 0.12, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      add(new THREE.ConeGeometry(0.03, 0.08, 4), mat('#ffd84d'), Math.cos(a) * 0.13, 0.2, Math.sin(a) * 0.13);
    }
    add(new THREE.SphereGeometry(0.025, 6, 4), mat('#d23c3c'), 0.14, 0.12, 0);
  }
  return g;
};

/** You (or the champion's statue): a detailed soldier in a chosen style, with a parachute. */
export class Hero {
  readonly root = new THREE.Group();
  private torso: THREE.Mesh;
  private pack: THREE.Mesh;
  private head: THREE.Group;
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private armL: THREE.Mesh;
  private armR: THREE.Mesh;
  private gun: THREE.Mesh;
  readonly chute: THREE.Group;
  private parts = newParts();

  constructor(o: Outfit, skin = 0) {
    const tex = suitTexture(o);
    const body = mat(o.body, tex);
    const legs = mat(shade(o.body, -0.28), tex);
    this.torso = new THREE.Mesh(torsoGeo(), body);
    this.pack = new THREE.Mesh(packGeo(), mat(o.pack));
    this.head = new THREE.Group();
    this.head.add(new THREE.Mesh(headGeo(), mat(SKIN[skin % SKIN.length])));
    this.head.add(hatFor(o));
    this.legL = new THREE.Mesh(legGeo(), legs);
    this.legR = new THREE.Mesh(legGeo(), legs);
    this.armL = new THREE.Mesh(armGeo(), body);
    this.armR = new THREE.Mesh(armGeo(), body);
    this.gun = new THREE.Mesh(gunGeo(), mat('#24272c'));
    for (const part of [this.torso, this.pack, this.head, this.legL, this.legR, this.armL, this.armR, this.gun]) {
      part.matrixAutoUpdate = false;
      this.root.add(part);
    }
    this.root.matrixAutoUpdate = false;
    // The parachute, in your design, with lines down to your shoulders.
    this.chute = new THREE.Group();
    const canopy = new THREE.Mesh(canopyGeo(), new THREE.MeshLambertMaterial({ map: chuteTexture(o), side: THREE.DoubleSide }));
    this.chute.add(canopy);
    const lines = new THREE.BufferGeometry();
    const pts: number[] = [];
    for (const [cx, cz] of [
      [0.8, -2.4],
      [0.8, 2.4],
      [-0.8, -2.4],
      [-0.8, 2.4],
    ])
      pts.push(cx, -0.55, cz, 0, -3.95, cz > 0 ? 0.25 : -0.25);
    lines.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.chute.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0x333333, transparent: true, opacity: 0.6 })));
    this.chute.position.set(0, 5.4, 0);
    this.chute.visible = false;
    this.root.add(this.chute);
  }

  /** Poses the model; `chute` 0–1 is how open the parachute is. */
  update(p: Pose3, chute: number): void {
    const P = this.parts;
    pose(p, P);
    this.root.matrix.copy(P.root);
    this.root.matrixWorldNeedsUpdate = true;
    this.torso.matrix.copy(P.torso);
    this.pack.matrix.copy(P.pack);
    this.head.matrix.copy(P.head);
    this.legL.matrix.copy(P.legL);
    this.legR.matrix.copy(P.legR);
    this.armL.matrix.copy(P.armL);
    this.armR.matrix.copy(P.armR);
    this.gun.matrix.copy(P.gun);
    this.chute.visible = p.mode === 'chute' && chute > 0.02;
    if (this.chute.visible) {
      const k = Math.min(1, chute);
      this.chute.scale.set(0.3 + 0.7 * k, 0.3 + 0.7 * k, 0.15 + 0.85 * k);
      this.chute.updateMatrix();
    }
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        const mm = o.material;
        if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
        else mm.dispose();
      }
    });
  }
}

/** The four-engine cargo plane, nose along +x, about 34 m long. */
export const buildPlane = (): { group: THREE.Group; props: THREE.Mesh[] } => {
  const g = new THREE.Group();
  const body = mat('#9aa4ad');
  const dark = mat('#5c656e');
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 30, 14).rotateZ(Math.PI / 2), body);
  g.add(fus);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(2.1, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-Math.PI / 2), body);
  nose.position.x = 15;
  g.add(nose);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(2.1, 7, 14).rotateZ(Math.PI / 2), body);
  tail.position.set(-18.5, 0.6, 0);
  g.add(tail);
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8, 2.6), mat('#2b3640'));
  cockpit.position.set(14.6, 1.3, 0);
  g.add(cockpit);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.4, 40), body);
  wing.position.set(2, 1.6, 0);
  g.add(wing);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(4.5, 6.5, 0.35), body);
  fin.position.set(-19, 4.2, 0);
  g.add(fin);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.3, 13), body);
  stab.position.set(-19.5, 1.4, 0);
  g.add(stab);
  const props: THREE.Mesh[] = [];
  for (const z of [-14, -7.5, 7.5, 14]) {
    const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.85, 4, 10).rotateZ(Math.PI / 2), dark);
    eng.position.set(3.6, 1.2, z);
    g.add(eng);
    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.15, 4.2, 0.35), mat('#1d1f22', null, { transparent: true, opacity: 0.55 }));
    prop.position.set(5.7, 1.2, z);
    g.add(prop);
    props.push(prop);
  }
  return { group: g, props };
};
