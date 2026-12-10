import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const read = (file) => readFileSync(file, 'utf8');

test('check-live requires an explicit selected city before reading a build or site', () => {
  const result = spawnSync(process.execPath, ['scripts/check-live.mjs', '--site', 'http://127.0.0.1:1'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--city is required/);
  assert.doesNotMatch(result.stderr, /fetch failed|ECONNREFUSED/);
});

test('live checks use one explicit city, canonical site, API site and selected build', () => {
  const source = read('test/live/site.test.mjs');
  assert.match(source, /const CITY = requiredEnv\('TEST_CITY'\)/);
  assert.match(source, /const SITE = requiredEnv\('SITE'\)/);
  assert.match(source, /const API_SITE = requiredEnv\('API_SITE'\)/);
  assert.match(source, /const BUILD = requiredEnv\('BUILD'\)/);
  assert.doesNotMatch(source, /SITES|https:\/\/malmodle\.se|Möllevången/);
  assert.match(source, /CITY === 'malmo' \? \/malmo-code-/);
  assert.match(source, /`city:\$\{CITY\}:code:/);
  assert.match(source, /bygg\/data\/all\.json/);
  assert.match(source, /fetch\(`\$\{API_SITE\}\/api\//);
});
