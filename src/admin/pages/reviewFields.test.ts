import test from 'node:test';
import assert from 'node:assert/strict';
import { changedWords, comparisonRows, distanceLabel, linkUrl, matchSummary, mapLink } from './reviewFields';
import type { ReviewListing } from '../api';
import { fitPins, mapFrame, maxZoom, pinOffsets, project } from './reviewMap';

const listing: ReviewListing = {
  name: 'Gardenia Guest House', address: null, category: 'Hotels', subcategory: 'tourism:guest_house',
  id: 'a', state: 'Enugu', lga: null, city: null, branch: null, phone: '0803 123 4567', secondaryPhone: null,
  email: null, website: 'https://www.example.org/', mapUrl: null, sourceId: null, sourceUrl: null,
  openingHours: null, coordinates: null,
};

test('compares business details without counting absent information as a match', () => {
  const rows = comparisonRows(listing, {
    ...listing, name: 'GARDENIA GUEST HOUSE', category: 'Food', subcategory: 'amenity:restaurant',
    phone: '+2348031234567', website: 'example.org', address:'130 Ogui Road',
  });
  const status = Object.fromEntries(rows.map(row => [row.key,row.status]));
  assert.equal(status.address,'Missing');
  assert.equal(status.email,'Absent');
  assert.equal(status.phone,'Same');
  assert.equal(status.website,'Same');
  assert.equal(status.subcategory,'Different');
  assert.equal(matchSummary(rows),'Same name, different category and service.');
});

test('keeps unit labels, street numbers and distinct website paths visible', () => {
  const rows = comparisonRows({ ...listing, name:'Hostel A',address:'10 Market Road' },
    { ...listing, name:'Hostel B',address:'11 Market Road',website:'https://example.org/branch' });
  assert.deepEqual(rows.filter(r => r.status==='Different').map(r => r.label),['Name','Street address','Website']);
  assert.deepEqual(changedWords('Hostel B Awka','Hostel A Awka'),['Hostel ','B',' Awka']);
  assert.deepEqual(changedWords('12A Market Road','12 Market Road'),['','12A',' Market Road']);
  assert.equal(distanceLabel(null),'Distance unknown');
  assert.equal(distanceLabel(0),'Less than 1 m apart');
  assert.equal(distanceLabel(0.7),'Less than 1 m apart');
  assert.equal(distanceLabel(100),'100 m apart');
  assert.equal(distanceLabel(100.001),'Just over 100 m apart');
  assert.equal(distanceLabel(100.49),'Just over 100 m apart');
  assert.equal(distanceLabel(100.5),'101 m apart');
  assert.equal(distanceLabel(230),'230 m apart');
  assert.equal(distanceLabel(1700),'1.7 km apart');
});

test('only links to safe web sources or an actual supplied location', () => {
  assert.equal(linkUrl('javascript:alert(1)'),null);
  assert.equal(mapLink(listing),null);
  assert.match(mapLink({...listing,coordinates:{latitude:6.45,longitude:7.5}})!,/mlat=6.45&mlon=7.5/);
  const original = 'https://maps.google.com/?q=6.45,7.5';
  assert.equal(mapLink({...listing,mapUrl:original,coordinates:{latitude:6.45,longitude:7.5}}),original);
});

test('street map fits both saved locations on mobile and desktop without reversing north and east', () => {
  const a = project({latitude:4,longitude:2.5});
  for (const b of [project({latitude:14.1,longitude:15}),project({latitude:4.00007,longitude:2.50005})]) {
    for (const width of [222,300,870]) {
      const size = {width,height:224};
      const view = fitPins(a,b,size);
      const {screen,tiles,scaleBar} = mapFrame(view,size);
      assert.ok(scaleBar.width > 30 && scaleBar.width <= 76);
      assert.ok(screen(a).x < screen(b).x && screen(a).y > screen(b).y);
      for (const {x,y} of [screen(a),screen(b)]) {
        assert.ok(x >= 71 && x <= width-71 && y >= 63 && y <= 161);
        assert.ok(tiles.some(t => t.left <= x && t.left+256 > x && t.top <= y && t.top+256 > y));
      }
      assert.ok(tiles.every(t => t.left < width && t.top < size.height && t.left > -256 && t.top > -256));
    }
  }
});

test('coincident and neighbouring pins keep their exact tips and readable labels', () => {
  const size = {width:290,height:224};
  const a = project({latitude:6.44577,longitude:7.498702});
  assert.equal(fitPins(a,null,size).zoom,16);
  const view = fitPins(a,a,size);
  assert.equal(view.zoom,maxZoom);
  const {screen} = mapFrame(view,size);
  assert.deepEqual(pinOffsets(screen(a),screen(a)),[-24,24]);
  const b = project({latitude:6.445722,longitude:7.498626});
  const [left,right] = pinOffsets(screen(a),screen(b));
  assert.ok(screen(a).x + left - screen(b).x - right >= 47.99);
  assert.deepEqual(pinOffsets(null,screen(b)),[0,0]);
  assert.deepEqual(pinOffsets({x:0,y:0},{x:60,y:0}),[0,0]);
});
