import { test } from 'node:test';
import assert from 'node:assert/strict';
import { behind } from '../scripts/lib/live.mts';
import { fixture } from './fixture.mjs';
import { MALMO } from './support/city.mjs';

const TODAY = '2027-03-01';
const JOINS = '2027-03-04';

test('a site with the same data is not behind', () => {
  const quiz = { city: MALMO, items: fixture(), decoys: [] };
  assert.deepEqual(behind(quiz, structuredClone(quiz), TODAY, 10), []);
});

test('a site without a name that joins is behind from the day it joins', () => {
  const live = { city: MALMO, items: fixture(), decoys: [] };
  const main = structuredClone(live);
  const p = [12.99, 55.61];
  main.items.push({ name: 'Bro ny', kind: 'bridge', label: 'Bro', since: JOINS, point: p, geometry: { type: 'Point', coordinates: p } });
  const days = behind(live, main, TODAY, 30);
  assert.ok(days.length > 0);
  assert.ok(days[0] >= JOINS, days[0]);
});
