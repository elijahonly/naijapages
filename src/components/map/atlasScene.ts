import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Path,
  Points,
  PointsMaterial,
  RGBADepthPacking,
  Raycaster,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import type { GeoState, NigeriaGeo } from '../../data/geo/nigeriaGeo';
import type { GeopoliticalZoneCode } from '../../types';
import { PALETTE, ZONE_TOP, intensityFor, maxCount } from './atlasPalette';
import type { AtlasQuality, StateStat } from './atlasTypes';

/*
 * Units: the national width is 1. A state is a slab H thick; hovering lifts it, selecting lifts it further, and states with real
 * listings sit slightly higher than empty ones. Elevation is done in the vertex shader, so walls stretch and one shader program is
 * shared by every state.
 */
const H = 0.02;
const SELECT_LIFT = 0.03; // upper bound; smaller states rise less so a tall wall never hides their shape
const DATA_LIFT = 0.012;
const GROOVE = 0.0017;
const PLINTH_MARGIN = 0.036;
const PLINTH_DEPTH = 0.034;

/** The reveal: states rise out of the plinth in a west-to-east wave. */
const INTRO_SPREAD = 0.9; // seconds between the westernmost and easternmost state starting
const INTRO_RISE = 1.4; // seconds each state takes to rise
const INTRO_HOLD = 0.25; // wait after the first frame so the 3D layer has faded in before anything moves

const MIN_PHI = 0.42;
const MAX_PHI = 1.22;
const DEFAULT_PHI = 0.74;
const MAX_THETA = 0.62;
const FOV = 27;

interface QualityProfile {
  dprCap: number;
  shadows: boolean;
  shadowSize: number;
  particles: number;
  antialias: boolean;
}

const PROFILES: Record<AtlasQuality, QualityProfile> = {
  high: { dprCap: 2, shadows: true, shadowSize: 2048, particles: 70, antialias: true },
  medium: { dprCap: 1.5, shadows: true, shadowSize: 1024, particles: 28, antialias: true },
  low: { dprCap: 1, shadows: false, shadowSize: 512, particles: 0, antialias: false },
};

export interface AtlasSceneOptions {
  canvas: HTMLCanvasElement;
  geo: NigeriaGeo;
  quality: AtlasQuality;
  reducedMotion: boolean;
  /** Step quality down automatically if frames are slow. Off when quality was forced. */
  adaptive: boolean;
  zoneOf: (key: string) => GeopoliticalZoneCode | undefined;
  onHover: (key: string | null) => void;
  onSelect: (key: string | null) => void;
  /** Called after every rendered frame (labels reposition themselves here). */
  onRendered: () => void;
  onContextLost: () => void;
}

interface StateEntry {
  key: string;
  state: GeoState;
  group: Group;
  material: MeshStandardMaterial;
  depthMaterial: MeshDepthMaterial;
  grooveMaterial: MeshBasicMaterial;
  lift: { value: number };
  liftNow: number;
  base: Color;
  colour: Color;
  glow: number;
  intensity: number;
  introDelay: number;
  pick: Mesh[];
  /** World-space centre and half-size, for framing the camera. */
  cx: number;
  cz: number;
  w: number;
  d: number;
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** How far a state rises when selected, in proportion to its own size (Lagos is a sliver, Niger is vast). */
const selectLift = (w: number, d: number) => clamp(0.3 * Math.min(w, d) + 0.006, 0.012, SELECT_LIFT);
const damp = (current: number, target: number, rate: number, dt: number) => current + (target - current) * (1 - Math.exp(-rate * dt));

function patchLift(material: Material, lift: { value: number }): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLift = lift;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uLift;\nattribute float aTop;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += aTop * uLift;');
  };
  material.customProgramCacheKey = () => 'atlas-lift';
}

const toVec2 = (ring: Float32Array): Vector2[] => {
  const out: Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) out.push(new Vector2(ring[i], ring[i + 1]));
  return out;
};

function shapeOf(rings: Float32Array[]): Shape {
  const shape = new Shape(toVec2(rings[0]));
  for (let i = 1; i < rings.length; i++) shape.holes.push(new Path(toVec2(rings[i])));
  return shape;
}

/** A state's extruded body. Vertices carry `aTop` (moves with the lift) and a colour that darkens toward the foot of the walls. */
function buildBody(rings: Float32Array[]): BufferGeometry {
  const g = new ExtrudeGeometry(shapeOf(rings), { depth: H, bevelEnabled: false, curveSegments: 1, steps: 1 });
  g.rotateX(-Math.PI / 2); // shape (x, north, extrusion) -> world (x, up, -north)
  const pos = g.getAttribute('position');
  const top = new Float32Array(pos.count);
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / H;
    top[i] = t > 0.5 ? 1 : 0;
    const shade = 0.46 + 0.54 * t;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = shade;
  }
  g.setAttribute('aTop', new Float32BufferAttribute(top, 1));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  return g;
}

/** A thin dark ribbon along every ring: the groove between states, and the coastline. */
function buildGroove(rings: Float32Array[], y: number, half: number): BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  let base = 0;
  for (const ring of rings) {
    const n = ring.length / 2;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const px = ring[i * 2];
      const py = ring[i * 2 + 1];
      const p = ((i - 1 + n) % n) * 2;
      const q = ((i + 1) % n) * 2;
      let e0x = px - ring[p];
      let e0y = py - ring[p + 1];
      let e1x = ring[q] - px;
      let e1y = ring[q + 1] - py;
      const l0 = Math.hypot(e0x, e0y) || 1;
      const l1 = Math.hypot(e1x, e1y) || 1;
      e0x /= l0;
      e0y /= l0;
      e1x /= l1;
      e1y /= l1;
      const n0x = -e0y;
      const n0y = e0x;
      let mx = n0x - e1y;
      let my = n0y + e1x;
      const ml = Math.hypot(mx, my) || 1;
      mx /= ml;
      my /= ml;
      const d = half / Math.max(0.35, mx * n0x + my * n0y);
      positions.push(px + mx * d, y, -(py + my * d), px - mx * d, y, -(py - my * d));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = base + i * 2;
      const c = base + j * 2;
      index.push(a, a + 1, c, a + 1, c + 1, c);
    }
    base += n * 2;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('aTop', new Float32BufferAttribute(new Float32Array(positions.length / 3).fill(1), 1));
  g.setIndex(index);
  return g;
}

function roundedRect(w: number, d: number, r: number): Shape {
  const x = -w / 2;
  const y = -d / 2;
  const s = new Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r);
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d);
  s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** The staggered "oniko" rings of adire cloth, as a seamless tile for the plinth top. */
function adireTexture(): CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#121d48';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(150,172,255,0.13)';
  ctx.lineWidth = 2;
  for (const [cx, cy] of [
    [32, 32],
    [96, 96],
    [96, -32],
    [-32, 96],
    [32, 160],
    [160, 32],
  ]) {
    for (const r of [20, 10]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function softDot(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,236,190,1)');
  g.addColorStop(0.4, 'rgba(255,220,150,0.45)');
  g.addColorStop(1, 'rgba(255,220,150,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  return new CanvasTexture(c);
}

function contactShadow(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(1,3,10,0.7)');
  g.addColorStop(0.5, 'rgba(1,3,10,0.38)');
  g.addColorStop(1, 'rgba(1,3,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new CanvasTexture(c);
}

export class AtlasScene {
  readonly renderer: WebGLRenderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly opts: AtlasSceneOptions;
  private profile: QualityProfile;
  private quality: AtlasQuality;
  private reducedMotion: boolean;

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 8);
  private readonly world = new Group();
  private readonly entries = new Map<string, StateEntry>();
  private readonly pickMeshes: Mesh[] = [];
  private readonly raycaster = new Raycaster();
  private readonly key: DirectionalLight;
  private readonly particles: Points | null;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly tmpColour = new Color();
  private readonly listedColour = new Color(PALETTE.listed);
  private readonly stageColour = new Color(PALETTE.stage);
  private readonly tmpVec = new Vector3();

  private width = 1;
  private height = 1;
  private offsetX = 0;
  private fitRadius = 2;

  private selectedKey: string | null = null;
  private hoverKey: string | null = null;
  private externalFocus: string | null = null;

  /** Camera, in spherical coordinates around (tx, 0, tz). `goal` is where it is heading; `cur` is what is drawn. */
  private cur = { theta: 0, phi: DEFAULT_PHI, radius: 2, tx: 0, tz: 0 };
  private goal = { theta: 0, phi: DEFAULT_PHI, radius: 2, tx: 0, tz: 0 };

  private pointer: { id: number; x0: number; y0: number; x: number; y: number; moved: boolean; type: string } | null = null;
  private userTouchedAt = -1e9;

  private raf = 0;
  private active = true;
  private disposed = false;
  private lastFrame = 0;
  private lastRender = 0;
  private introStart = 0;
  private introDone = false;
  private firstFrameSeen = false;
  /** Something changed that needs drawing, even if nothing is animating (instant changes under reduced motion). */
  private dirty = true;
  private slowFrames = 0;
  private sampledFrames = 0;
  private stats: ReadonlyMap<string, StateStat> = new Map();

  constructor(opts: AtlasSceneOptions) {
    this.opts = opts;
    this.canvas = opts.canvas;
    this.quality = opts.quality;
    this.profile = PROFILES[opts.quality];
    this.reducedMotion = opts.reducedMotion;

    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: this.profile.antialias,
      alpha: true,
      powerPreference: 'default',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.28;

    this.scene.add(this.world);
    this.scene.add(new HemisphereLight(0xd3dafc, 0x1b2250, 1.6));
    this.key = new DirectionalLight(0xfff4e4, 3.1);
    this.key.position.set(-0.55, 1.25, 0.85);
    this.scene.add(this.key);
    this.scene.add(this.key.target);
    const rim = new DirectionalLight(0xe8bd6a, 1.3);
    rim.position.set(0.95, 0.4, -0.85);
    this.scene.add(rim);
    this.applyShadowSetting();

    this.buildStates();
    this.buildBase();
    this.particles = this.profile.particles > 0 && !this.reducedMotion ? this.buildParticles(this.profile.particles) : null;

    this.canvas.style.touchAction = 'pan-y';
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.onContextLost as EventListener);

    this.introStart = performance.now();
    this.introDone = this.reducedMotion;
    this.schedule();
  }

  // ---- Construction ---------------------------------------------------------------------------------------------

  private buildStates(): void {
    for (const state of this.opts.geo.states) {
      const group = new Group();
      const lift = { value: 0 };
      const zone = this.opts.zoneOf(state.key);
      const base = new Color(zone ? ZONE_TOP[zone] : ZONE_TOP.NC);

      const material = new MeshStandardMaterial({ color: base.clone(), roughness: 0.58, metalness: 0.06, vertexColors: true });
      const depthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
      const grooveMaterial = new MeshBasicMaterial({ color: PALETTE.groove, side: DoubleSide, toneMapped: false });
      patchLift(material, lift);
      patchLift(depthMaterial, lift);
      patchLift(grooveMaterial, lift);
      this.disposables.push(material, depthMaterial, grooveMaterial);

      const pick: Mesh[] = [];
      for (const rings of state.polygons) {
        const body = new Mesh(buildBody(rings), material);
        body.customDepthMaterial = depthMaterial;
        body.castShadow = true;
        body.receiveShadow = true;
        body.userData.key = state.key;
        group.add(body);

        const groove = new Mesh(buildGroove(rings, H + 0.0003, GROOVE / 2), grooveMaterial);
        groove.userData.key = state.key;
        group.add(groove);

        const flat = new Mesh(new ShapeGeometry(shapeOf(rings), 1), new MeshBasicMaterial({ side: DoubleSide, visible: false }));
        flat.geometry.rotateX(-Math.PI / 2);
        flat.position.y = H + 0.014;
        flat.userData.key = state.key;
        group.add(flat);
        pick.push(flat);
        this.pickMeshes.push(flat);

        this.disposables.push(body.geometry, groove.geometry, flat.geometry, flat.material as Material);
      }

      const [minX, minY, maxX, maxY] = state.bbox;
      const entry: StateEntry = {
        key: state.key,
        state,
        group,
        material,
        depthMaterial,
        grooveMaterial,
        lift,
        liftNow: 0,
        base,
        colour: base.clone(),
        glow: 0,
        intensity: 0,
        introDelay: (state.centroid[0] + 0.5) * INTRO_SPREAD,
        pick,
        cx: (minX + maxX) / 2,
        cz: -(minY + maxY) / 2,
        w: maxX - minX,
        d: maxY - minY,
      };
      this.entries.set(state.key, entry);
      this.world.add(group);
    }
  }

  private buildBase(): void {
    const [minX, minY, maxX, maxY] = this.opts.geo.meta.bounds;
    const w = maxX - minX + PLINTH_MARGIN * 2;
    const d = maxY - minY + PLINTH_MARGIN * 2;

    const tex = adireTexture();
    tex.repeat.set(w / 0.06, d / 0.06);
    const plinthGeo = new ExtrudeGeometry(roundedRect(w, d, 0.05), {
      depth: PLINTH_DEPTH,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 1,
      curveSegments: 8,
    });
    plinthGeo.rotateX(-Math.PI / 2);
    plinthGeo.translate(0, -PLINTH_DEPTH - 0.0002, 0);
    const plinthMat = new MeshStandardMaterial({ map: tex, color: 0xffffff, roughness: 0.78, metalness: 0.04 });
    const plinth = new Mesh(plinthGeo, plinthMat);
    plinth.receiveShadow = true;
    this.world.add(plinth);

    const shadowTex = contactShadow();
    const shadow = new Mesh(
      new CircleGeometry(1, 48),
      new MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, toneMapped: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(w * 0.95, d * 0.95, 1);
    shadow.position.y = -PLINTH_DEPTH - 0.004;
    this.world.add(shadow);

    this.disposables.push(tex, plinthGeo, plinthMat, shadowTex, shadow.geometry, shadow.material as Material);
  }

  private buildParticles(count: number): Points {
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 1.5;
      positions[i * 3 + 1] = 0.04 + Math.random() * 0.55;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const map = softDot();
    const mat = new PointsMaterial({
      map,
      size: 7,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    });
    const points = new Points(geo, mat);
    points.frustumCulled = false;
    this.scene.add(points);
    this.disposables.push(geo, map, mat);
    return points;
  }

  private applyShadowSetting(): void {
    const on = this.profile.shadows;
    this.renderer.shadowMap.enabled = on;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.key.castShadow = on;
    if (on) {
      const s = this.key.shadow;
      s.mapSize.set(this.profile.shadowSize, this.profile.shadowSize);
      s.camera.left = -0.72;
      s.camera.right = 0.72;
      s.camera.top = 0.62;
      s.camera.bottom = -0.62;
      s.camera.near = 0.2;
      s.camera.far = 4;
      s.bias = -0.0005;
      s.normalBias = 0.003;
      s.radius = 3;
      s.map?.dispose();
      s.map = null;
    }
  }

  // ---- Public API -----------------------------------------------------------------------------------------------

  setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.profile.dprCap));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.applyViewOffset();
    this.fitRadius = this.computeFit();
    if (!this.selectedKey) this.goal.radius = this.fitRadius;
    this.cur.radius = this.reducedMotion || !this.firstFrameSeen ? this.goal.radius : this.cur.radius;
    this.invalidate();
  }

  /** Shifts the map sideways within the canvas (fraction of width; positive moves it right) to make room for text. */
  setLayout(offsetX: number): void {
    this.offsetX = offsetX;
    this.applyViewOffset();
    this.invalidate();
  }

  setStats(stats: ReadonlyMap<string, StateStat>): void {
    this.stats = stats;
    const peak = maxCount(stats);
    for (const e of this.entries.values()) e.intensity = intensityFor(stats.get(e.key), peak);
    this.invalidate();
  }

  setSelected(key: string | null): void {
    if (key === this.selectedKey) return;
    this.selectedKey = key && this.entries.has(key) ? key : null;
    this.frameSelection();
    this.invalidate();
  }

  /** Highlights a state without selecting it (keyboard navigation). */
  setFocus(key: string | null): void {
    this.externalFocus = key && this.entries.has(key) ? key : null;
    this.invalidate();
  }

  zoomBy(factor: number): void {
    this.goal.radius = MathUtils.clamp(this.goal.radius * factor, this.fitRadius * 0.28, this.fitRadius * 1.25);
    this.markUser();
    this.invalidate();
  }

  resetView(): void {
    this.goal.theta = 0;
    this.goal.phi = DEFAULT_PHI;
    this.frameSelection();
    this.invalidate();
  }

  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (active) {
      this.lastFrame = performance.now();
      this.schedule();
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) this.introDone = true;
    this.invalidate();
  }

  /** Pixel position (inside the canvas) of a state's label anchor, or null if it is behind the camera. */
  project(key: string): { x: number; y: number } | null {
    const e = this.entries.get(key);
    if (!e) return null;
    const v = this.tmpVec.set(e.state.anchor[0], H + this.effectiveLift(e) + 0.004, -e.state.anchor[1]);
    this.world.localToWorld(v);
    v.project(this.camera);
    if (v.z > 1) return null;
    return { x: (v.x * 0.5 + 0.5) * this.width, y: (-v.y * 0.5 + 0.5) * this.height };
  }

  dispose(): void {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost as EventListener);
    for (const d of this.disposables) d.dispose();
    this.key.shadow.map?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // ---- Camera ---------------------------------------------------------------------------------------------------

  private applyViewOffset(): void {
    if (this.offsetX === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(this.width, this.height, -this.offsetX * this.width, 0, this.width, this.height);
    this.camera.updateProjectionMatrix();
  }

  /** Camera distance at which a box of the given world size (plus margin) fits the viewport. */
  private fitFor(w: number, d: number, phi: number, margin: number): number {
    const tanV = Math.tan(MathUtils.degToRad(FOV) / 2);
    const needW = (w / 2) * (1 + margin);
    const needH = ((d * Math.cos(phi) + 0.06) / 2) * (1 + margin);
    return Math.max(needW / (tanV * this.camera.aspect), needH / tanV);
  }

  /**
   * Camera distance at which the whole plinth fits the canvas, found by projecting its real corners through a probe camera
   * (perspective makes the near edge look bigger, so a closed-form guess is always wrong). A sideways layout offset is allowed for.
   */
  private computeFit(): number {
    const [minX, minY, maxX, maxY] = this.opts.geo.meta.bounds;
    const hw = (maxX - minX) / 2 + PLINTH_MARGIN;
    const hd = (maxY - minY) / 2 + PLINTH_MARGIN;
    const corners: Vector3[] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [-PLINTH_DEPTH, H]) corners.push(new Vector3(sx * hw, y, sz * hd));

    const probe = new PerspectiveCamera(FOV, this.camera.aspect, 0.1, 8);
    const limit = 0.965;
    const shift = this.offsetX * 2; // NDC units
    let r = 2;
    for (let i = 0; i < 6; i++) {
      probe.position.set(0, r * Math.cos(DEFAULT_PHI), r * Math.sin(DEFAULT_PHI));
      probe.lookAt(0, 0, 0);
      probe.updateMatrixWorld();
      probe.updateProjectionMatrix();
      let lo = Infinity;
      let hi = -Infinity;
      let bottom = Infinity;
      let top = -Infinity;
      for (const c of corners) {
        const p = c.clone().project(probe);
        lo = Math.min(lo, p.x);
        hi = Math.max(hi, p.x);
        bottom = Math.min(bottom, p.y);
        top = Math.max(top, p.y);
      }
      const scale = Math.max((hi + shift) / limit, (-lo - shift) / limit, top / limit, -bottom / limit);
      if (Math.abs(scale - 1) < 0.004) break;
      r *= scale;
    }
    return r;
  }

  private frameSelection(): void {
    const e = this.selectedKey ? this.entries.get(this.selectedKey) : null;
    if (e) {
      this.goal.tx = e.cx;
      this.goal.tz = e.cz;
      this.goal.theta = MathUtils.clamp(this.goal.theta, -0.25, 0.25);
      this.goal.phi = Math.min(this.goal.phi, 0.68);
      const fit = this.fitFor(Math.max(e.w, 0.17), Math.max(e.d, 0.17), this.goal.phi, 1.15);
      this.goal.radius = MathUtils.clamp(fit, this.fitRadius * 0.3, this.fitRadius);
    } else {
      this.goal.tx = 0;
      this.goal.tz = 0;
      this.goal.radius = this.fitRadius;
    }
    if (this.reducedMotion) Object.assign(this.cur, this.goal);
  }

  private markUser(): void {
    this.userTouchedAt = performance.now();
  }

  // ---- Picking --------------------------------------------------------------------------------------------------

  private pick(clientX: number, clientY: number, touch: boolean): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    this.raycaster.setFromCamera(new Vector2((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1), this.camera);
    const hit = this.raycaster.intersectObjects(this.pickMeshes, false)[0];
    let key: string | null = (hit?.object.userData.key as string | undefined) ?? null;

    // Tiny states (FCT, Lagos, Ekiti…) get a forgiving tap radius, so they are reachable without a magnifying glass.
    const tolerance = touch ? 26 : 12;
    let best = key ? this.distanceToAnchor(key, px, py, rect) : Infinity;
    for (const e of this.entries.values()) {
      if (e.state.area > 0.0046 || e.key === key) continue;
      const d = this.distanceToAnchor(e.key, px, py, rect);
      if (d < tolerance && d < best) {
        best = d;
        key = e.key;
      }
    }
    return key;
  }

  private distanceToAnchor(key: string, px: number, py: number, rect: DOMRect): number {
    const p = this.project(key);
    if (!p) return Infinity;
    return Math.hypot((p.x / this.width) * rect.width - px, (p.y / this.height) * rect.height - py);
  }

  private updateHover(clientX: number, clientY: number): void {
    const key = this.pick(clientX, clientY, false);
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      this.canvas.style.cursor = key ? 'pointer' : 'grab';
      this.opts.onHover(key);
      this.invalidate();
    }
  }

  // ---- Input ----------------------------------------------------------------------------------------------------

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.pointer = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, type: e.pointerType };
    this.canvas.setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent): void => {
    const p = this.pointer;
    if (p && p.id === e.pointerId) {
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (!p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 6) {
        p.moved = true;
        this.canvas.style.cursor = 'grabbing';
      }
      if (p.moved) {
        this.goal.theta = MathUtils.clamp(this.goal.theta - dx * 0.005, -MAX_THETA, MAX_THETA);
        if (p.type === 'mouse') this.goal.phi = MathUtils.clamp(this.goal.phi - dy * 0.004, MIN_PHI, MAX_PHI);
        this.markUser();
        this.invalidate();
      }
      return;
    }
    if (e.pointerType === 'mouse') this.updateHover(e.clientX, e.clientY);
  };

  private onPointerUp = (e: PointerEvent): void => {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    this.canvas.releasePointerCapture?.(e.pointerId);
    this.canvas.style.cursor = this.hoverKey ? 'pointer' : 'grab';
    if (!p.moved) {
      const key = this.pick(e.clientX, e.clientY, p.type === 'touch');
      this.opts.onSelect(key && key === this.selectedKey ? null : key);
    }
  };

  private onPointerCancel = (e: PointerEvent): void => {
    if (this.pointer?.id === e.pointerId) this.pointer = null;
  };

  private onPointerLeave = (): void => {
    if (this.hoverKey) {
      this.hoverKey = null;
      this.opts.onHover(null);
      this.invalidate();
    }
  };

  /** Page scroll is never hijacked. Pinch gestures and Ctrl/⌘ + wheel zoom the map. */
  private onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    this.zoomBy(Math.exp(e.deltaY * 0.004));
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.opts.onContextLost();
  };

  // ---- Loop -----------------------------------------------------------------------------------------------------

  private invalidate(): void {
    this.dirty = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.raf || this.disposed || !this.active) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private get idleMotion(): boolean {
    return !this.reducedMotion && this.quality !== 'low' && this.introDone;
  }

  private effectiveLift(e: StateEntry): number {
    return e.liftNow + this.introLift(e);
  }

  private introLift(e: StateEntry): number {
    if (this.introDone) return 0;
    const t = MathUtils.clamp((performance.now() - this.introStart) / 1000 - e.introDelay, 0, INTRO_RISE) / INTRO_RISE;
    return -H * 0.97 * (1 - ease(t));
  }

  private frame = (now: number): void => {
    this.raf = 0;
    if (this.disposed || !this.active) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - (this.lastFrame || now - 16)) / 1000));
    this.lastFrame = now;

    const animating = this.update(dt, now);
    const interactiveIdle = now - this.userTouchedAt < 5000;
    const swaying = this.idleMotion && !interactiveIdle;
    const wantsRender = animating || this.dirty || (this.idleMotion && now - this.lastRender >= 33) || !this.firstFrameSeen;

    if (wantsRender) {
      if (animating) this.sampleFrameCost(now - this.lastRender);
      this.render(now, swaying);
      this.lastRender = now;
      this.dirty = false;
    }
    if (animating || this.idleMotion || !this.firstFrameSeen) this.schedule();
  };

  /** Eases everything toward its target. Returns true while anything is still moving. */
  private update(dt: number, now: number): boolean {
    let moving = false;
    const rate = this.reducedMotion ? 1000 : 1;

    if (!this.introDone) {
      moving = true;
      const elapsed = (now - this.introStart) / 1000;
      if (this.firstFrameSeen && elapsed > INTRO_SPREAD + INTRO_RISE + 0.1) {
        this.introDone = true;
        for (const e of this.entries.values()) e.lift.value = e.liftNow;
      }
    }

    const dim = this.selectedKey !== null;
    const active = this.externalFocus ?? this.hoverKey;

    for (const e of this.entries.values()) {
      const selected = e.key === this.selectedKey;
      const hovered = e.key === active && !selected;
      const raise = selectLift(e.w, e.d);
      const targetLift = e.intensity * DATA_LIFT + (selected ? raise : hovered ? raise * 0.55 : 0);
      const nextLift = damp(e.liftNow, targetLift, 11 * rate, dt);
      if (Math.abs(nextLift - targetLift) > 0.00008) moving = true;
      e.liftNow = Math.abs(nextLift - targetLift) < 0.00008 ? targetLift : nextLift;
      e.lift.value = e.liftNow + this.introLift(e);

      // Colour: zone tint, a jade tint for real listings, dimmed when something else is selected, brass when active.
      const t = this.tmpColour.copy(e.base).lerp(this.listedColour, e.intensity * 0.7);
      if (dim && !selected) t.lerp(this.stageColour, 0.5);
      if (hovered) t.set(PALETTE.hoverTop);
      if (selected) t.set(PALETTE.selectedTop);
      const k = 1 - Math.exp(-9 * rate * dt);
      e.colour.lerp(t, k);
      if (Math.abs(e.colour.r - t.r) + Math.abs(e.colour.g - t.g) + Math.abs(e.colour.b - t.b) > 0.004) moving = true;
      e.material.color.copy(e.colour);

      const targetGlow = selected ? 0.12 : hovered ? 0.09 : 0;
      e.glow = damp(e.glow, targetGlow, 10 * rate, dt);
      if (Math.abs(e.glow - targetGlow) > 0.003) moving = true;
      e.material.emissive.copy(e.colour).multiplyScalar(e.glow);
    }

    // Camera
    const c = this.cur;
    const g = this.goal;
    const cameraRate = 5.5 * rate;
    for (const k of ['theta', 'phi', 'radius', 'tx', 'tz'] as const) {
      const next = damp(c[k], g[k], cameraRate, dt);
      const eps = k === 'radius' ? 0.0004 : 0.0003;
      if (Math.abs(next - g[k]) > eps) moving = true;
      c[k] = Math.abs(next - g[k]) <= eps ? g[k] : next;
    }

    // Drifting dust motes
    if (this.particles) {
      const pos = this.particles.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + dt * (0.012 + (i % 5) * 0.004);
        if (y > 0.62) y = 0.03;
        pos.setY(i, y);
        pos.setX(i, pos.getX(i) + Math.sin(now / 3000 + i) * dt * 0.006);
      }
      pos.needsUpdate = true;
    }
    return moving;
  }

  private render(now: number, swaying: boolean): void {
    const c = this.cur;
    const sway = swaying ? Math.sin(now / 1000 * 0.32) * 0.05 : 0;
    const theta = c.theta + sway;
    const sinPhi = Math.sin(c.phi);
    this.camera.position.set(c.tx + c.radius * sinPhi * Math.sin(theta), c.radius * Math.cos(c.phi), c.tz + c.radius * sinPhi * Math.cos(theta));
    this.camera.lookAt(c.tx, 0, c.tz);

    // The key light drifts slowly, so highlights slide across the walls.
    if (this.idleMotion) {
      this.key.position.x = -0.55 + Math.sin(now / 1000 * 0.18) * 0.3;
    }

    this.renderer.render(this.scene, this.camera);
    this.opts.onRendered();
    if (!this.firstFrameSeen) {
      this.firstFrameSeen = true;
      this.introStart = performance.now() + INTRO_HOLD * 1000;
    }
  }

  /** If the first second of animation is slow, step quality down once rather than stutter. */
  private sampleFrameCost(interval: number): void {
    if (!this.opts.adaptive || this.quality === 'low' || interval <= 0 || interval > 500) return;
    this.sampledFrames += 1;
    if (this.sampledFrames < 10) return; // ignore shader compilation hitches
    if (interval > 46) this.slowFrames += 1;
    if (this.sampledFrames >= 46) {
      if (this.slowFrames > 20) this.degrade();
      this.sampledFrames = 10;
      this.slowFrames = 0;
    }
  }

  private degrade(): void {
    this.quality = this.quality === 'high' ? 'medium' : 'low';
    this.profile = PROFILES[this.quality];
    this.applyShadowSetting();
    if (this.particles) this.particles.visible = this.profile.particles > 0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.profile.dprCap));
    this.renderer.setSize(this.width, this.height, false);
  }
}
