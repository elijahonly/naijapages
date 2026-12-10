import type { GeopoliticalZoneCode } from '../../types';
import type { StateStat } from './atlasTypes';

/**
 * Colours for the map. Everything starts as adire indigo with a faint tint per geopolitical zone
 * (neighbouring states read as a family). Real data adds to that: states that have listings take on a
 * jade tint and rise slightly; selection and hover use brass. With no listings at all the map is a calm,
 * uniform indigo relief, which is the honest picture of an empty directory.
 */
export const ZONE_TOP: Record<GeopoliticalZoneCode, string> = {
  NW: '#313c7c',
  NE: '#2d3877',
  NC: '#354182',
  SW: '#333b80',
  SS: '#2d4079',
  SE: '#3a3f86',
};

export const PALETTE = {
  stage: '#0a1022',
  side: '#0e1634',
  plinth: '#0b1129',
  listed: '#1f8a75',
  hoverTop: '#c9a04c',
  selectedTop: '#c08e2e',
  selectedSide: '#6f5019',
  groove: '#0a0f26',
  label: '#f2ecdf',
  /** Light effects. Brass for the border, selection and the intro; warm ivory for city lights; jade where listings are. */
  border: '#d39a35',
  borderHot: '#fff0c9',
  flash: '#f1c15a',
  cityLight: '#ffdca0',
  capitalLight: '#ffc861',
  listedLight: '#58e0b6',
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
