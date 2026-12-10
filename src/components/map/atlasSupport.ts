import type { AtlasQuality } from './atlasTypes';

export interface AtlasPlan {
  /** Upgrade the SVG map to the WebGL scene. */
  use3d: boolean;
  quality: AtlasQuality;
  /** Why 3D was skipped, for debugging and tests. */
  reason?: string;
  /** Quality was set explicitly with ?atlas=, so the runtime must not adapt it. */
  forced?: boolean;
}

export interface DeviceHints {
  /** `?atlas=` override: svg | low | medium | high. A support/QA aid; "svg" is also a way to force the lightweight map. */
  override?: string | null;
  saveData?: boolean;
  prefersReducedData?: boolean;
  webgl: boolean;
  /** WebGL is available but is a software rasteriser (no GPU). */
  softwareGl?: boolean;
  deviceMemory?: number;
  cores?: number;
  coarsePointer?: boolean;
}

/** Pure decision logic. Everything the browser tells us arrives through `hints`, so this is easy to test. */
export function planAtlas(h: DeviceHints): AtlasPlan {
  const override = h.override?.toLowerCase();
  if (override === 'svg') return { use3d: false, quality: 'low', reason: 'override' };
  if (override === 'high' || override === 'medium' || override === 'low') {
    return h.webgl ? { use3d: true, quality: override, forced: true } : { use3d: false, quality: 'low', reason: 'no-webgl' };
  }
  if (!h.webgl) return { use3d: false, quality: 'low', reason: 'no-webgl' };
  if (h.saveData || h.prefersReducedData) return { use3d: false, quality: 'low', reason: 'save-data' };
  if (h.softwareGl) return { use3d: false, quality: 'low', reason: 'software-gl' };

  const memory = h.deviceMemory ?? 4;
  const cores = h.cores ?? 4;
  if (memory <= 1 || cores <= 1) return { use3d: false, quality: 'low', reason: 'low-end' };
  if (memory <= 2 || cores <= 2) return { use3d: true, quality: 'low' };
  if (h.coarsePointer || memory <= 4 || cores <= 4) return { use3d: true, quality: 'medium' };
  return { use3d: true, quality: 'high' };
}

/** Reads the real device and calls {@link planAtlas}. Browser only. */
export function detectAtlasPlan(search: string): AtlasPlan {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const override = new URLSearchParams(search).get('atlas');

  let webgl = false;
  let softwareGl = false;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      webgl = true;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
      softwareGl = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl = false;
  }

  return planAtlas({
    override,
    webgl,
    softwareGl,
    saveData: nav.connection?.saveData === true,
    prefersReducedData: window.matchMedia?.('(prefers-reduced-data: reduce)').matches ?? false,
    deviceMemory: nav.deviceMemory,
    cores: nav.hardwareConcurrency,
    coarsePointer: window.matchMedia?.('(pointer: coarse)').matches ?? false,
  });
}
