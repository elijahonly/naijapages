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
  entering: boolean;
  reducedMotion: boolean;
  /** State highlighted by keyboard or hover from outside the renderer. */
  focusKey: string | null;
  onActivate: AtlasActivation;
  onHover: (key: string | null) => void;
  /** Pixel position of a state's label anchor inside the map container, or null when it is off-screen. */
  onProject?: (project: AtlasProject) => void;
}

/** CSS pixels relative to the map. Capital lights and the state's label anchor can differ. */
export type AtlasProject = (key: string, capital?: boolean) => { x: number; y: number } | null;

/** SVG clicks, WebGL pointer releases and projected city labels share the same gesture. */
export type AtlasActivation = (key: string | null, event: Pick<MouseEvent, 'timeStamp' | 'clientX' | 'clientY'>) => void;
