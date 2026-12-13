import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { legacyHashToPath, parseRoute, paths } from './router.ts';

describe('parseRoute', () => {
  it('maps the public pages to clean paths', () => {
    assert.deepEqual(parseRoute('/'), { name: 'home' });
    assert.deepEqual(parseRoute(''), { name: 'home' });
    assert.deepEqual(parseRoute('/explore'), { name: 'explore' });
    assert.deepEqual(parseRoute('/explore/'), { name: 'explore' });
    assert.deepEqual(parseRoute('/marketplace'), { name: 'marketplace' });
    assert.deepEqual(parseRoute('/about'), { name: 'about' });
    assert.deepEqual(parseRoute('/contact'), { name: 'contact' });
    assert.deepEqual(parseRoute('/states'), { name: 'states' });
  });

  it('reads state, category, business, and marketplace post keys', () => {
    assert.deepEqual(parseRoute('/states/Lagos'), { name: 'state', key: 'lagos' });
    assert.deepEqual(parseRoute('/states/akwa-ibom'), { name: 'state', key: 'akwa-ibom' });
    assert.deepEqual(parseRoute('/categories/Food'), { name: 'category', key: 'food' });
    assert.deepEqual(parseRoute('/categories'), { name: 'explore' });
    assert.deepEqual(parseRoute('/business/ngb_first-bank-of-nigeria-ltd'), { name: 'business', id: 'ngb_first-bank-of-nigeria-ltd' });
    assert.deepEqual(parseRoute('/business'), { name: 'explore' });
    assert.deepEqual(parseRoute('/marketplace/ad_123'), { name: 'marketplaceItem', id: 'ad_123' });
  });

  it('does not throw on malformed percent-encoding', () => {
    assert.deepEqual(parseRoute('/states/%E0%A4%A'), { name: 'state', key: '%e0%a4%a' });
  });

  it('treats unknown or over-deep paths as not found', () => {
    assert.deepEqual(parseRoute('/nope'), { name: 'notfound' });
    assert.deepEqual(parseRoute('/about/team'), { name: 'notfound' });
    assert.deepEqual(parseRoute('/states/lagos/extra'), { name: 'notfound' });
    assert.deepEqual(parseRoute('/explore/pizza'), { name: 'notfound' });
    assert.deepEqual(parseRoute('/business/id/extra'), { name: 'notfound' });
  });

  it('keeps the admin console on the hash', () => {
    assert.deepEqual(parseRoute('/', '#/admin'), { name: 'admin', section: 'dashboard' });
    assert.deepEqual(parseRoute('/', '#/admin/businesses'), { name: 'admin', section: 'businesses' });
    assert.deepEqual(parseRoute('/', '#/admin?x=1'), { name: 'admin', section: 'dashboard' });
    assert.deepEqual(parseRoute('/admin', ''), { name: 'notfound' }, 'a /admin path is not the console');
  });

  it('ignores in-page anchors', () => {
    assert.deepEqual(parseRoute('/', '#categories'), { name: 'home' });
  });
});

describe('legacyHashToPath', () => {
  it('upgrades old public hash links to clean paths', () => {
    assert.equal(legacyHashToPath('#/about'), '/about');
    assert.equal(legacyHashToPath('#/marketplace'), '/marketplace');
    assert.equal(legacyHashToPath('#/contact?x=1'), '/contact?x=1');
    assert.equal(legacyHashToPath('#/'), '/');
    assert.equal(legacyHashToPath('#'), '/');
  });

  it('sends unknown legacy routes home, as the old router did', () => {
    assert.equal(legacyHashToPath('#/whatever'), '/');
  });

  it('never touches the admin console or in-page anchors', () => {
    assert.equal(legacyHashToPath('#/admin'), null);
    assert.equal(legacyHashToPath('#/admin/users'), null);
    assert.equal(legacyHashToPath('#categories'), null);
    assert.equal(legacyHashToPath(''), null);
  });
});

describe('paths', () => {
  it('builds stable URLs', () => {
    assert.equal(paths.state('akwa-ibom'), '/states/akwa-ibom');
    assert.equal(paths.category('Food'), '/categories/food');
    assert.equal(paths.business('ngb_first-bank'), '/business/ngb_first-bank');
    assert.equal(paths.marketplaceItem('ad_42'), '/marketplace/ad_42');
    assert.equal(paths.admin(), '/admin');
    assert.equal(paths.admin('users'), '/admin/users');
  });
});
