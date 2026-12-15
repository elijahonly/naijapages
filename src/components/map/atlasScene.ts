import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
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
  PlaneGeometry,
  Points,
  PointsMaterial,
  RGBADepthPacking,
  Raycaster,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { STATE_CAPITALS } from '../../data/geo/capitals';
import { projectLonLat, type GeoState, type NigeriaGeo } from '../../data/geo/nigeriaGeo';
import type { GeopoliticalZoneCode } from '../../types';
import { nationalOutline, rotateLoopTo, simplifyLoop } from './atlasOutline';
import { PALETTE, ZONE_TOP, intensityFor, maxCount } from './atlasPalette';
import type { AtlasActivation, AtlasQuality, StateStat } from './atlasTypes';
import { DOUBLE_TAP_MS, stateZoom, zoomProgress, type Direction } from './atlasNavigation';

/*
 * Units: the national width is 1. A state is a slab H thick; hovering lifts it, selecting lifts it further, and states with real
 * listings sit slightly higher than empty ones. Elevation is done in the vertex shader, so walls stretch and one shader program is
 * shared by every state.
 */
const H = 0.046;
const SELECT_LIFT = 0.03; // upper bound; smaller states rise less so a tall wall never hides their shape
const DATA_LIFT = 0.012;
const DETAIL_LIFT = 0.022;
const GROOVE = 0.0026;
const MAP_MARGIN = 0.015;
const SHADOW_DEPTH = 0.032;

/*
 * The opening shot, in seconds from the moment the 3D layer has faded in over the flat poster. The camera starts overhead,
 * where the scene matches the 2D poster, and swoops down into the three-quarter view; meanwhile the states extrude from the
 * base in a ripple that spreads out from Abuja, each one landing with a flash of brass, the city lights come on behind the
 * wave, and a light traces the border from Lagos all the way round the country.
 */
const INTRO_HOLD = 0.14;
const INTRO_CAMERA = 1.65;
const INTRO_SPREAD = 1.15; // seconds per map unit as the rise travels outward from Abuja
const INTRO_RISE = 0.8; // seconds each state takes to rise
const INTRO_TRACE_START = 0.15;
const INTRO_TRACE = 1.75;
/** States start flat, their tops just above the base (as on the poster), then extrude. */
const INTRO_START_LIFT = 0.001 - H;
const START_PHI = 0.1;
const START_SPIN = -0.16;

/* Life after the intro (never under reduced motion or on the low-power profile). */
const COMET_LOOP = 15; // seconds for the spark to run once round the border
const RIPPLE_GAP: [number, number] = [1.2, 2.5];
const PARALLAX_THETA = 0.055;
const PARALLAX_PHI = 0.028;
const SWAY = 0.06;

/* Glows, in map units. */
const BORDER_GLOW = 0.019; // halo spilling onto the base outside the national border
const CURTAIN = 0.032; // height of the low curtain of light that stands along the border
const EDGE_GLOW = 0.0034; // half-width of the outline around a hovered or selected state
const LIGHT_SIZE = 12; // a city light's size in CSS pixels at the default view

/* Lift is a lightly under-damped spring, so a state pops up with the smallest bounce. */
const SPRING_K = 210;
const SPRING_C = 2 * 0.62 * Math.sqrt(SPRING_K);

const MIN_PHI = 0.42;
const MAX_PHI = 1.22;
const DEFAULT_PHI = 0.64;
const MAX_THETA = 0.62;
const FOV = 27;

interface QualityProfile {
  dprCap: number;
  shadows: boolean;
  shadowSize: number;
  particles: number;
  antialias: boolean;
  ripples: boolean;
}

const PROFILES: Record<AtlasQuality, QualityProfile> = {
  high: { dprCap: 2, shadows: true, shadowSize: 2048, particles: 80, antialias: true, ripples: true },
  medium: { dprCap: 1.5, shadows: true, shadowSize: 1024, particles: 32, antialias: true, ripples: true },
  low: { dprCap: 1, shadows: false, shadowSize: 512, particles: 0, antialias: false, ripples: false },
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
  onActivate: AtlasActivation;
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
  liftVel: number;
  /** Offset applied during the intro (negative while the state is still sunk into the base). */
  introOffset: number;
  base: Color;
  colour: Color;
  glow: number;
  /** 0..1 strength of the glowing outline (hover, selection). */
  edge: number;
  edgeMesh: Mesh<BufferGeometry, ShaderMaterial> | null;
  intensity: number;
  introDelay: number;
  pick: Mesh[];
  /** The state capital in map units, where its city light, ripples and data beam sit. */
  capital: [number, number];
  lightIndex: number;
  twinkleRate: number;
  twinklePhase: number;
  beam: Mesh<BufferGeometry, ShaderMaterial> | null;
  /** World-space centre and half-size, for framing the camera. */
  cx: number;
  cz: number;
  w: number;
  d: number;
}

interface Ripple {
  mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  key: string | null;
  start: number;
  life: number;
  size: number;
  strength: number;
  /** Ambient ripples ride the idle frame rate; ones caused by the visitor ask for full-rate frames. */
  ambient: boolean;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = (t: number) => {
  const s = 1.45;
  return 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
};
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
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
  const normals = g.getAttribute('normal');
  const top = new Float32Array(pos.count);
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / H;
    top[i] = t > 0.5 ? 1 : 0;
    // A soft north-west light across the whole country, with darker sides for depth.
    const surface = t > 0.5 && normals.getY(i) > 0.5;
    const shade = surface
      ? 0.7 - 0.42 * pos.getX(i) - 0.48 * pos.getZ(i)
      : 0.055 + 0.45 * t;
    col[i * 3] = shade;
    col[i * 3 + 1] = shade;
    col[i * 3 + 2] = surface ? shade : shade + 0.16;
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

/**
 * A flat strip that follows closed loops at height `y`, spanning `inner` to `outer`: signed distances to the right of the
 * direction of travel, which (land always on the left) means positive is outward. Carries `aSide` (`sideFrom` → 1 across the
 * strip) and `aDist` (0 → 1 along each loop, the first vertex repeated at the end so the seam does not smear).
 * With a `height`, the strip stands upright instead, `outer` away from the loop, and `aSide` runs from bottom to top.
 */
function buildRibbon(loops: Float32Array[], y: number, inner: number, outer: number, sideFrom: number, height = 0): BufferGeometry {
  const positions: number[] = [];
  const side: number[] = [];
  const dist: number[] = [];
  const index: number[] = [];
  let base = 0;
  for (const loop of loops) {
    const n = loop.length / 2;
    if (n < 3) continue;
    const cum = new Float32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      const a = i - 1;
      const b = i % n;
      cum[i] = cum[i - 1] + Math.hypot(loop[b * 2] - loop[a * 2], loop[b * 2 + 1] - loop[a * 2 + 1]);
    }
    const total = cum[n] || 1;
    for (let k = 0; k <= n; k++) {
      const i = k % n;
      const px = loop[i * 2];
      const py = loop[i * 2 + 1];
      const p = ((i - 1 + n) % n) * 2;
      const q = ((i + 1) % n) * 2;
      let e0x = px - loop[p];
      let e0y = py - loop[p + 1];
      let e1x = loop[q] - px;
      let e1y = loop[q + 1] - py;
      const l0 = Math.hypot(e0x, e0y) || 1;
      const l1 = Math.hypot(e1x, e1y) || 1;
      e0x /= l0;
      e0y /= l0;
      e1x /= l1;
      e1y /= l1;
      // Right-hand normals of the two edges, averaged into a mitre and lengthened at corners, but only a little: the
      // delta's creeks would otherwise throw long spikes of light.
      const r0x = e0y;
      const r0y = -e0x;
      let mx = r0x + e1y;
      let my = r0y - e1x;
      const ml = Math.hypot(mx, my) || 1;
      mx /= ml;
      my /= ml;
      const s = 1 / Math.max(0.66, mx * r0x + my * r0y);
      if (height > 0) {
        // A vertical strip instead: standing at `outer` from the loop, from y up to y + height.
        const ox = px + mx * outer * s;
        const oy = -(py + my * outer * s);
        positions.push(ox, y, oy, ox, y + height, oy);
      } else {
        positions.push(px + mx * inner * s, y, -(py + my * inner * s), px + mx * outer * s, y, -(py + my * outer * s));
      }
      side.push(sideFrom, 1);
      const t = cum[k] / total;
      dist.push(t, t);
    }
    for (let k = 0; k < n; k++) {
      const a = base + k * 2;
      const c = base + (k + 1) * 2;
      index.push(a, a + 1, c, a + 1, c + 1, c);
    }
    base += (n + 1) * 2;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('aSide', new Float32BufferAttribute(side, 1));
  g.setAttribute('aDist', new Float32BufferAttribute(dist, 1));
  g.setIndex(index);
  return g;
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

// ---- Light-effect materials. All additive, none write depth, all convert to the output colour space. ----------------

const GLOW = { transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false, side: DoubleSide } as const;

/** The national border's light: a halo on the base, or (`curtain`) a low veil of light standing along the border. */
function borderMaterial(curtain: boolean): ShaderMaterial {
  return new ShaderMaterial({
    ...GLOW,
    defines: curtain ? { CURTAIN: 1 } : {},
    uniforms: {
      uColor: { value: new Color(PALETTE.border) },
      uHot: { value: new Color(PALETTE.borderHot) },
      uProgress: { value: 0 },
      uComet: { value: 0 },
      uCometOn: { value: 0 },
      uIntensity: { value: 0.38 },
    },
    vertexShader: /* glsl */ `
      attribute float aSide;
      attribute float aDist;
      varying float vSide;
      varying float vDist;
      void main() {
        vSide = aSide;
        vDist = aDist;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uHot;
      uniform float uProgress;
      uniform float uComet;
      uniform float uCometOn;
      uniform float uIntensity;
      varying float vSide;
      varying float vDist;
      void main() {
        float drawn = uProgress >= 1.0 ? 1.0 : 1.0 - smoothstep(uProgress - 0.005, uProgress, vDist);
        if (drawn <= 0.0) discard;
        float tracing = 1.0 - step(0.999, uProgress);
        float head = tracing * exp(-pow((uProgress - vDist) / 0.016, 2.0));
        float d = abs(fract(vDist - uComet + 0.5) - 0.5);
        float comet = uCometOn * exp(-pow(d / 0.018, 2.0));
        #ifdef CURTAIN
          float fade = pow(max(1.0 - vSide, 0.0), 2.6);
          float glow = fade * 0.34 * uIntensity;
          float spark = fade * (head * 1.6 + comet * 1.25);
        #else
          float core = exp(-(vSide * vSide) / 0.006);
          float halo = pow(max(1.0 - vSide, 0.0), 1.7);
          float glow = (core * 0.9 + halo * 0.75) * uIntensity;
          float spark = core * (head * 2.4 + comet * 1.6) + halo * (head * 0.8 + comet * 0.55);
        #endif
        // Fade alpha too. Without a solid base an opaque black edge would mask the background.
        gl_FragColor = vec4((uColor * glow + uHot * spark) * drawn, min(1.0, (glow + spark) * 2.0 * drawn));
        #include <colorspace_fragment>
      }`,
  });
}

/** One reusable arc connects the four labelled cities in turn. Bend the tube and animate a short
 * light trail on the GPU, keeping both ends attached to the raised surfaces as the camera turns. */
const CITY_TOUR = ['lagos', 'fct', 'kano', 'rivers'];

function cityArc() {
  const geometry = new CylinderGeometry(1, 1, 1, 6, 48, true);
  const material = new ShaderMaterial({
    ...GLOW,
    uniforms: { uFrom: { value: new Vector3() }, uTo: { value: new Vector3() }, uPhase: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform vec3 uFrom, uTo;
      uniform float uPhase;
      varying float vT;
      void main() {
        float t = uv.y;
        vT = t;
        float height = 0.34 * length(uTo.xz - uFrom.xz);
        vec3 p = mix(uFrom, uTo, t);
        p.y += 4.0 * height * t * (1.0 - t);
        vec3 along = normalize(uTo - uFrom + vec3(0., 4.0 * height * (1.0 - 2.0 * t), 0.));
        vec3 side = normalize(cross(along, vec3(0., 1., 0.)));
        float head = 1.0 - smoothstep(0.0, 0.022, abs(t - uPhase));
        p += (0.0016 + head * 0.004) * (position.x * side + position.z * cross(side, along));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uPhase;
      varying float vT;
      void main() {
        float d = uPhase - vT;
        float tail = smoothstep(-0.014, 0., d) * (1.0 - smoothstep(0., 0.62, d));
        float head = 1.0 - smoothstep(0., 0.042, abs(d));
        gl_FragColor = vec4(mix(vec3(0.30, 1., 0.81), vec3(1., 0.78, 0.35), head), 0.32 * tail + 0.55 * head);
        #include <colorspace_fragment>
      }`,
  });
  const arc = new Mesh(geometry, material);
  arc.frustumCulled = false;
  arc.visible = false;
  return arc;
}

function edgeMaterial(lift: { value: number }): ShaderMaterial {
  return new ShaderMaterial({
    ...GLOW,
    uniforms: { uLift: lift, uColor: { value: new Color(PALETTE.edge) }, uIntensity: { value: 0 }, uSpark: { value: -1 } },
    vertexShader: /* glsl */ `
      uniform float uLift;
      attribute float aSide, aDist;
      varying float vSide, vDist;
      void main() {
        vSide = aSide;
        vDist = aDist;
        vec3 p = position;
        p.y += uLift;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity, uSpark;
      varying float vSide, vDist;
      void main() {
        float d = abs(fract(vDist - uSpark + 0.5) - 0.5);
        float spark = uSpark < 0.0 ? 0.0 : 1.0 - smoothstep(0.0, 0.044, d);
        float a = exp(-vSide * vSide * 4.5) * (uIntensity + spark);
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
  });
}

function lightsMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...GLOW,
    uniforms: { uScale: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute vec3 aColor;
      uniform float uScale;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        vAlpha = aAlpha;
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.001), 0.0, 120.0);
        // Slide the sprite toward the eye along its own sight line: it stays where it is on screen, but the state surface just
        // in front of it no longer cuts the bottom half of the glow off.
        float dist = length(mv.xyz);
        mv.xyz *= max(dist - 0.03, 0.001) / max(dist, 0.001);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0 || vAlpha <= 0.001) discard;
        float core = smoothstep(0.36, 0.0, r);
        float halo = pow(1.0 - r, 2.3);
        vec3 c = vColor * (halo * 0.6 + core * 0.85) + vec3(1.0, 0.97, 0.9) * core * core * 0.75;
        gl_FragColor = vec4(c, vAlpha * min(1.0, length(c) * 8.0));
        #include <colorspace_fragment>
      }`,
  });
}

function rippleMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...GLOW,
    uniforms: { uColor: { value: new Color(PALETTE.ripple) }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float r = length(vUv * 2.0 - 1.0);
        if (r > 1.0) discard;
        float ring = smoothstep(0.7, 0.94, r) * (1.0 - smoothstep(0.94, 1.0, r));
        float fill = 0.12 * pow(1.0 - r, 1.5);
        gl_FragColor = vec4(uColor, (ring * 0.75 + fill) * uOpacity);
        #include <colorspace_fragment>
      }`,
  });
}

function beamMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    ...GLOW,
    uniforms: { uColor: { value: new Color(PALETTE.listedLight) }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vH;
      varying float vFacing;
      void main() {
        vH = position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        // Brightest down the middle of the column, soft at its sides, so it reads as a shaft of light, not a rod.
        vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vH;
      varying float vFacing;
      void main() {
        float a = pow(1.0 - clamp(vH, 0.0, 1.0), 1.8) * pow(vFacing, 1.6) * uOpacity;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
  });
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
  private readonly tmpColour2 = new Color();
  private readonly listedColour = new Color(PALETTE.listed);
  private readonly stageColour = new Color(PALETTE.stage);
  private readonly flashColour = new Color(PALETTE.flash);
  private readonly lightColour = new Color(PALETTE.cityLight);
  private readonly capitalColour = new Color(PALETTE.capitalLight);
  private readonly listedLightColour = new Color(PALETTE.listedLight);
  private readonly brassColour = new Color(PALETTE.edge);
  private readonly rippleColour = new Color(PALETTE.ripple);
  private readonly tmpVec = new Vector3();

  private readonly borders: Array<Mesh<BufferGeometry, ShaderMaterial>> = [];
  private lights!: Points<BufferGeometry, ShaderMaterial>;
  private readonly ripples: Ripple[] = [];
  private arc?: ReturnType<typeof cityArc>;
  private beamGeometry: CylinderGeometry | null = null;

  private width = 1;
  private height = 1;
  private offsetX = 0;
  private fitRadius = 2;
  /** Camera distance for the overhead opening frame. */
  private introRadius = 2;

  private readonly detail: boolean;
  private entering = false;
  private selectedKey: string | null = null;
  private hoverKey: string | null = null;
  private externalFocus: string | null = null;

  /** Camera, in spherical coordinates around (tx, 0, tz). `goal` is where it is heading; `cur` is what is drawn. */
  private cur = { theta: 0, phi: DEFAULT_PHI, radius: 2, tx: 0, tz: 0 };
  private goal = { theta: 0, phi: DEFAULT_PHI, radius: 2, tx: 0, tz: 0 };
  /** The camera is flying the opening shot (cancelled by any interaction). */
  private cameraIntro: boolean;
  private flight: { from: AtlasScene['cur']; start: number } | null = null;
  /** Gentle tilt toward the mouse: current (x, y) and goal (gx, gy), in radians. */
  private readonly parallax = { x: 0, y: 0, gx: 0, gy: 0 };

  private pointer: { id: number; x0: number; y0: number; x: number; y: number; moved: boolean; type: string } | null = null;
  private userTouchedAt = -1e9;
  private holdUntil = 0;

  private raf = 0;
  private active = true;
  private disposed = false;
  private lastFrame = 0;
  private lastRender = 0;
  private introStart = 0;
  private introDone = false;
  private introLength = 3;
  private firstFrameSeen = false;
  /** Something changed that needs drawing, even if nothing is animating (instant changes under reduced motion). */
  private dirty = true;
  private slowFrames = 0;
  private sampledFrames = 0;
  private stats: ReadonlyMap<string, StateStat> = new Map();
  private cometOn = 0;
  private swayWeight = 0;
  private cometEpoch = 0;
  private nextRippleAt = 0;

  constructor(opts: AtlasSceneOptions) {
    this.opts = opts;
    this.detail = opts.geo.states.length === 1;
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
    this.renderer.toneMappingExposure = 0.98;

    this.scene.add(this.world);
    this.scene.add(new HemisphereLight(0xe5fffa, 0x092739, 1.5));
    this.key = new DirectionalLight(0xfff4e4, 3.1);
    this.key.position.set(-0.55, 1.25, 0.85);
    this.scene.add(this.key);
    this.scene.add(this.key.target);
    const rim = new DirectionalLight(0x8cfbd4, 1.6);
    rim.position.set(0.95, 0.4, -0.85);
    this.scene.add(rim);
    this.applyShadowSetting();

    this.buildStates();
    this.buildBase();
    this.buildBorder();
    this.buildLights();
    this.buildRipples(6);
    if (!this.detail && this.profile.ripples) {
      this.arc = cityArc();
      this.world.add(this.arc);
      this.disposables.push(this.arc.geometry, this.arc.material);
    }
    this.particles = this.profile.particles > 0 && !this.reducedMotion ? this.buildParticles(this.profile.particles) : null;

    this.canvas.style.touchAction = 'pan-y pinch-zoom';
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.onContextLost as EventListener);
    window.addEventListener('pointermove', this.onWindowPointer, { passive: true });
    document.documentElement.addEventListener('mouseleave', this.onWindowLeave);
    window.addEventListener('blur', this.onWindowLeave);

    this.introStart = performance.now();
    this.introDone = this.reducedMotion;
    this.cameraIntro = !this.reducedMotion;
    if (this.cameraIntro) Object.assign(this.cur, { theta: 0, phi: START_PHI });
    this.schedule();
  }

  // ---- Construction ---------------------------------------------------------------------------------------------

  private buildStates(): void {
    const fct = this.opts.geo.byKey.get('fct');
    const [ox, oy] = fct ? fct.centroid : [0, 0];
    let lastLanding = 0;
    let lightIndex = 0;

    for (const state of this.opts.geo.states) {
      const group = new Group();
      const lift = { value: 0 };
      const zone = this.opts.zoneOf(state.key);
      const base = new Color(zone ? ZONE_TOP[zone] : ZONE_TOP.NC);

      const material = new MeshStandardMaterial({ color: base.clone(), roughness: 0.58, metalness: 0.06, vertexColors: true });
      const depthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
      const grooveMaterial = new MeshBasicMaterial({
        color: PALETTE.groove, side: DoubleSide, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      });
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

      const lonLat = STATE_CAPITALS[state.key];
      const capital: [number, number] = lonLat ? projectLonLat(this.opts.geo.meta, lonLat[1], lonLat[0]) : [state.anchor[0], state.anchor[1]];
      const introDelay = this.detail ? 0 : Math.hypot(state.centroid[0] - ox, state.centroid[1] - oy) * INTRO_SPREAD;
      lastLanding = Math.max(lastLanding, introDelay);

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
        liftVel: 0,
        introOffset: this.reducedMotion ? 0 : INTRO_START_LIFT,
        base,
        colour: base.clone(),
        glow: 0,
        edge: 0,
        edgeMesh: null,
        intensity: 0,
        introDelay,
        pick,
        capital,
        lightIndex: lightIndex++,
        twinkleRate: 0.7 + Math.random() * 0.9,
        twinklePhase: Math.random() * Math.PI * 2,
        beam: null,
        cx: (minX + maxX) / 2,
        cz: -(minY + maxY) / 2,
        w: maxX - minX,
        d: maxY - minY,
      };
      lift.value = entry.introOffset;
      this.entries.set(state.key, entry);
      this.world.add(group);
    }

    this.introLength = Math.max(lastLanding + INTRO_RISE, INTRO_CAMERA, INTRO_TRACE_START + INTRO_TRACE) + 0.1;
  }

  private buildBase(): void {
    const [minX, minY, maxX, maxY] = this.opts.geo.meta.bounds;
    const w = maxX - minX + MAP_MARGIN * 2;
    const d = maxY - minY + MAP_MARGIN * 2;

    const shadowTex = contactShadow();
    const shadow = new Mesh(
      new CircleGeometry(1, 48),
      new MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, toneMapped: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(w * 0.95, d * 0.95, 1);
    shadow.position.y = -SHADOW_DEPTH - 0.004;
    this.world.add(shadow);

    this.disposables.push(shadowTex, shadow.geometry, shadow.material as Material);
  }

  /**
   * Jade light all round the country: a halo spilling onto the base and a low veil standing just outside the walls, so
   * the border reads from every side. Both start at Lagos, where the intro's trace and the later spark set off.
   */
  private buildBorder(): void {
    const loops = nationalOutline(this.opts.geo);
    if (loops.length === 0) return;
    const lagos = this.opts.geo.byKey.get('lagos')?.anchor ?? [-0.5, -0.4];
    const shaped = loops.map((loop, i) => {
      const simple = simplifyLoop(loop, 0.0015);
      return i === 0 ? rotateLoopTo(simple, lagos[0], lagos[1]) : simple;
    });
    const parts: Array<[BufferGeometry, ShaderMaterial]> = [
      [buildRibbon(shaped, 0.0005, 0, BORDER_GLOW, 0), borderMaterial(false)],
      [buildRibbon(shaped.slice(0, 1), 0, 0, 0.0012, 0, CURTAIN), borderMaterial(true)],
    ];
    for (const [geometry, material] of parts) {
      material.uniforms.uProgress.value = this.reducedMotion ? 1 : 0;
      const mesh = new Mesh(geometry, material);
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      this.world.add(mesh);
      this.borders.push(mesh);
      this.disposables.push(geometry, material);
    }
  }

  /** One point of light per state capital, warmer for Abuja, jade where there are listings, brass when selected. */
  private buildLights(): void {
    const n = this.entries.size;
    const geometry = new BufferGeometry();
    const position = new Float32BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    const colour = new Float32BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    const alpha = new Float32BufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage);
    const size = new Float32BufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', position);
    geometry.setAttribute('aColor', colour);
    geometry.setAttribute('aAlpha', alpha);
    geometry.setAttribute('aSize', size);
    const material = lightsMaterial();
    this.lights = new Points(geometry, material);
    this.lights.frustumCulled = false;
    this.lights.renderOrder = 4;
    this.world.add(this.lights);
    this.disposables.push(geometry, material);
  }

  private buildRipples(count: number): void {
    const geometry = new PlaneGeometry(2, 2);
    geometry.rotateX(-Math.PI / 2);
    this.disposables.push(geometry);
    for (let i = 0; i < count; i++) {
      const material = rippleMaterial();
      const mesh = new Mesh(geometry, material);
      mesh.visible = false;
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      this.world.add(mesh);
      this.disposables.push(material);
      this.ripples.push({ mesh, key: null, start: 0, life: 1, size: 0.04, strength: 0, ambient: true });
    }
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

  /** The glowing outline of one state, built the first time it is needed. */
  private ensureEdge(e: StateEntry): Mesh<BufferGeometry, ShaderMaterial> {
    if (e.edgeMesh) return e.edgeMesh;
    const rings = e.state.polygons.flat();
    const geometry = buildRibbon(rings, H + 0.0007, -EDGE_GLOW, EDGE_GLOW, -1);
    const material = edgeMaterial(e.lift);
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    e.group.add(mesh);
    this.disposables.push(geometry, material);
    e.edgeMesh = mesh;
    return mesh;
  }

  /** A soft jade column over the capital of a state with listings, its height following the real count. */
  private ensureBeam(e: StateEntry): Mesh<BufferGeometry, ShaderMaterial> {
    if (e.beam) return e.beam;
    if (!this.beamGeometry) {
      this.beamGeometry = new CylinderGeometry(0.0034, 0.0034, 1, 14, 1, true);
      this.beamGeometry.translate(0, 0.5, 0);
      this.disposables.push(this.beamGeometry);
    }
    const material = beamMaterial();
    const mesh = new Mesh(this.beamGeometry, material);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    this.world.add(mesh);
    this.disposables.push(material);
    e.beam = mesh;
    return mesh;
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
    this.fitRadius = this.computeFit(DEFAULT_PHI);
    this.introRadius = this.posterRadius();
    if (this.selectedKey) this.frameSelection();
    else this.goal.radius = this.fitRadius;
    this.cur.radius = this.reducedMotion || !this.firstFrameSeen ? this.goal.radius : this.cur.radius;
    this.updateLightScale();
    this.invalidate();
  }

  /** City lights keep their size relative to the map: full size on a desktop-sized map, smaller on a phone's. */
  private updateLightScale(): void {
    const relative = clamp(this.width / 820, 0.6, 1);
    this.lights.material.uniforms.uScale.value = this.renderer.getPixelRatio() * this.fitRadius * relative;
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
    for (const e of this.entries.values()) {
      e.intensity = intensityFor(stats.get(e.key), peak);
      if (e.intensity > 0) this.ensureBeam(e);
    }
    this.invalidate();
  }

  setSelected(key: string | null, entering = false): void {
    if (key === this.selectedKey && entering === this.entering) return;
    this.entering = entering;
    this.selectedKey = key && this.entries.has(key) ? key : null;
    this.cancelCameraIntro();
    this.frameSelection();
    if (this.selectedKey && !entering && !this.reducedMotion) {
      const now = performance.now();
      this.spawnRipple(this.selectedKey, now, { colour: this.brassColour, size: 0.056, strength: 0.85, life: 1.15, ambient: false });
    }
    this.invalidate();
  }

  /** Highlights a state without selecting it (keyboard navigation). */
  setFocus(key: string | null): void {
    this.externalFocus = key && this.entries.has(key) ? key : null;
    this.invalidate();
  }

  zoomBy(factor: number): void {
    this.cancelCameraIntro();
    const minimum = this.fitRadius * (this.selectedKey ? 0.16 : 0.28);
    this.goal.radius = MathUtils.clamp(this.goal.radius * factor, minimum, this.fitRadius * 1.25);
    this.markUser();
    this.invalidate();
  }

  rotate(direction: Direction): void {
    this.cancelCameraIntro();
    if (direction === 'left' || direction === 'right') {
      this.turn(direction === 'left' ? -0.15 : 0.15);
    } else {
      this.goal.phi = clamp(this.goal.phi + (direction === 'up' ? -0.1 : 0.1), MIN_PHI, MAX_PHI);
    }
    this.markUser();
    this.invalidate();
  }

  private turn(delta: number): void {
    const heading = this.goal.theta + delta;
    this.goal.theta = this.detail ? heading : clamp(heading, -MAX_THETA, MAX_THETA);
  }

  resetView(): void {
    this.markUser();
    this.cancelCameraIntro();
    this.selectedKey = null;
    this.entering = false;
    // Return via the shorter arc even after several full turns of a state.
    this.goal.theta = Math.round(this.cur.theta / (2 * Math.PI)) * 2 * Math.PI;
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
    this.holdUntil = 0;
    if (reduced) {
      this.flight = null;
      this.finishIntro(performance.now());
      this.cancelCameraIntro();
      Object.assign(this.cur, this.goal);
      Object.assign(this.parallax, { x: 0, y: 0, gx: 0, gy: 0 });
      for (const r of this.ripples) r.mesh.visible = false;
    }
    if (this.particles) this.particles.visible = !reduced && this.profile.particles > 0;
    this.invalidate();
  }

  /** Pixel position (inside the canvas) of a state's label anchor, or null if it is behind the camera. */
  project(key: string, capital = false): { x: number; y: number } | null {
    const e = this.entries.get(key);
    if (!e) return null;
    const [x, y] = capital ? e.capital : e.state.anchor;
    return this.projectPoint(x, y, H + this.effectiveLift(e) + 0.004);
  }

  private projectPoint(x: number, y: number, height: number): { x: number; y: number } | null {
    const v = this.tmpVec.set(x, height, -y);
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
    window.removeEventListener('pointermove', this.onWindowPointer);
    document.documentElement.removeEventListener('mouseleave', this.onWindowLeave);
    window.removeEventListener('blur', this.onWindowLeave);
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

  /** Project the eight corners onto the camera axes. Each needs its own clearance because the near
   * edge appears larger in perspective. This also fits long coastlines turned through 90 degrees. */
  private computeFit(phi: number, theta = 0): number {
    const [minX, minY, maxX, maxY] = this.opts.geo.meta.bounds;
    const hw = (maxX - minX) / 2 + MAP_MARGIN;
    const hd = (maxY - minY) / 2 + MAP_MARGIN;
    const top = this.detail ? H + DETAIL_LIFT + DATA_LIFT : H;
    const limit = this.detail ? 0.88 : 0.965;
    const shift = this.offsetX * 2;
    const tanV = Math.tan(MathUtils.degToRad(FOV) / 2);
    const sin = Math.sin(theta), cos = Math.cos(theta);
    const tilt = Math.sin(phi), up = Math.cos(phi);
    let radius = 0;
    for (const x of [-hw, hw]) for (const z of [-hd, hd]) {
      const across = x * cos - z * sin;
      const forward = x * sin + z * cos;
      const horizontal = Math.abs(across) / (this.camera.aspect * (limit - Math.sign(across) * shift));
      for (const y of [-SHADOW_DEPTH, top]) {
        const vertical = Math.abs(y * tilt - forward * up) / limit;
        const depth = forward * tilt + y * up;
        radius = Math.max(radius, depth + Math.max(horizontal, vertical) / tanV);
      }
    }
    return radius;
  }

  /**
   * Camera distance for the overhead opening frame, chosen so the map is exactly as large as on the flat SVG poster it fades
   * in over (NigeriaMapSvg frames the country with PAD = 0.028 all round and WALL + 0.4 × LIFT = 0.021 more at the foot).
   */
  private posterRadius(): number {
    const [minX, minY, maxX, maxY] = this.opts.geo.meta.bounds;
    const pxPerUnit = Math.min(this.width / (maxX - minX + 0.056), this.height / (maxY - minY + 0.077));
    return this.height / (2 * Math.tan(MathUtils.degToRad(FOV) / 2) * pxPerUnit);
  }

  private frameSelection(): void {
    const e = this.selectedKey ? this.entries.get(this.selectedKey) : null;
    if (e) {
      this.goal.theta = 0;
      this.goal.phi = this.entering ? 0.38 : 0.54;
      // Aim at the raised face, not the ground below it.
      const height = H + selectLift(e.w, e.d) + e.intensity * DATA_LIFT;
      this.goal.tx = e.cx;
      this.goal.tz = e.cz - height * Math.tan(this.goal.phi);
      this.goal.radius = this.fitRadius / stateZoom(e.state, this.entering);
    } else {
      this.goal.tx = 0;
      this.goal.tz = 0;
      this.goal.phi = DEFAULT_PHI;
      this.goal.radius = this.fitRadius;
    }
    this.flight = this.reducedMotion || !this.firstFrameSeen ? null : { from: { ...this.cur }, start: performance.now() };
    if (!this.flight) Object.assign(this.cur, this.goal);
  }

  /** Hands the camera back to the visitor: it eases from wherever the opening shot had got to. */
  private cancelCameraIntro(): void {
    this.cameraIntro = false;
  }

  private markUser(): void {
    this.flight = null;
    this.holdUntil = 0;
    this.userTouchedAt = performance.now();
  }

  // ---- Picking --------------------------------------------------------------------------------------------------

  private pick(clientX: number, clientY: number, touch: boolean): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    // A visible capital pin takes priority over an adjacent state's polygon, especially on the Lagos coast.
    for (const key of CITY_TOUR) {
      const point = this.project(key, true);
      if (point && Math.hypot(point.x - px, point.y - py) < (touch ? 12 : 7)) return key;
    }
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
    const e = this.entries.get(key)!;
    const p = this.projectPoint(...e.state.anchor, e.pick[0].position.y);
    if (!p) return Infinity;
    return Math.hypot((p.x / this.width) * rect.width - px, (p.y / this.height) * rect.height - py);
  }

  private updateHover(clientX: number, clientY: number): void {
    if (this.detail) return;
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
    if (e.button !== 0 || !e.isPrimary) {
      this.pointer = null;
      return;
    }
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
        this.cancelCameraIntro();
      }
      if (p.moved) {
        this.turn(-dx * (this.detail ? 0.01 : 0.005));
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
    if (!p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) <= 6) {
      const key = this.pick(e.clientX, e.clientY, p.type === 'touch');
      if (key && this.detail) this.holdUntil = performance.now() + DOUBLE_TAP_MS;
      this.opts.onActivate(key, e);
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

  /** Anywhere on the page, the mouse gently tilts the map toward itself (never while dragging, never on touch). */
  private onWindowPointer = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || this.pointer || !this.parallaxAllowed) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const nx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const ny = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    this.parallax.gx = clamp(nx, -1.4, 1.4) * PARALLAX_THETA;
    this.parallax.gy = clamp(ny, -1.2, 1.2) * PARALLAX_PHI;
    this.schedule();
  };

  private onWindowLeave = (): void => {
    this.parallax.gx = 0;
    this.parallax.gy = 0;
    this.schedule();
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

  private get parallaxAllowed(): boolean {
    return !this.reducedMotion && this.quality !== 'low';
  }

  private effectiveLift(e: StateEntry): number {
    return e.liftNow + e.introOffset;
  }

  /** 0 → 1 as a state rises during the intro; 1 once the intro is over. */
  private riseOf(e: StateEntry, t: number): number {
    if (this.introDone) return 1;
    return clamp((t - e.introDelay) / INTRO_RISE, 0, 1);
  }

  private finishIntro(now: number): void {
    if (this.introDone) return;
    this.introDone = true;
    this.cometEpoch = now;
    this.nextRippleAt = now + 250;
    for (const e of this.entries.values()) {
      e.introOffset = 0;
      e.lift.value = e.liftNow;
    }
    for (const b of this.borders) b.material.uniforms.uProgress.value = 1;
  }

  private frame = (now: number): void => {
    this.raf = 0;
    if (this.disposed || !this.active) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - (this.lastFrame || now - 16)) / 1000));
    this.lastFrame = now;

    const animating = this.update(dt, now);
    const interactiveIdle = this.pointer || this.hoverKey || this.externalFocus || this.selectedKey || now - this.userTouchedAt < 5000;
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
    // Intro clock. It only starts once the first frame is on screen, so a map that loads out of view still opens properly.
    if (!this.introDone && now < this.holdUntil && !this.entering) this.introStart += dt * 1000;
    const t = this.firstFrameSeen ? (now - this.introStart) / 1000 : -INTRO_HOLD;

    if (!this.introDone) {
      moving = true;
      if (this.firstFrameSeen && t > this.introLength) this.finishIntro(now);
    }

    const dim = this.selectedKey !== null;
    const active = this.externalFocus ?? this.hoverKey;

    for (const e of this.entries.values()) {
      const selected = e.key === this.selectedKey;
      const hovered = e.key === active && !selected;
      const raise = selectLift(e.w, e.d);
      const targetLift = e.intensity * DATA_LIFT + (this.detail ? DETAIL_LIFT : selected ? raise : hovered ? raise * 0.6 : 0);

      if (this.reducedMotion) {
        e.liftNow = targetLift;
        e.liftVel = 0;
      } else {
        const accel = SPRING_K * (targetLift - e.liftNow) - SPRING_C * e.liftVel;
        e.liftVel += accel * dt;
        e.liftNow += e.liftVel * dt;
        if (Math.abs(targetLift - e.liftNow) < 0.00008 && Math.abs(e.liftVel) < 0.0005) {
          e.liftNow = targetLift;
          e.liftVel = 0;
        } else moving = true;
      }

      // The intro: sunk flat into the base, then up with a little overshoot.
      const rise = this.riseOf(e, t);
      e.introOffset = this.introDone ? 0 : INTRO_START_LIFT * (1 - easeOutBack(rise));
      e.lift.value = e.liftNow + e.introOffset;
      // The selected face is a real target in the close-up. Hover alone must not move a boundary.
      for (const mesh of e.pick) mesh.position.y = H + (this.detail || selected ? e.lift.value : e.intensity * DATA_LIFT + e.introOffset);

      // Colour: zone tint, a jade tint for real listings, dimmed when something else is selected, brass when active.
      const c = this.tmpColour.copy(e.base).lerp(this.listedColour, e.intensity * 0.7);
      if (dim && !selected) c.lerp(this.stageColour, 0.5);
      if (hovered) c.set(PALETTE.hoverTop);
      if (selected) c.set(PALETTE.selectedTop);
      const k = 1 - Math.exp(-9 * rate * dt);
      e.colour.lerp(c, k);
      if (Math.abs(e.colour.r - c.r) + Math.abs(e.colour.g - c.g) + Math.abs(e.colour.b - c.b) > 0.004) moving = true;
      e.material.color.copy(e.colour);

      const targetGlow = selected ? 0.12 : hovered ? 0.09 : 0;
      e.glow = damp(e.glow, targetGlow, 10 * rate, dt);
      if (Math.abs(e.glow - targetGlow) > 0.003) moving = true;
      // Each state lands with a quick ping of brass round its outline (and the faintest warmth on its surface).
      const landing = this.introDone || rise <= 0 ? 0 : Math.exp(-Math.pow((rise - 0.8) / 0.14, 2));
      e.material.emissive.copy(e.colour).multiplyScalar(e.glow).add(this.tmpColour2.copy(this.flashColour).multiplyScalar(landing * 0.05));

      // The glowing outline: hover, selection, and the landing ping.
      const targetEdge = selected ? 0.58 : hovered ? 0.62 : this.detail ? 0.24 : 0;
      e.edge = damp(e.edge, targetEdge, 12 * rate, dt);
      if (Math.abs(e.edge - targetEdge) > 0.003) moving = true;
      else e.edge = targetEdge;
      const edge = Math.max(e.edge, landing * 0.9);
      if (edge > 0.004) {
        const mesh = this.ensureEdge(e);
        mesh.visible = true;
        mesh.material.uniforms.uIntensity.value = edge;
        mesh.material.uniforms.uSpark.value = this.idleMotion && (selected || this.detail)
          ? ((now - this.cometEpoch) / (this.detail ? 6200 : 3000)) % 1 : -1;
      } else if (e.edgeMesh) e.edgeMesh.visible = false;
    }

    // Camera: the scripted opening shot, then the visitor's.
    const c = this.cur;
    const g = this.goal;
    if (this.cameraIntro) {
      const k = clamp(t / INTRO_CAMERA, 0, 1);
      const e = easeInOutCubic(k);
      c.phi = MathUtils.lerp(START_PHI, g.phi, e);
      c.radius = MathUtils.lerp(this.introRadius, g.radius, e);
      c.theta = g.theta + START_SPIN * Math.sin(Math.PI * e);
      c.tx = g.tx;
      c.tz = g.tz;
      if (k >= 1 && this.firstFrameSeen) this.cameraIntro = false;
      moving = true;
    } else if (this.flight) {
      const { start, from } = this.flight;
      const k = zoomProgress(now - start, this.entering, from.radius, g.radius);
      for (const key of ['theta', 'phi', 'radius', 'tx', 'tz'] as const) {
        c[key] = MathUtils.lerp(from[key], g[key], k);
      }
      if (k >= 1) this.flight = null;
      else moving = true;
    } else {
      const cameraRate = 6.5 * rate;
      for (const key of ['theta', 'phi', 'radius', 'tx', 'tz'] as const) {
        const next = damp(c[key], g[key], cameraRate, dt);
        const eps = key === 'radius' ? 0.0004 : 0.0003;
        if (Math.abs(next - g[key]) > eps) moving = true;
        c[key] = Math.abs(next - g[key]) <= eps ? g[key] : next;
      }
    }

    // Tilt toward the mouse.
    const px = this.parallaxAllowed ? this.parallax.gx : 0;
    const py = this.parallaxAllowed ? this.parallax.gy : 0;
    this.parallax.x = damp(this.parallax.x, px, 3.2, dt);
    this.parallax.y = damp(this.parallax.y, py, 3.2, dt);
    if (Math.abs(this.parallax.x - px) > 0.0004 || Math.abs(this.parallax.y - py) > 0.0004) moving = true;

    // The border: traced during the intro, then a slow spark keeps running round it.
    const progress = this.introDone ? 1 : easeInOutCubic(clamp((t - INTRO_TRACE_START) / INTRO_TRACE, 0, 1));
    this.cometOn = this.idleMotion ? damp(this.cometOn, 1, 2.5, dt) : 0;
    const comet = (((now - this.cometEpoch) / 1000 / (this.detail ? 6 : COMET_LOOP)) % 1 + 1) % 1;
    for (const b of this.borders) {
      const u = b.material.uniforms;
      u.uProgress.value = progress;
      u.uCometOn.value = this.cometOn;
      u.uComet.value = comet;
    }

    this.updateArc(now);
    this.updateLights(t, now);
    this.updateBeams(t);
    if (this.updateRipples(now)) moving = true;

    // Drifting dust motes
    if (this.particles?.visible) {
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

  private updateArc(now: number): void {
    const arc = this.arc;
    if (!arc) return;
    const step = (now - this.cometEpoch) / 3400;
    const i = Math.floor(step) % CITY_TOUR.length;
    const from = this.entries.get(CITY_TOUR[i]);
    const to = this.entries.get(CITY_TOUR[(i + 1) % CITY_TOUR.length]);
    arc.visible = false;
    if (!this.idleMotion || this.pointer || this.hoverKey || this.externalFocus || this.selectedKey || !from || !to) return;
    const u = arc.material.uniforms;
    u.uPhase.value = (step % 1) * 1.8;
    u.uFrom.value.set(from.capital[0], H + from.lift.value + 0.005, -from.capital[1]);
    u.uTo.value.set(to.capital[0], H + to.lift.value + 0.005, -to.capital[1]);
    arc.visible = u.uPhase.value < 1.62;
  }

  private updateLights(t: number, now: number): void {
    const geometry = this.lights.geometry;
    const pos = geometry.getAttribute('position') as Float32BufferAttribute;
    const col = geometry.getAttribute('aColor') as Float32BufferAttribute;
    const alpha = geometry.getAttribute('aAlpha') as Float32BufferAttribute;
    const size = geometry.getAttribute('aSize') as Float32BufferAttribute;
    const twinkle = this.idleMotion;
    const active = this.externalFocus ?? this.hoverKey;
    const seconds = now / 1000;

    for (const e of this.entries.values()) {
      const i = e.lightIndex;
      pos.setXYZ(i, e.capital[0], H + e.lift.value + 0.0024, -e.capital[1]);

      const selected = e.key === this.selectedKey;
      const hovered = e.key === active && !selected;
      const shown = this.introDone ? 1 : smoothstep(0.62, 1, this.riseOf(e, t));
      let a = shown * (twinkle ? 0.8 + 0.2 * Math.sin(seconds * e.twinkleRate + e.twinklePhase) : 0.92);
      if (this.selectedKey && !selected) a *= 0.5;
      alpha.setX(i, a);

      const c = this.tmpColour;
      if (selected) c.copy(this.brassColour);
      else if (e.intensity > 0) c.copy(this.lightColour).lerp(this.listedLightColour, 0.45 + 0.55 * e.intensity);
      else c.copy(e.key === 'fct' ? this.capitalColour : this.lightColour);
      if (hovered) c.lerp(this.tmpColour2.setRGB(1, 1, 1), 0.35);
      col.setXYZ(i, c.r, c.g, c.b);

      let s = LIGHT_SIZE * (e.key === 'fct' ? 1.35 : 1);
      if (selected) s *= 1.75 + (twinkle ? 0.12 * Math.sin(seconds * 4) : 0);
      else if (hovered) s *= 1.35;
      // A close-up should expose geography without enlarging the city lights over it.
      size.setX(i, s * Math.min(1, Math.sqrt(this.cur.radius / this.fitRadius)));
    }
    pos.needsUpdate = col.needsUpdate = alpha.needsUpdate = size.needsUpdate = true;
  }

  private updateBeams(t: number): void {
    for (const e of this.entries.values()) {
      const beam = e.beam;
      if (!beam) continue;
      const shown = this.introDone ? 1 : smoothstep(0.62, 1, this.riseOf(e, t));
      const on = e.intensity > 0 ? shown : 0;
      beam.visible = on > 0.01;
      if (!beam.visible) continue;
      beam.position.set(e.capital[0], H + e.lift.value + 0.0005, -e.capital[1]);
      beam.scale.y = 0.008 + 0.052 * e.intensity;
      const dimmed = this.selectedKey && e.key !== this.selectedKey ? 0.35 : 1;
      beam.material.uniforms.uOpacity.value = on * dimmed * (0.16 + 0.6 * e.intensity);
    }
  }

  private spawnRipple(key: string, at: number, o: { colour: Color; size: number; strength: number; life: number; ambient: boolean }): void {
    if (!this.entries.has(key)) return;
    // Reuse a finished ripple, else the oldest.
    let slot = this.ripples.find((r) => !r.key || at - r.start > r.life * 1000);
    if (!slot) slot = this.ripples.reduce((a, b) => (a.start <= b.start ? a : b));
    slot.key = key;
    slot.start = at;
    slot.life = o.life;
    slot.size = o.size;
    slot.strength = o.strength;
    slot.ambient = o.ambient;
    slot.mesh.material.uniforms.uColor.value.copy(o.colour);
  }

  /** Advances ripples (and starts ambient ones). Returns true while one the visitor caused is still spreading. */
  private updateRipples(now: number): boolean {
    if (this.idleMotion && this.profile.ripples && now >= this.nextRippleAt) {
      const key = this.pickAmbientRippleState();
      if (key) {
        const e = this.entries.get(key)!;
        const colour = key === this.selectedKey ? this.brassColour : e.intensity > 0 ? this.listedLightColour : this.rippleColour;
        const size = this.detail ? 0.16 : 0.04 + Math.random() * 0.02 + e.intensity * 0.015;
        this.spawnRipple(key, now, { colour: this.detail ? this.brassColour : colour, size, strength: 0.8, life: 2.4, ambient: true });
      }
      this.nextRippleAt = now + (RIPPLE_GAP[0] + Math.random() * (RIPPLE_GAP[1] - RIPPLE_GAP[0])) * 1000;
    }

    let urgent = false;
    for (const r of this.ripples) {
      const e = r.key ? this.entries.get(r.key) : null;
      const age = (now - r.start) / 1000;
      if (!e || this.reducedMotion || age >= r.life) {
        r.mesh.visible = false;
        if (e && age >= r.life) r.key = null;
        continue;
      }
      if (age < 0) {
        r.mesh.visible = false;
        if (!r.ambient) urgent = true;
        continue;
      }
      const k = age / r.life;
      const scale = r.size * (0.12 + 0.88 * easeOutCubic(k));
      r.mesh.visible = true;
      r.mesh.position.set(e.capital[0], H + e.lift.value + 0.0012, -e.capital[1]);
      r.mesh.scale.set(scale, 1, scale);
      r.mesh.material.uniforms.uOpacity.value = r.strength * Math.pow(1 - k, 1.6) * smoothstep(0, 0.08, k);
      if (!r.ambient) urgent = true;
    }
    return urgent;
  }

  /** Busier states (real listings), Abuja and the current selection ripple more often. */
  private pickAmbientRippleState(): string | null {
    if (this.selectedKey && Math.random() < 0.5) return this.selectedKey;
    let total = 0;
    for (const e of this.entries.values()) total += 1 + e.intensity * 3 + (e.key === 'fct' ? 1 : 0);
    let pick = Math.random() * total;
    for (const e of this.entries.values()) {
      pick -= 1 + e.intensity * 3 + (e.key === 'fct' ? 1 : 0);
      if (pick <= 0) return e.key;
    }
    return null;
  }

  private render(now: number, swaying: boolean): void {
    const c = this.cur;
    const seconds = now / 1000;
    // Ease out of the idle orbit when aiming, so the map never jumps under the pointer.
    const elapsed = Math.min(0.1, (now - this.lastRender) / 1000);
    this.swayWeight = this.idleMotion ? damp(this.swayWeight, swaying ? 1 : 0, 4, elapsed) : 0;
    const sway = Math.sin(seconds * 0.32) * (this.detail ? 0.19 : SWAY) * this.swayWeight;
    const breathe = Math.sin(seconds * 0.38) * (this.detail ? 0.05 : 0.022) * this.swayWeight;
    const theta = c.theta + sway + this.parallax.x;
    const phi = clamp(c.phi + breathe + this.parallax.y, 0.05, MAX_PHI);
    const sinPhi = Math.sin(phi);
    // The single-state directory holds its orbit still between taps to jump to listings.
    if (now >= this.holdUntil || this.entering) {
      // Preserve manual zoom while fitting the rotated state. Ignore tiny idle movements to keep the scale steady.
      const fit = this.detail && !this.cameraIntro ? Math.max(this.fitRadius, this.computeFit(c.phi, c.theta)) : this.fitRadius;
      const radius = c.radius * fit / this.fitRadius;
      this.camera.position.set(c.tx + radius * sinPhi * Math.sin(theta), radius * Math.cos(phi), c.tz + radius * sinPhi * Math.cos(theta));
      this.camera.lookAt(c.tx, 0, c.tz);
    }

    // The key light drifts slowly, so highlights slide across the walls.
    if (this.idleMotion) {
      this.key.position.x = -0.55 + Math.sin(seconds * 0.18) * 0.3;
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
    if (!this.profile.ripples) for (const r of this.ripples) r.mesh.visible = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.profile.dprCap));
    this.renderer.setSize(this.width, this.height, false);
    this.updateLightScale();
  }
}
