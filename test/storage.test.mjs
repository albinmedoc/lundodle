import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { playerId, rescueCacheNames, storageKeys } from '../src/app/storage.mts';

const malmo = { id: 'malmo', storageNamespace: 'malmodle' };
const lund = { id: 'lund', storageNamespace: 'lundodle' };

test('Malmö storage and map cache keys remain byte-for-byte unchanged', () => {
  assert.deepEqual(storageKeys(malmo), {
    save: 'malmodle', posted: 'malmodle-posted', builder: 'malmodle-builder', player: 'malmodle-player',
    rescued: 'malmodle-rescued', greeted: 'malmodle-greeted', mapCache: 'malmo-map',
  });
});

test('a second city has non-colliding browser storage and cache keys', () => {
  const a = Object.values(storageKeys(malmo));
  const b = Object.values(storageKeys(lund));
  assert.equal(a.some((key) => b.includes(key)), false);
  assert.deepEqual(storageKeys(lund), {
    save: 'city:lundodle:save', posted: 'city:lundodle:posted', builder: 'city:lundodle:builder', player: 'city:lundodle:player',
    rescued: 'city:lundodle:rescued', greeted: 'city:lundodle:greeted', mapCache: 'city:lund:lundodle:map',
  });
});

test('adversarial storage namespaces have pairwise-disjoint key sets', () => {
  const namespaces = ['malmodle', 'malmodle-posted', 'malmodle-player', 'lund', 'lund-posted', 'a', 'a-posted'];
  const sets = namespaces.map((storageNamespace) => new Set(Object.values(storageKeys({ id: 'shared', storageNamespace }))));
  for (let i = 0; i < sets.length; i += 1) {
    for (let j = i + 1; j < sets.length; j += 1) {
      assert.deepEqual([...sets[i]].filter((key) => sets[j].has(key)), [], `${namespaces[i]} collides with ${namespaces[j]}`);
    }
  }
});

test('Malmö legacy keys require the exact Malmö identity', () => {
  for (const identity of [
    { id: 'other', storageNamespace: 'malmodle' },
    { id: 'malmo-other', storageNamespace: 'malmodle' },
    { id: 'malmo', storageNamespace: 'other' },
  ]) {
    assert.equal(Object.values(storageKeys(identity)).some((key) => key === 'malmodle' || key.startsWith('malmodle-') || key === 'malmo-map'), false);
  }
});

test('boot rescue deletes only current-city code and state while preserving both maps and other cities', () => {
  const names = [
    'malmo-code-000000000000', 'malmo-steady', 'malmo-map-000000000000', 'malmo-north-code-000000000000',
    'city:lund:code:000000000000', 'city:lund:steady', 'city:lund:map:000000000000',
    'city:lund-a:code:000000000000', 'city:mal:code:000000000000', 'city:mal-mo:code:000000000000',
    'malmo-code-old', 'city:lund:code:old', 'unrelated',
  ];
  assert.deepEqual(rescueCacheNames(malmo, names), ['malmo-code-000000000000', 'malmo-steady']);
  assert.deepEqual(rescueCacheNames(lund, names), ['city:lund:code:000000000000', 'city:lund:steady']);
  assert.deepEqual(rescueCacheNames({ id: 'mal', storageNamespace: 'mal' }, names), ['city:mal:code:000000000000']);
  assert.deepEqual(rescueCacheNames({ id: 'mal-mo', storageNamespace: 'mal-mo' }, names), ['city:mal-mo:code:000000000000']);
});

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else delete globalThis.localStorage;
});

test('player fallback identity is isolated by storage namespace', () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
  const malmoId = playerId(malmo);
  assert.equal(playerId(malmo), malmoId);
  const lundId = playerId(lund);
  assert.notEqual(lundId, malmoId);
  assert.equal(playerId(lund), lundId);
});

test('player fallback identity is isolated by the final player key', () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
  const first = { id: 'a', storageNamespace: 'malmodle-player' };
  const second = { id: 'b', storageNamespace: 'malmodle' };
  const firstId = playerId(first);
  assert.equal(playerId(first), firstId);
  assert.notEqual(playerId(second), firstId);
});
