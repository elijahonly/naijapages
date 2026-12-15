import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { signedDistance, type Ring } from '../../../scripts/build-nigeria-geo-lib.ts';
import { STATES_DATA } from '../nigeriaData.ts';
import { STATE_CAPITALS as CAPITALS } from './capitals.ts';
import { decodeNigeriaGeo, isolateState, projectLonLat, stateToSvgPath } from './nigeriaGeo.ts';
import raw from './nigeriaStates.json' with { type: 'json' };
import type { GeoState, NigeriaGeoFile } from './types.ts';

const geo = decodeNigeriaGeo(raw as unknown as NigeriaGeoFile);

const toRings = (flat: Float32Array[]): Ring[] =>
  flat.map((r) => {
    const ring: Ring = [];
    for (let i = 0; i < r.length; i += 2) ring.push([r[i], r[i + 1]]);
    return ring;
  });

const contains = (state: GeoState, x: number, y: number) =>
  state.polygons.some((polygon) => signedDistance(x, y, toRings(polygon)) > 0);

describe('Nigeria boundary dataset', () => {
  it('contains exactly the 36 states and the FCT the directory knows about', () => {
    assert.equal(geo.states.length, 37);
    assert.deepEqual(
      geo.states.map((s) => s.key).sort(),
      STATES_DATA.map((s) => s.key).sort(),
    );
    for (const info of STATES_DATA) assert.equal(geo.byKey.get(info.key)?.name, info.name, `name for ${info.key}`);
  });

  it('records where the data came from and under what licence', () => {
    assert.match(geo.meta.sourceCommit, /^[0-9a-f]{40}$/);
    assert.match(geo.meta.licence, /Public domain/i);
    assert.equal(geo.meta.count, 37);
  });

  it('is normalised to a national width of exactly one unit', () => {
    const [minX, , maxX] = geo.meta.bounds;
    assert.ok(Math.abs(maxX - minX - 1) < 1e-3, `width ${maxX - minX}`);
  });

  it('keeps every coordinate inside the national bounds', () => {
    const [minX, minY, maxX, maxY] = geo.meta.bounds;
    const eps = geo.meta.precision * 2;
    for (const s of geo.states) {
      for (const rings of s.polygons) {
        assert.ok(rings[0].length >= 6, `${s.key} outer ring has at least three vertices`);
        for (const ring of rings) {
          for (let i = 0; i < ring.length; i += 2) {
            assert.ok(ring[i] >= minX - eps && ring[i] <= maxX + eps, `${s.key} x in range`);
            assert.ok(ring[i + 1] >= minY - eps && ring[i + 1] <= maxY + eps, `${s.key} y in range`);
          }
        }
      }
    }
  });

  it('puts every state capital inside its own state polygon', () => {
    assert.equal(Object.keys(CAPITALS).length, 37);
    const misplaced: string[] = [];
    for (const [key, [lat, lon]] of Object.entries(CAPITALS)) {
      const state = geo.byKey.get(key);
      assert.ok(state, `state ${key} exists`);
      const [x, y] = projectLonLat(geo.meta, lon, lat);
      if (!contains(state, x, y)) misplaced.push(key);
    }
    assert.deepEqual(misplaced, [], `capitals outside their state: ${misplaced.join(', ')}`);
  });

  it('rejects a capital placed in the wrong state (negative control)', () => {
    const [kanoLat, kanoLon] = CAPITALS.kano;
    const [x, y] = projectLonLat(geo.meta, kanoLon, kanoLat);
    assert.equal(contains(geo.byKey.get('lagos')!, x, y), false);
    assert.equal(contains(geo.byKey.get('kano')!, x, y), true);
  });

  it('places each label anchor inside its state, well away from the border', () => {
    for (const s of geo.states) {
      const largest = s.polygons.reduce((best, cur) =>
        Math.abs(cur[0].length) > Math.abs(best[0].length) ? cur : best,
      );
      assert.ok(signedDistance(s.anchor[0], s.anchor[1], toRings(largest)) > 0, `${s.key} anchor is inside`);
    }
  });

  it('keeps neighbouring borders identical, so states tile without gaps', () => {
    const owners = new Map<string, Set<string>>();
    for (const s of geo.states) {
      for (const rings of s.polygons) {
        for (const ring of rings) {
          for (let i = 0; i < ring.length; i += 2) {
            const k = `${Math.round(ring[i] / geo.meta.precision)},${Math.round(ring[i + 1] / geo.meta.precision)}`;
            (owners.get(k) ?? owners.set(k, new Set()).get(k)!).add(s.key);
          }
        }
      }
    }
    const shared = [...owners.values()].filter((o) => o.size > 1).length;
    assert.ok(shared > 2000, `expected thousands of shared border vertices, got ${shared}`);
  });

  it('has recognisable relative sizes (Borno and Niger largest, Lagos smallest)', () => {
    const bySize = [...geo.states].sort((a, b) => b.area - a.area).map((s) => s.key);
    assert.ok(bySize.slice(0, 4).includes('borno'));
    assert.ok(bySize.slice(0, 4).includes('niger'));
    assert.equal(bySize[bySize.length - 1], 'lagos');
  });

  it('produces closed SVG path data for a state', () => {
    const d = stateToSvgPath(geo.byKey.get('fct')!, 1000);
    assert.match(d, /^M-?\d/);
    assert.ok(d.endsWith('Z'));
    assert.ok((d.match(/L/g) ?? []).length >= 30);
  });
});

describe('individual state maps', () => {
  it('centres all 37 boundaries without distorting rings or moving capitals', () => {
    const snapshot = structuredClone(geo);
    for (const original of geo.states) {
      const { key } = original;
      const local = isolateState(geo, key);
      const [state] = local.states;
      assert.equal(local.states.length, 1);
      assert.equal(local.byKey.get(key), state);
      assert.deepEqual(local.meta.bounds, state.bbox);
      const [west, south, east, north] = state.bbox;
      assert.ok(Math.abs(west + east) < 1e-6 && Math.abs(south + north) < 1e-6, key);
      assert.ok(Math.abs(Math.max(east - west, north - south) - 1) < 1e-6, key);
      const [w, s, e, n] = original.bbox;
      assert.ok(Math.abs((east - west) / (north - south) - (e - w) / (n - s)) < 1e-6, key);
      assert.deepEqual(state.polygons.map(p => p.map(r => r.length)), original.polygons.map(p => p.map(r => r.length)));
      assert.ok(contains(state, ...state.anchor), key);
      const [lat, lon] = CAPITALS[key];
      const [x, y] = projectLonLat(local.meta, lon, lat);
      assert.ok(contains(state, x, y), key);
      const [nx, ny] = projectLonLat(geo.meta, lon, lat);
      assert.ok(Math.abs((x - west) / (east - west) - (nx - w) / (e - w)) < 1e-6, key);
      assert.ok(Math.abs((y - south) / (north - south) - (ny - s) / (n - s)) < 1e-6, key);
    }
    assert.deepEqual(geo, snapshot);
  });

  it('rejects an unknown state', () => {
    assert.throws(() => isolateState(geo, 'unknown'), /Unknown map boundary/);
  });
});
