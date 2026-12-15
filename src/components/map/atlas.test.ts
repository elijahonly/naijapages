import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeNigeriaGeo } from '../../data/geo/nigeriaGeo.ts';
import raw from '../../data/geo/nigeriaStates.json' with { type: 'json' };
import type { NigeriaGeoFile } from '../../data/geo/types.ts';
import { loopArea, loopLength, nationalOutline, rotateLoopTo, simplifyLoop } from './atlasOutline.ts';
import { intensityFor, maxCount, mixHex } from './atlasPalette.ts';
import { atlasDestination, FOCUS_MS, isDoubleTap, nearestInDirection, OPEN_MS, stateZoom, zoomProgress } from './atlasNavigation.ts';
import { planAtlas } from './atlasSupport.ts';
import { parseRoute } from '../../lib/router.ts';

const geo = decodeNigeriaGeo(raw as unknown as NigeriaGeoFile);

describe('atlasDestination', () => {
  it('opens the matching directory for every boundary, including the FCT and hyphenated keys', () => {
    assert.equal(geo.states.length, 37);
    for (const state of geo.states) {
      const target = atlasDestination(state.key);
      assert.ok(target, state.key);
      assert.equal(target.key, state.key);
      assert.deepEqual(parseRoute(target.href), { name: 'state', key: state.key });
    }
  });

  it('does not navigate on a background click or an unknown state', () => {
    assert.equal(atlasDestination(null), null);
    assert.equal(atlasDestination('unknown'), null);
  });
});

describe('map double-tap', () => {
  const first = { key: 'lagos', clientX: 230, clientY: 165, timeStamp: 1100 };

  it('previews on the first tap and accepts small finger movement on the next', () => {
    assert.equal(isDoubleTap(null, first), false);
    assert.ok(isDoubleTap(first, { ...first, timeStamp: 1340, clientX: 243, clientY: 157 }));
    assert.ok(isDoubleTap(first, { ...first, timeStamp: 1600, clientX: 262 }));
  });

  it('keeps a stationary double-click on the original state as the map zooms underneath', () => {
    const second = { ...first, key: 'ogun', timeStamp: 1420 };
    assert.ok(isDoubleTap(first, second, true));
    assert.ok(isDoubleTap(first, { ...second, key: null }, true));
    assert.equal(isDoubleTap(first, { ...second, clientX: 245 }, true), false);
    assert.equal(isDoubleTap(first, { ...second, timeStamp: 1610 }, true), false);
    assert.equal(isDoubleTap({ ...first, key: null }, second, true), false);
  });

  it('rejects a different state, distant second tap, stale tap or reversed event order', () => {
    assert.equal(isDoubleTap(first, { ...first, key: 'ogun', timeStamp: 1190 }), false);
    assert.equal(isDoubleTap(first, { ...first, clientX: 254, clientY: 189 }), false);
    assert.equal(isDoubleTap(first, { ...first, timeStamp: 1601 }), false);
    assert.equal(isDoubleTap(first, { ...first, timeStamp: 990 }), false);
  });
});

describe('atlas zoom', () => {
  it('fits every state in the preview with a closer view for entry', () => {
    for (const state of geo.states) {
      const [w, s, e, n] = state.bbox;
      const preview = stateZoom(state, false);
      assert.ok(preview > 1 && preview < stateZoom(state, true), state.key);
      assert.ok(Math.max(e - w, n - s) * preview < 0.7, state.key);
    }
    assert.ok(stateZoom(geo.byKey.get('fct')!, false) > stateZoom(geo.byKey.get('borno')!, false));
  });

  it('eases both directions and finishes entry faster than a single-click zoom', () => {
    assert.ok(OPEN_MS < FOCUS_MS);
    for (const entering of [true, false]) {
      const duration = entering ? OPEN_MS : FOCUS_MS;
      for (const [from, to] of [[3, 1], [1, 3]]) {
        const progress = (ms: number) => zoomProgress(ms, entering, from, to);
        assert.equal(progress(-1), 0);
        assert.equal(progress(duration), 1);
        assert.equal(progress(duration + 20), 1);
        assert.ok(progress(duration / 4) < progress(duration / 2));
        const mid = from + (to - from) * progress(duration / 2);
        assert.ok(Math.abs(1 / mid - (1 / from + 1 / to) / 2) < 1e-8);
      }
    }
  });
});

describe('planAtlas', () => {
  const good = { webgl: true, deviceMemory: 8, cores: 8 };

  it('uses full quality 3D on a capable desktop', () => {
    assert.deepEqual(planAtlas(good), { use3d: true, quality: 'high' });
  });

  it('steps down for touch devices and modest hardware', () => {
    assert.equal(planAtlas({ ...good, coarsePointer: true }).quality, 'medium');
    assert.equal(planAtlas({ ...good, deviceMemory: 4 }).quality, 'medium');
    assert.equal(planAtlas({ ...good, deviceMemory: 2 }).quality, 'low');
    assert.equal(planAtlas({ ...good, deviceMemory: 2 }).use3d, true);
  });

  it('falls back to the SVG map when 3D would be a poor experience', () => {
    assert.equal(planAtlas({ ...good, webgl: false }).use3d, false);
    assert.equal(planAtlas({ ...good, saveData: true }).reason, 'save-data');
    assert.equal(planAtlas({ ...good, prefersReducedData: true }).use3d, false);
    assert.equal(planAtlas({ ...good, softwareGl: true }).reason, 'software-gl');
    assert.equal(planAtlas({ ...good, deviceMemory: 1 }).use3d, false);
  });

  it('honours the ?atlas= override, but never forces 3D without WebGL', () => {
    assert.equal(planAtlas({ ...good, override: 'svg' }).use3d, false);
    assert.deepEqual(planAtlas({ ...good, softwareGl: true, override: 'high' }), { use3d: true, quality: 'high', forced: true });
    assert.equal(planAtlas({ webgl: false, override: 'high' }).use3d, false);
  });
});

describe('nearestInDirection', () => {
  it('walks between neighbouring states geographically', () => {
    // Ogun's label anchor is in its western interior, so heading east from Lagos lands on Ondo.
    assert.equal(nearestInDirection(geo.states, 'lagos', 'right'), 'ondo');
    assert.equal(nearestInDirection(geo.states, 'kano', 'up'), 'katsina');
    const southOfFct = nearestInDirection(geo.states, 'fct', 'down');
    assert.ok(['kogi', 'nasarawa'].includes(southOfFct ?? ''), `south of FCT was ${southOfFct}`);
  });

  it('stays put when there is nothing in that direction', () => {
    assert.equal(nearestInDirection(geo.states, 'borno', 'right'), null);
    assert.equal(nearestInDirection(geo.states, 'sokoto', 'up'), null);
  });

  it('can reach every state from the FCT by following arrow keys', () => {
    const seen = new Set<string>(['fct']);
    const queue = ['fct'];
    while (queue.length) {
      const k = queue.shift()!;
      for (const d of ['up', 'down', 'left', 'right'] as const) {
        const n = nearestInDirection(geo.states, k, d);
        if (n && !seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    assert.equal(seen.size, 37, `reachable by keyboard: ${seen.size}/37`);
  });
});

describe('data-driven visuals', () => {
  it('shows nothing for empty data and eases growth', () => {
    assert.equal(intensityFor(undefined, 10), 0);
    assert.equal(intensityFor({ count: 0, verified: 0 }, 10), 0);
    assert.equal(maxCount(new Map()), 0);
    const one = intensityFor({ count: 1, verified: 0 }, 100);
    const many = intensityFor({ count: 100, verified: 0 }, 100);
    assert.ok(one > 0.25 && one < 0.5);
    assert.equal(many, 1);
  });

  it('mixes colours linearly', () => {
    assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
    assert.equal(mixHex('#102030', '#102030', 0.7), '#102030');
  });
});

describe('nationalOutline', () => {
  const loops = nationalOutline(geo);
  const main = loops[0];
  const q = geo.meta.precision;
  const id = (x: number, y: number) => `${Math.round(x / q)},${Math.round(y / q)}`;

  it('traces one main loop around the whole country, land on its left', () => {
    assert.ok(loops.length >= 1);
    assert.ok(loopArea(main) > 0, 'counter-clockwise');
    const [minX, minY, maxX, maxY] = geo.meta.bounds;
    let lo = [Infinity, Infinity];
    let hi = [-Infinity, -Infinity];
    for (let i = 0; i < main.length; i += 2) {
      lo = [Math.min(lo[0], main[i]), Math.min(lo[1], main[i + 1])];
      hi = [Math.max(hi[0], main[i]), Math.max(hi[1], main[i + 1])];
    }
    const eps = 0.002;
    assert.ok(Math.abs(lo[0] - minX) < eps && Math.abs(hi[0] - maxX) < eps, 'spans the national width');
    assert.ok(Math.abs(lo[1] - minY) < eps && Math.abs(hi[1] - maxY) < eps, 'spans the national height');
    // Far more area than any single state: it is the country, not one state's ring.
    const biggestState = Math.max(...geo.states.map((s) => s.area));
    assert.ok(loopArea(main) > biggestState * 5);
  });

  it('drops every internal border (the landlocked FCT contributes nothing)', () => {
    const outline = new Set<string>();
    for (const loop of loops) for (let i = 0; i < loop.length; i += 2) outline.add(id(loop[i], loop[i + 1]));
    const fct = geo.byKey.get('fct')!;
    let onOutline = 0;
    for (const rings of fct.polygons) for (const ring of rings) for (let i = 0; i < ring.length; i += 2) if (outline.has(id(ring[i], ring[i + 1]))) onOutline += 1;
    assert.equal(onOutline, 0);
    // Coastal Lagos does touch it.
    const lagos = geo.byKey.get('lagos')!;
    let lagosOnOutline = 0;
    for (const rings of lagos.polygons) for (const ring of rings) for (let i = 0; i < ring.length; i += 2) if (outline.has(id(ring[i], ring[i + 1]))) lagosOnOutline += 1;
    assert.ok(lagosOnOutline > 10, `Lagos vertices on the outline: ${lagosOnOutline}`);
  });

  it('simplifies without changing direction or losing the shape', () => {
    const simple = simplifyLoop(main, 0.0015);
    assert.ok(simple.length < main.length);
    assert.ok(simple.length >= 60, `kept ${simple.length / 2} vertices`);
    assert.ok(loopArea(simple) > 0);
    assert.ok(Math.abs(loopArea(simple) - loopArea(main)) / loopArea(main) < 0.02);
  });

  it('can start the loop anywhere without changing it', () => {
    const lagos = geo.byKey.get('lagos')!.anchor;
    const turned = rotateLoopTo(main, lagos[0], lagos[1]);
    assert.equal(turned.length, main.length);
    assert.ok(Math.abs(loopLength(turned) - loopLength(main)) < 1e-6);
    assert.ok(Math.abs(loopArea(turned) - loopArea(main)) < 1e-9);
    const d = Math.hypot(turned[0] - lagos[0], turned[1] - lagos[1]);
    assert.ok(d < 0.06, `starts near Lagos (${d.toFixed(3)})`);
  });
});
