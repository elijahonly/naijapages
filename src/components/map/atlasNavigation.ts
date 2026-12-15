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

export interface AtlasTap {
  key: string;
  timeStamp: number;
  clientX: number;
  clientY: number;
}

/** Two physical taps must land together on the same state. A picker preview never counts as a tap. */
export function isDoubleTap(previous: AtlasTap | null, next: AtlasTap): boolean {
  if (!previous || previous.key !== next.key) return false;
  const elapsed = next.timeStamp - previous.timeStamp;
  return elapsed >= 0 && elapsed <= DOUBLE_TAP_MS &&
    Math.hypot(next.clientX - previous.clientX, next.clientY - previous.clientY) <= 32;
}
