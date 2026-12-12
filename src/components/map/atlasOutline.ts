import type { NigeriaGeo } from '../../data/geo/nigeriaGeo';

/** A closed loop in map units, `[x0, y0, x1, y1, …]`, not repeating the first vertex. */
export type Loop = Float32Array;

/**
 * Nigeria's outer boundary (coastline and international frontier), derived from the state polygons. Neighbouring states
 * share exact vertices, so every internal border is stored twice, once in each direction: those edges cancel and only
 * the outside remains. Edge directions are kept, so land is always on the left of each loop. Largest loop first.
 */
export function nationalOutline(geo: NigeriaGeo): Loop[] {
  const q = geo.meta.precision;
  const id = (x: number, y: number) => `${Math.round(x / q)},${Math.round(y / q)}`;

  const edges = new Map<string, { from: string; to: string; x: number; y: number }>();
  for (const state of geo.states) {
    for (const rings of state.polygons) {
      for (const ring of rings) {
        const n = ring.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const from = id(ring[i * 2], ring[i * 2 + 1]);
          const to = id(ring[j * 2], ring[j * 2 + 1]);
          if (from === to) continue;
          const reverse = `${to}>${from}`;
          if (edges.has(reverse)) edges.delete(reverse);
          else edges.set(`${from}>${to}`, { from, to, x: ring[i * 2], y: ring[i * 2 + 1] });
        }
      }
    }
  }

  const outgoing = new Map<string, string[]>();
  for (const [k, e] of edges) (outgoing.get(e.from) ?? outgoing.set(e.from, []).get(e.from)!).push(k);

  const used = new Set<string>();
  const loops: Loop[] = [];
  for (const start of edges.keys()) {
    if (used.has(start)) continue;
    const points: number[] = [];
    let k: string | undefined = start;
    while (k && !used.has(k)) {
      used.add(k);
      const e: { from: string; to: string; x: number; y: number } = edges.get(k)!;
      points.push(e.x, e.y);
      k = outgoing.get(e.to)?.find((c) => !used.has(c));
    }
    if (points.length >= 6) loops.push(Float32Array.from(points));
  }
  return loops.sort((a, b) => Math.abs(loopArea(b)) - Math.abs(loopArea(a)));
}

/** Signed area (shoelace): positive for counter-clockwise loops (north up). */
export function loopArea(loop: Loop): number {
  let sum = 0;
  const n = loop.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    sum += loop[i * 2] * loop[j * 2 + 1] - loop[j * 2] * loop[i * 2 + 1];
  }
  return sum / 2;
}

/** Perimeter of a closed loop. */
export function loopLength(loop: Loop): number {
  let len = 0;
  const n = loop.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    len += Math.hypot(loop[j * 2] - loop[i * 2], loop[j * 2 + 1] - loop[i * 2 + 1]);
  }
  return len;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Douglas-Peucker on a closed loop: drops wiggles smaller than `tolerance` (map units) and keeps the loop's direction. */
export function simplifyLoop(loop: Loop, tolerance: number): Loop {
  const n = loop.length / 2;
  if (n <= 4 || tolerance <= 0) return loop;
  // Split at vertex 0 and the vertex farthest from it, so the two halves are open polylines with fixed endpoints.
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(loop[i * 2] - loop[0], loop[i * 2 + 1] - loop[1]);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const stack: Array<[number, number]> = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const bi = b % n;
    let idx = -1;
    let max = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(loop[i * 2], loop[i * 2 + 1], loop[a * 2], loop[a * 2 + 1], loop[bi * 2], loop[bi * 2 + 1]);
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(loop[i * 2], loop[i * 2 + 1]);
  return Float32Array.from(out);
}

/** The same loop, starting at the vertex nearest (x, y). */
export function rotateLoopTo(loop: Loop, x: number, y: number): Loop {
  const n = loop.length / 2;
  let start = 0;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(loop[i * 2] - x, loop[i * 2 + 1] - y);
    if (d < best) {
      best = d;
      start = i;
    }
  }
  if (start === 0) return loop;
  const out = new Float32Array(loop.length);
  out.set(loop.subarray(start * 2));
  out.set(loop.subarray(0, start * 2), loop.length - start * 2);
  return out;
}
