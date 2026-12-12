import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRobots, buildSitemap, publicPaths } from './seo-routes.ts';

describe('seo routes', () => {
  it('lists every state, every category and the main pages exactly once', () => {
    const paths = publicPaths();
    assert.equal(new Set(paths).size, paths.length, 'no duplicates');
    assert.equal(paths.filter((p) => p.startsWith('/states/')).length, 37);
    assert.equal(paths.filter((p) => p.startsWith('/categories/')).length, 11);
    for (const p of ['/', '/explore', '/states', '/marketplace', '/about', '/contact']) assert.ok(paths.includes(p), p);
    assert.ok(paths.includes('/states/akwa-ibom'));
    assert.ok(paths.includes('/states/fct'));
    assert.ok(!paths.some((p) => p.includes('admin')), 'the admin console is never advertised');
  });

  it('builds a valid sitemap with absolute URLs', () => {
    const xml = buildSitemap('https://naijapages.com.ng/');
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(xml, /<loc>https:\/\/naijapages\.com\.ng\/states\/lagos<\/loc>/);
    assert.ok(!xml.includes('https://naijapages.com.ng//'), 'no double slashes');
    assert.equal((xml.match(/<url>/g) ?? []).length, publicPaths().length);
  });

  it('points robots.txt at the sitemap and hides the admin redirect', () => {
    const robots = buildRobots('https://naijapages.com.ng');
    assert.match(robots, /Sitemap: https:\/\/naijapages\.com\.ng\/sitemap\.xml/);
    assert.match(robots, /Disallow: \/admin\.html/);
  });
});
