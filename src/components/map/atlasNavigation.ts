import type { GeoState } from '../../data/geo/nigeriaGeo';
import { getStateByKey } from '../../lib/places';
import { paths } from '../../lib/router';

/** A blank part of the map resets the preview. An empty directory is still a valid destination. */
export function atlasDestination(key: string | null) {
  const state = key && getStateByKey(key);
  return state ? { key: state.key, href: paths.state(state.key) } : null;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

const VECTORS: Record<Direction, [number, number]> = {
  up: [0, 1],
  down: [0, -1],
  left: [-1, 0],
  right: [1, 0],
};

/**
 * The state to move to when an arrow key is pressed: the nearest label anchor roughly in that direction (within 60 degrees),
 * with a penalty for drifting off-axis. Returns null when there is nothing that way, so the focus simply stays put.
 */
export function nearestInDirection(states: readonly GeoState[], fromKey: string, dir: Direction): string | null {
  const from = states.find((s) => s.key === fromKey);
  if (!from) return null;
  const [dx, dy] = VECTORS[dir];
  let best: string | null = null;
  let bestScore = Infinity;
  for (const s of states) {
    if (s.key === fromKey) continue;
    const vx = s.anchor[0] - from.anchor[0];
    const vy = s.anchor[1] - from.anchor[1];
    const dist = Math.hypot(vx, vy);
    if (dist === 0) continue;
    const cos = (vx * dx + vy * dy) / dist;
    if (cos < 0.5) continue;
    const score = dist * (1 + (1 - cos) * 1.5);
    if (score < bestScore) {
      bestScore = score;
      best = s.key;
    }
  }
  return best;
}

export const ARROW_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export const DOUBLE_TAP_MS = 500;
export const FOCUS_MS = 620;
export const OPEN_MS = 340;

/** Keep some neighbours visible during preview. A second activation takes the camera closer. */
export function stateZoom(state: GeoState, entering: boolean): number {
  const [west, south, east, north] = state.bbox;
  const span = Math.max(east - west, north - south);
  const preview = Math.max(1.8, Math.min(3.6, 0.46 / span));
  return entering ? preview * 1.35 : preview;
}

/** Ease magnification, the inverse of a viewBox width or camera distance. This keeps the
 * apparent speed consistent on deep zooms, including when reversing a move halfway through. */
export function zoomProgress(elapsed: number, entering: boolean, from: number, to: number): number {
  const t = Math.max(0, Math.min(1, elapsed / (entering ? OPEN_MS : FOCUS_MS)));
  const eased = t * t * (3 - 2 * t);
  return eased * from / ((1 - eased) * to + eased * from);
}

export interface AtlasTap {
  key: string | null;
  timeStamp: number;
  clientX: number;
  clientY: number;
}

/** A zoom can move a different boundary under a stationary finger. Only allow a changed hit
 * in a small area around the first contact, and only when the original target has moved. */
export function isDoubleTap(previous: AtlasTap | null, next: AtlasTap, targetMoved = false): boolean {
  if (!previous?.key) return false;
  const elapsed = next.timeStamp - previous.timeStamp;
  if (elapsed < 0 || elapsed > DOUBLE_TAP_MS) return false;
  const distance = Math.hypot(next.clientX - previous.clientX, next.clientY - previous.clientY);
  return previous.key === next.key ? distance <= 32 : targetMoved && distance <= 12;
}
