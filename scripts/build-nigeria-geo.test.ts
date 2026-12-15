import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import raw from '../src/data/geo/nigeriaStates.json' with { type: 'json' };
import type { NigeriaGeoFile } from '../src/data/geo/types.ts';
import { readFileSync } from 'node:fs';
import { buildOutline, faviconSvg } from './build-nigeria-geo.ts';
import {
  ISO_TO_KEY,
  outerLoops,
  removeSpikes,
  simplifyClosed,
  type Ring,
  boundsOf,
  centroidOf,
  deltaDecode,
  deltaEncode,
  makeNormaliser,
  mercator,
  polygonArea,
  poleOfInaccessibility,
  quantiseRing,
  signedArea,
  signedDistance,
} from './build-nigeria-geo-lib.ts';

const square: Ring = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

describe('build-nigeria-geo-lib', () => {
  it('maps exactly 37 distinct ISO codes to 37 distinct state keys', () => {
    assert.equal(Object.keys(ISO_TO_KEY).length, 37);
    assert.equal(new Set(Object.values(ISO_TO_KEY)).size, 37);
  });

  it('projects with Web Mercator (equator is y=0, x is longitude in radians)', () => {
    const [x, y] = mercator(90, 0);
    assert.ok(Math.abs(x - Math.PI / 2) < 1e-12);
    assert.ok(Math.abs(y) < 1e-12);
    assert.ok(mercator(0, 10)[1] > 0.17 && mercator(0, 10)[1] < 0.18);
  });

  it('normalises so the extent is one unit wide and centred on the origin', () => {
    const b = boundsOf([[2, 1], [14, 11]]);
    const n = makeNormaliser(b);
    assert.deepEqual(n([2, 1]), [-0.5, -(5 / 12)]);
    assert.deepEqual(n([14, 11]), [0.5, 5 / 12]);
  });

  it('quantises, drops the closing vertex and collapses duplicates', () => {
    const ring: Ring = [[0, 0], [0.00004, 0.00001], [1, 0], [1, 1], [0, 0]];
    assert.deepEqual(quantiseRing(ring, 0.1), [[0, 0], [10, 0], [10, 10]]);
    assert.deepEqual(quantiseRing([[0, 0], [0, 0], [1, 1]], 0.1), []);
  });

  it('round-trips delta encoding', () => {
    const ring: Ring = [[5, -3], [8, -1], [2, 7], [-4, 7]];
    assert.deepEqual(deltaEncode(ring), [5, -3, 3, 2, -6, 8, -6, 0]);
    assert.deepEqual(deltaDecode(deltaEncode(ring)), ring);
  });

  it('computes signed area, polygon area with holes, and centroid', () => {
    assert.equal(signedArea(square), 100);
    assert.equal(signedArea([...square].reverse()), -100);
    const hole: Ring = [[2, 2], [2, 4], [4, 4], [4, 2]];
    assert.equal(polygonArea([square, hole]), 96);
    assert.deepEqual(centroidOf([[square]]), [5, 5]);
  });

  it('measures signed distance: positive inside, negative outside', () => {
    assert.equal(signedDistance(5, 5, [square]), 5);
    assert.equal(signedDistance(-3, 5, [square]), -3);
    const hole: Ring = [[4, 4], [4, 6], [6, 6], [6, 4]];
    assert.ok(signedDistance(5, 5, [square, hole]) < 0, 'inside a hole counts as outside');
  });

  it('finds an interior label point for a concave C shape where the centroid falls outside', () => {
    const c: Ring = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10]];
    const centroid = centroidOf([[c]]);
    assert.ok(signedDistance(centroid[0], centroid[1], [c]) < 1.5, 'centroid hugs the edge of the C');
    const pole = poleOfInaccessibility([c]);
    assert.ok(signedDistance(pole[0], pole[1], [c]) > 0.95, 'pole is well inside');
  });
});

describe('national outline', () => {
  it('keeps the boundary of two adjacent counter-clockwise squares and drops their shared edge', () => {
    const a: Ring = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const b: Ring = [[10, 0], [20, 0], [20, 10], [10, 10]];
    const loops = outerLoops([a, b]);
    assert.equal(loops.length, 1);
    assert.equal(Math.abs(signedArea(loops[0])), 200, 'a 20 x 10 rectangle');
  });

  it('simplifies a closed loop and strips needle-thin spikes', () => {
    const jagged: Ring = [[0, 0], [3, 0.01], [6, -0.01], [10, 0], [10, 3], [10.01, 6], [10, 10], [6, 10.01], [3, 9.99], [0, 10], [0, 6], [-0.01, 3]];
    assert.ok(simplifyClosed(jagged, 0.1).length < jagged.length);
    const spiky: Ring = [[0, 0], [5, 0], [5.0, -20], [5.01, 0], [10, 0], [10, 10], [0, 10], [0, 5], [0, 4], [0, 3]];
    assert.ok(removeSpikes(spiky).length < spiky.length);
  });

  it('keeps the shipped flag favicon in sync with the boundary generator', () => {
    const svg = faviconSvg(buildOutline(raw as unknown as NigeriaGeoFile));
    assert.equal(svg, readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8'));
    assert.deepEqual([...svg.matchAll(/stop-color="(.*?)"/g)].map((m) => m[1]), [
      '#008751', '#008751', '#fff', '#fff', '#008751',
    ]);
  });

  it('draws the real national outline as one closed shape with Abuja inside it', () => {
    const o = buildOutline(raw as unknown as NigeriaGeoFile);
    assert.match(o.path, /^M[\d.\- ]+(L[\d.\- ]+)+Z$/);
    assert.equal(o.path.split('M').length - 1, 1, 'one mainland loop');
    assert.ok(Math.abs(o.width / o.height - 1.23) < 0.03, 'aspect ratio of Nigeria');

    // Re-read the path and test the capital dot with the same point-in-polygon the data tests use.
    const pts: Ring = o.path
      .slice(1, -1)
      .split('L')
      .map((pair) => pair.split(' ').map(Number) as [number, number]);
    assert.ok(pts.length > 60 && pts.length < 200, `outline has ${pts.length} points`);
    assert.ok(signedDistance(o.capital[0], o.capital[1], [pts]) > 4, 'Abuja dot is well inside the outline');
    assert.ok(signedDistance(2, 2, [pts]) < 0, 'the top-left corner of the box is outside Nigeria');
  });
});
