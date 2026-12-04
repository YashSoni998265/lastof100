// GPU helpers for the 3D view. Each draws many small things in a single draw call, which is what
// keeps 100 players, their bullets, smoke and loot fast on a phone.
import * as THREE from 'three';

const tmpColor = new THREE.Color();

/** Parses a CSS colour ('#rrggbb' or 'rgba(r,g,b,a)') into linear RGB plus alpha. */
export const rgbaOf = (css: string, out: [number, number, number, number]): [number, number, number, number] => {
  const m = /rgba?\(([^)]+)\)/.exec(css);
  if (m) {
    const parts = m[1].split(',').map((s) => parseFloat(s));
    tmpColor.setRGB((parts[0] ?? 0) / 255, (parts[1] ?? 0) / 255, (parts[2] ?? 0) / 255, THREE.SRGBColorSpace);
    out[3] = parts.length > 3 ? (parts[3] ?? 1) : 1;
  } else {
    tmpColor.set(css);
    out[3] = 1;
  }
  out[0] = tmpColor.r;
  out[1] = tmpColor.g;
  out[2] = tmpColor.b;
  return out;
};

const quad = (): THREE.InstancedBufferGeometry => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

const inst = (g: THREE.InstancedBufferGeometry, name: string, n: number, size: number): THREE.InstancedBufferAttribute => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(name, a);
  return a;
};

/** Camera-facing soft discs: dust, smoke, fire, sparks, muzzle flashes. */
export class Billboards {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private aPos: THREE.InstancedBufferAttribute;
  private aSize: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  private max: number;
  private n = 0;

  constructor(max: number, additive: boolean) {
    this.max = max;
    this.geo = quad();
    this.aPos = inst(this.geo, 'iPos', max, 3);
    this.aSize = inst(this.geo, 'iSize', max, 1);
    this.aCol = inst(this.geo, 'iCol', max, 4);
    this.geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      fog: !additive,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute float iSize; attribute vec4 iCol;
        varying vec2 vUv; varying vec4 vCol;
        #include <fog_pars_vertex>
        void main() {
          vUv = uv; vCol = iCol;
          vec4 mvPosition = modelViewMatrix * vec4(iPos, 1.0);
          mvPosition.xy += position.xy * iSize;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec4 vCol;
        #include <fog_pars_fragment>
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = vCol.a * smoothstep(1.0, 0.35, d);
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
          #include <fog_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 6 : 5;
  }

  begin(): void {
    this.n = 0;
  }

  push(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.aPos.setXYZ(i, x, y, z);
    this.aSize.setX(i, size);
    this.aCol.setXYZW(i, r, g, b, a);
  }

  end(): void {
    this.geo.instanceCount = this.n;
    for (const a of [this.aPos, this.aSize, this.aCol]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

/** Glowing segments between two points that always face the camera: bullet tracers, lightning. */
export class Beams {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private aA: THREE.InstancedBufferAttribute;
  private aB: THREE.InstancedBufferAttribute;
  private aW: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  private max: number;
  private n = 0;

  constructor(max: number) {
    this.max = max;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo = g;
    this.aA = inst(g, 'iA', max, 3);
    this.aB = inst(g, 'iB', max, 3);
    this.aW = inst(g, 'iW', max, 1);
    this.aCol = inst(g, 'iCol', max, 4);
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 iA; attribute vec3 iB; attribute float iW; attribute vec4 iCol;
        varying float vT; varying float vS; varying vec4 vCol;
        void main() {
          vec4 va = modelViewMatrix * vec4(iA, 1.0);
          vec4 vb = modelViewMatrix * vec4(iB, 1.0);
          vec3 p = mix(va.xyz, vb.xyz, position.x);
          vec3 dir = normalize(vb.xyz - va.xyz + vec3(0.0, 0.0001, 0.0));
          vec3 side = normalize(cross(dir, normalize(p)));
          p += side * position.y * iW;
          gl_Position = projectionMatrix * vec4(p, 1.0);
          vT = position.x; vS = position.y; vCol = iCol;
        }`,
      fragmentShader: /* glsl */ `
        varying float vT; varying float vS; varying vec4 vCol;
        void main() {
          float across = 1.0 - abs(vS) * 2.0;
          float a = vCol.a * across * across * mix(0.15, 1.0, vT);
          gl_FragColor = vec4(vCol.rgb, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  begin(): void {
    this.n = 0;
  }

  push(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, r: number, g: number, b: number, a: number): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.aA.setXYZ(i, ax, ay, az);
    this.aB.setXYZ(i, bx, by, bz);
    this.aW.setX(i, w);
    this.aCol.setXYZW(i, r, g, b, a);
  }

  end(): void {
    this.geo.instanceCount = this.n;
    for (const a of [this.aA, this.aB, this.aW, this.aCol]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

/**
 * Flat marks on the ground: rings (warning circles, shock waves, the next safe zone), filled discs
 * (lightning targets) and soft blobs (shadows under people and trees).
 * `t` is the ring thickness as a fraction of the radius (1 = filled disc, 2 = soft blob).
 */
export class Decals {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private aC: THREE.InstancedBufferAttribute;
  private aR: THREE.InstancedBufferAttribute;
  private aT: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  private max: number;
  private n = 0;

  constructor(max: number, additive = false) {
    this.max = max;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    this.geo = g;
    this.aC = inst(g, 'iC', max, 3);
    this.aR = inst(g, 'iR', max, 1);
    this.aT = inst(g, 'iT', max, 1);
    this.aCol = inst(g, 'iCol', max, 4);
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      fog: !additive,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
        attribute vec3 iC; attribute float iR; attribute float iT; attribute vec4 iCol;
        varying vec2 vP; varying float vT; varying vec4 vCol;
        #include <fog_pars_vertex>
        void main() {
          vP = position.xz; vT = iT; vCol = iCol;
          vec3 w = iC + vec3(position.x * iR, 0.0, position.z * iR);
          vec4 mvPosition = modelViewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vP; varying float vT; varying vec4 vCol;
        #include <fog_pars_fragment>
        void main() {
          float d = length(vP);
          if (d > 1.0) discard;
          float a;
          if (vT > 1.5) {
            a = pow(1.0 - d, 1.2);
          } else {
            float fw = fwidth(d) * 1.5;
            float inner = 1.0 - vT;
            a = (vT >= 0.999 ? 1.0 : smoothstep(inner - fw, inner, d)) * (1.0 - smoothstep(1.0 - fw, 1.0, d));
          }
          a *= vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
          #include <fog_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  begin(): void {
    this.n = 0;
  }

  push(x: number, y: number, z: number, r: number, t: number, cr: number, cg: number, cb: number, a: number): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.aC.setXYZ(i, x, y, z);
    this.aR.setX(i, r);
    this.aT.setX(i, t);
    this.aCol.setXYZW(i, cr, cg, cb, a);
  }

  /** Number of marks so far (static layers fill once and keep them). */
  get count(): number {
    return this.n;
  }

  end(): void {
    this.geo.instanceCount = this.n;
    for (const a of [this.aC, this.aR, this.aT, this.aCol]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

/** Camera-facing pictures from an atlas (loot icons), drawn upright and lit by nothing. */
export class Icons {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private aPos: THREE.InstancedBufferAttribute;
  private aSize: THREE.InstancedBufferAttribute;
  private aCell: THREE.InstancedBufferAttribute;
  private max: number;
  private n = 0;

  constructor(max: number, atlas: THREE.Texture, cols: number) {
    this.max = max;
    this.geo = quad();
    this.aPos = inst(this.geo, 'iPos', max, 3);
    this.aSize = inst(this.geo, 'iSize', max, 1);
    this.aCell = inst(this.geo, 'iCell', max, 1);
    this.geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { atlas: { value: atlas }, cols: { value: cols } }]),
      fog: true,
      transparent: true,
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute float iSize; attribute float iCell;
        uniform float cols;
        varying vec2 vUv;
        #include <fog_pars_vertex>
        void main() {
          float cx = mod(iCell, cols);
          float cy = floor(iCell / cols);
          vUv = (vec2(cx, cols - 1.0 - cy) + uv) / cols;
          vec4 mvPosition = modelViewMatrix * vec4(iPos, 1.0);
          mvPosition.xy += position.xy * iSize;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D atlas;
        varying vec2 vUv;
        #include <fog_pars_fragment>
        void main() {
          vec4 c = texture2D(atlas, vUv);
          if (c.a < 0.35) discard;
          gl_FragColor = c;
          #include <fog_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  begin(): void {
    this.n = 0;
  }

  push(x: number, y: number, z: number, size: number, cell: number): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.aPos.setXYZ(i, x, y, z);
    this.aSize.setX(i, size);
    this.aCell.setX(i, cell);
  }

  end(): void {
    this.geo.instanceCount = this.n;
    for (const a of [this.aPos, this.aSize, this.aCell]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
