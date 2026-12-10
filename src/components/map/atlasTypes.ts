import type { NigeriaGeo } from '../../data/geo/nigeriaGeo';

/** Real listing figures for one state. Never estimated: a state without listings simply has count 0. */
export interface StateStat {
  count: number;
  verified: number;
}

export type AtlasQuality = 'high' | 'medium' | 'low';

/** The contract both renderers (WebGL scene and SVG) satisfy, so the shell can swap between them. */
export interface AtlasRendererProps {
  geo: NigeriaGeo;
  stats: ReadonlyMap<string, StateStat>;
  selectedKey: string | null;
  /** State highlighted by keyboard or hover from outside the renderer. */
  focusKey: string | null;
  onSelect: (key: string | null) => void;
  onHover: (key: string | null) => void;
  /** Pixel position of a state's label anchor inside the map container, or null when it is off-screen. */
  onProject?: (project: (key: string) => { x: number; y: number } | null) => void;
}
