import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailySet, issue, setId, shareText } from '../src/app/daily.mts';
import { fixture } from './fixture.mjs';
import { MALMO } from './support/city.mjs';

const items = fixture();

test('city namespaces isolate deterministic series when calls are interleaved', () => {
  const other = { ...MALMO, id: 'lund', productName: 'Lundödle', seedNamespace: 'lund' };
  const day = '2027-02-14';
  const malmo = setId(dailySet(MALMO, items, day));
  const lund = setId(dailySet(other, items, day));
  assert.notEqual(malmo, lund);
  assert.equal(setId(dailySet(MALMO, items, day)), malmo);
  assert.equal(setId(dailySet(other, items, day)), lund);
  assert.equal(setId(dailySet(MALMO, items, day)), malmo);
});

test('equivalent city configs cannot poison each other through a cached dealer after mutation', () => {
  const run = (firstName) => {
    const shared = fixture();
    const expectedItems = fixture();
    const a = structuredClone(MALMO);
    const b = structuredClone(MALMO);
    const first = firstName === 'a' ? a : b;
    const second = firstName === 'a' ? b : a;
    dailySet(first, shared, '2026-10-25');
    first.seedNamespace = 'changed';
    first.dates.epoch = '2026-02-01';
    first.dates.spaced = '2026-11-21';
    const day = '2026-11-05';
    assert.equal(setId(dailySet(second, shared, day)), setId(dailySet(structuredClone(MALMO), expectedItems, day)), firstName);
  };
  run('a');
  run('b');
});

test('city schedule boundaries are isolated in dealer caches', () => {
  const launch = { ...MALMO, dates: { ...MALMO.dates, launch: '2026-10-15' } };
  assert.equal(issue(MALMO, '2026-10-10'), 1);
  assert.equal(issue(launch, '2026-10-15'), 1);

  const epoch = { ...MALMO, dates: { ...MALMO.dates, epoch: '2026-02-01' } };
  const day = '2026-10-20';
  const original = setId(dailySet(MALMO, items, day));
  const moved = setId(dailySet(epoch, items, day));
  assert.notEqual(original, moved);
  assert.equal(setId(dailySet(MALMO, items, day)), original);
  assert.equal(setId(dailySet(epoch, items, day)), moved);

  const madeDay = '2026-10-25';
  const slots = dailySet(MALMO, items, madeDay).toReversed().map((q) => ({ target: q.target.name, type: q.type, seed: 1 }));
  const made = { [madeDay]: { by: null, slots } };
  const spaced = { ...MALMO, dates: { ...MALMO.dates, spaced: '2026-11-21' } };
  assert.deepEqual(dailySet(MALMO, items, madeDay, [], made).map((q) => q.target.name), slots.map((s) => s.target));
  assert.notDeepEqual(dailySet(spaced, items, madeDay, [], made).map((q) => q.target.name), slots.map((s) => s.target));
  assert.deepEqual(dailySet(MALMO, items, madeDay, [], made).map((q) => q.target.name), slots.map((s) => s.target));
});

test('daily generation rejects an extreme schedule day before building tallies', () => {
  assert.throws(() => dailySet(MALMO, fixture(), '2099-01-01'), /schedule range must not exceed 5000 days/);
});

test('the shared result uses the selected city product name', () => {
  const city = { ...MALMO, productName: 'Lundödle' };
  assert.match(shareText(city, { key: '2026-10-10', scores: [100] }), /^Lundödle 2026-10-10/);
});
