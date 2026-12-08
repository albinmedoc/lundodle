import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { playerId, rescueCacheNames, storageKeys } from '../app/storage.mts';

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
});

test('boot rescue deletes only current-city code and state while preserving both maps and other cities', () => {
  const names = ['malmo-code-old', 'malmo-steady', 'malmo-map-old', 'lund-code-old', 'lund-map-old', 'unrelated'];
  assert.deepEqual(rescueCacheNames(malmo, names), ['malmo-code-old', 'malmo-steady']);
  assert.deepEqual(rescueCacheNames(lund, names), ['lund-code-old']);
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
