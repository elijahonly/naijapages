import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBusinessLocationLine, formatStateLabel, hasDistinctStreetAddress } from './format';

test('formatStateLabel handles FCT and state suffix cleanly', () => {
  assert.equal(formatStateLabel('Lagos'), 'Lagos State');
  assert.equal(formatStateLabel('Lagos State'), 'Lagos State');
  assert.equal(formatStateLabel('FCT'), 'Abuja (FCT)');
  assert.equal(formatStateLabel(''), 'Nigeria');
});

test('hasDistinctStreetAddress ignores addresses that only repeat LGA and state', () => {
  assert.equal(hasDistinctStreetAddress('Ikeja, Lagos State', 'Ikeja', 'Lagos'), false);
  assert.equal(hasDistinctStreetAddress('Abuja Municipal, Abuja (FCT)', 'Abuja Municipal', 'FCT'), false);
  assert.equal(hasDistinctStreetAddress('Lagos, Nigeria', 'Ikeja', 'Lagos'), false);
  assert.equal(hasDistinctStreetAddress('14 Adeola Odeku Street, Victoria Island', 'Eti-Osa', 'Lagos'), true);
});

test('formatBusinessLocationLine avoids repeating LGA and state segments', () => {
  assert.equal(
    formatBusinessLocationLine('Ikeja, Lagos State', 'Ikeja', 'Lagos'),
    'Ikeja, Lagos State',
  );
  assert.equal(
    formatBusinessLocationLine('14 Adeola Odeku St', 'Eti-Osa', 'Lagos'),
    '14 Adeola Odeku St, Eti-Osa, Lagos State',
  );
  assert.equal(
    formatBusinessLocationLine('14 Adeola Odeku St, Ikeja', 'Ikeja', 'Lagos'),
    '14 Adeola Odeku St, Ikeja, Lagos State',
  );
  assert.equal(
    formatBusinessLocationLine('Wuse II, Abuja', 'Abuja Municipal', 'FCT'),
    'Wuse II, Abuja, Abuja Municipal',
  );
});
