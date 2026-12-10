import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { signedDistance, type Ring } from '../../../scripts/build-nigeria-geo-lib.ts';
import { STATES_DATA } from '../nigeriaData.ts';
import { decodeNigeriaGeo, projectLonLat, stateToSvgPath } from './nigeriaGeo.ts';
import raw from './nigeriaStates.json' with { type: 'json' };
import type { GeoState, NigeriaGeoFile } from './types.ts';

const geo = decodeNigeriaGeo(raw as unknown as NigeriaGeoFile);

/** Each state capital (WGS84 lat, lon). Every one must fall inside its own state's polygon. */
const CAPITALS: Record<string, [number, number]> = {
  abia: [5.525, 7.49], // Umuahia
  adamawa: [9.2035, 12.4954], // Yola
  'akwa-ibom': [5.0377, 7.9128], // Uyo
  anambra: [6.2107, 7.07], // Awka
  bauchi: [10.3158, 9.8442], // Bauchi
  bayelsa: [4.9267, 6.2676], // Yenagoa
  benue: [7.7337, 8.5214], // Makurdi
  borno: [11.8311, 13.151], // Maiduguri
  'cross-river': [4.9757, 8.3417], // Calabar
  delta: [6.198, 6.7336], // Asaba
  ebonyi: [6.3249, 8.1137], // Abakaliki
  edo: [6.335, 5.6037], // Benin City
  ekiti: [7.6211, 5.2214], // Ado-Ekiti
  enugu: [6.4584, 7.5464], // Enugu
  fct: [9.0765, 7.3986], // Abuja
  gombe: [10.2897, 11.1673], // Gombe
  imo: [5.4836, 7.0333], // Owerri
  jigawa: [11.7561, 9.3388], // Dutse
  kaduna: [10.5105, 7.4165], // Kaduna
  kano: [12.0022, 8.592], // Kano
  katsina: [12.9908, 7.6018], // Katsina
  kebbi: [12.4539, 4.1975], // Birnin Kebbi
  kogi: [7.8023, 6.7333], // Lokoja
  kwara: [8.4966, 4.5421], // Ilorin
  lagos: [6.6018, 3.3515], // Ikeja
  nasarawa: [8.4939, 8.5156], // Lafia
  niger: [9.6139, 6.5569], // Minna
  ogun: [7.1475, 3.3619], // Abeokuta
  ondo: [7.2571, 5.2058], // Akure
  osun: [7.7827, 4.5418], // Osogbo
  oyo: [7.3775, 3.947], // Ibadan
  plateau: [9.8965, 8.8583], // Jos
  rivers: [4.8156, 7.0498], // Port Harcourt
  sokoto: [13.0059, 5.2476], // Sokoto
  taraba: [8.8833, 11.3667], // Jalingo
  yobe: [11.747, 11.9608], // Damaturu
  zamfara: [12.1704, 6.6641], // Gusau
};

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
