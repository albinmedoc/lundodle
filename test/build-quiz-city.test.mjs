import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MALMO } from './support/city.mjs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('default and explicit Malmö quiz builds carry exact runtime city metadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quiz-city-'));
  const implicit = join(dir, 'implicit.json');
  const explicit = join(dir, 'explicit.json');
  const overridden = join(dir, 'overridden.json');
  try {
    execFileSync(process.execPath, ['scripts/build-quiz.mjs', '--out', implicit], { stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/build-quiz.mjs', '--city', 'malmo', '--out', explicit], { stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/build-quiz.mjs', '--city', 'malmo',
      '--places', 'cities/malmo/places/places.json', '--core', 'cities/malmo/learn/core.json',
      '--pending', 'cities/malmo/learn/pending.json', '--days', 'cities/malmo/learn/days.json', '--out', overridden], { stdio: 'pipe' });
    const a = read(implicit);
    const b = read(explicit);
    assert.deepEqual(a.city, MALMO);
    assert.deepEqual(b.city, MALMO);
    assert.deepEqual(a, b);
    assert.deepEqual(read(overridden), b);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
