import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeNigeriaGeo } from '../../data/geo/nigeriaGeo.ts';
import raw from '../../data/geo/nigeriaStates.json' with { type: 'json' };
import type { NigeriaGeoFile } from '../../data/geo/types.ts';
import { intensityFor, maxCount, mixHex } from './atlasPalette.ts';
import { nearestInDirection } from './atlasNavigation.ts';
import { planAtlas } from './atlasSupport.ts';

const geo = decodeNigeriaGeo(raw as unknown as NigeriaGeoFile);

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
