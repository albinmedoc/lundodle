import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codeHash, mapHash, stampWorker } from '../scripts/lib/stamp.mts';

test('the code cache is named after every built file but the worker, the map and the builder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  mkdirSync(join(dir, 'data'));
  mkdirSync(join(dir, 'bygg'));
  writeFileSync(join(dir, 'app.js'), 'a');
  writeFileSync(join(dir, 'data', 'quiz.json'), '{}');
  writeFileSync(join(dir, 'sw.js'), 'x');
  writeFileSync(join(dir, 'map.pmtiles'), 'm');
  writeFileSync(join(dir, 'bygg', 'builder.js'), 'b');
  const first = codeHash(dir);
  assert.match(first, /^[0-9a-f]{12}$/);
  writeFileSync(join(dir, 'sw.js'), 'y');
  writeFileSync(join(dir, 'map.pmtiles'), 'n');
  writeFileSync(join(dir, 'bygg', 'builder.js'), 'c');
  assert.equal(codeHash(dir), first);
  writeFileSync(join(dir, 'data', 'quiz.json'), '{"items":[]}');
  assert.notEqual(codeHash(dir), first);
});

test('the map cache is named after the map alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  writeFileSync(join(dir, 'app.js'), 'a');
  writeFileSync(join(dir, 'map.pmtiles'), 'm');
  const first = mapHash(dir);
  assert.match(first, /^[0-9a-f]{12}$/);
  writeFileSync(join(dir, 'app.js'), 'b');
  assert.equal(mapHash(dir), first);
  writeFileSync(join(dir, 'map.pmtiles'), 'n');
  assert.notEqual(mapHash(dir), first);
});

test('the worker in the repo carries the names the build replaces for each city', () => {
  const stamped = stampWorker(readFileSync('app/sw.js', 'utf8'), 'malmo', 'abc123abc123', 'def456def456');
  assert.match(stamped, /^const CODE = 'malmo-code-abc123abc123';$/m);
  assert.match(stamped, /^const MAP = 'malmo-map-def456def456';$/m);
  assert.match(stamped, /^const STEADY = 'malmo-steady';$/m);
  const lund = stampWorker(readFileSync('app/sw.js', 'utf8'), 'lund', '111111111111', '222222222222');
  assert.match(lund, /^const CODE = 'lund-code-111111111111';$/m);
  assert.match(lund, /^const MAP = 'lund-map-222222222222';$/m);
  assert.match(lund, /^const STEADY = 'lund-steady';$/m);
  assert.throws(() => stampWorker("const CODE = 'city-code';\nconst MAP = 'city-map-2';", 'malmo', 'abc123abc123', 'def456def456'));
});
