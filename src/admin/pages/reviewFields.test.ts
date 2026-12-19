import test from 'node:test';
import assert from 'node:assert/strict';
import { changedWords, comparisonRows, distanceLabel, linkUrl, matchSummary, mapLink } from './reviewFields';
import type { ReviewListing } from '../api';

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
  assert.equal(distanceLabel(230),'230 m apart');
  assert.equal(distanceLabel(1700),'1.7 km apart');
});

test('only links to safe web sources or an actual supplied location', () => {
  assert.equal(linkUrl('javascript:alert(1)'),null);
  assert.equal(mapLink(listing),null);
  assert.match(mapLink({...listing,coordinates:{latitude:6.45,longitude:7.5}})!,/mlat=6.45&mlon=7.5/);
});
