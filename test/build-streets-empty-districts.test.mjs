import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const repository = resolve(new URL('..', import.meta.url).pathname);

test('build-streets rejects malformed empty district documents before reading a PBF', () => {
  for (const [label, document] of [
    ['wrong type', { type: 'NotAFeatureCollection', features: [] }],
    ['non-array features', { type: 'FeatureCollection', features: '' }],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'lundodle-malformed-districts-'));
    try {
      for (const relative of ['cities/staffanstorp/city.json', 'cities/staffanstorp/bbox.json']) {
        const target = join(root, relative);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(join(repository, relative), target);
      }
      const districts = join(root, 'build/staffanstorp/data/districts.geojson');
      const output = join(root, '.cache/staffanstorp/streets.json');
      const missingPbf = join(root, '.cache/staffanstorp/missing.osm.pbf');
      mkdirSync(dirname(districts), { recursive: true });
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(districts, `${JSON.stringify(document)}\n`);

      const result = spawnSync(process.execPath, [
        join(repository, 'scripts/build-streets.mjs'),
        '--city', 'staffanstorp',
        '--city-root', root,
        '--pbf', missingPbf,
        '--districts', districts,
        '--out', output,
      ], { cwd: repository, encoding: 'utf8' });

      assert.equal(result.status, 1, `${label}: ${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /expected a FeatureCollection/);
      assert.equal(existsSync(missingPbf), false);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('build-streets emits an empty asset without reading a PBF when no districts exist', () => {
  const root = mkdtempSync(join(tmpdir(), 'lundodle-empty-districts-'));
  try {
    for (const relative of ['cities/staffanstorp/city.json', 'cities/staffanstorp/bbox.json']) {
      const target = join(root, relative);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(repository, relative), target);
    }
    const districts = join(root, 'build/staffanstorp/data/districts.geojson');
    const output = join(root, '.cache/staffanstorp/streets.json');
    const missingPbf = join(root, '.cache/staffanstorp/missing.osm.pbf');
    mkdirSync(dirname(districts), { recursive: true });
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(districts, `${JSON.stringify({ type: 'FeatureCollection', features: [] })}\n`);

    const result = spawnSync(process.execPath, [
      join(repository, 'scripts/build-streets.mjs'),
      '--city', 'staffanstorp',
      '--city-root', root,
      '--pbf', missingPbf,
      '--districts', districts,
      '--out', output,
    ], { cwd: repository, encoding: 'utf8' });

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.equal(result.stderr, '');
    assert.equal(existsSync(missingPbf), false);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), []);
    assert.match(result.stdout, /0 delområden; wrote an empty street asset/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
