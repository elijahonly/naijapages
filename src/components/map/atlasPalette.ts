import type { GeopoliticalZoneCode } from '../../types';
import type { StateStat } from './atlasTypes';

/** Jade relief by zone. Listing density brightens the surface, brass marks the active state. */
export const ZONE_TOP: Record<GeopoliticalZoneCode, string> = {
  NW: '#08755e',
  NE: '#0b6455',
  NC: '#10866b',
  SW: '#097563',
  SS: '#0b6659',
  SE: '#0a8369',
};

export const PALETTE = {
  stage: '#0a1022',
  listed: '#4adca3',
  hoverTop: '#e9b34b',
  selectedTop: '#e6a838',
  selectedSide: '#6f5019',
  groove: '#94ebcd',
  label: '#f2ecdf',
  /** Light effects. Brass for selection and the intro; warm ivory for city lights; jade where listings are. */
  border: '#36d49b',
  borderHot: '#d8fff1',
  flash: '#f1c15a',
  cityLight: '#fff2c7',
  capitalLight: '#ffc861',
  listedLight: '#aeffdf',
  ripple: '#f3d08a',
  edge: '#f2c35b',
};

/** 0..1, eased so a state with a few listings is visibly different from one with none, but a giant never swamps the rest. */
export function intensityFor(stat: StateStat | undefined, max: number): number {
  if (!stat || stat.count <= 0 || max <= 0) return 0;
  return Math.min(1, 0.25 + 0.75 * Math.sqrt(stat.count / max));
}

export function maxCount(stats: ReadonlyMap<string, StateStat>): number {
  let m = 0;
  for (const s of stats.values()) if (s.count > m) m = s.count;
  return m;
}

/** Linear blend of two hex colours; used by the SVG renderer (the WebGL scene blends with THREE.Color). */
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) => Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t);
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}
