import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SCRIPT = join(ROOT, 'scripts/build-preview-streets.mjs');
const CITY = join(ROOT, 'cities/staffanstorp');
const exportDocument = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Testgatan', highway: 'residential' }, geometry: { type: 'LineString', coordinates: [[13.2, 55.64], [13.21, 55.65]] } }] };

function fixture(prefix) {
  const temp = mkdtempSync(join(tmpdir(), prefix)), root = join(temp, 'root'), city = join(root, 'cities/staffanstorp'), cache = join(root, '.cache/staffanstorp'), bin = join(temp, 'bin');
  cpSync(CITY, city, { recursive: true });
  mkdirSync(cache, { recursive: true }); mkdirSync(bin, { recursive: true });
  writeFileSync(join(cache, 'map.osm.pbf'), 'fixture');
  const osmium = join(bin, 'osmium');
  writeFileSync(osmium, `#!/usr/bin/env node
import { basename, dirname, join } from 'node:path';
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
const out = process.argv[process.argv.indexOf('-o') + 1];
if (process.argv[2] === 'tags-filter') writeFileSync(out, 'fixture');
else {
  writeFileSync(out, process.env.FAKE_OSMIUM_EXPORT);
  if (process.env.FAKE_OSMIUM_ATTACK) {
    const temporary = dirname(out), cache = dirname(temporary), moved = cache + '-owned', external = process.env.FAKE_OSMIUM_ATTACK;
    renameSync(cache, moved); mkdirSync(join(external, basename(temporary)), { recursive: true });
    writeFileSync(join(external, 'temporary-name'), basename(temporary));
    writeFileSync(join(external, basename(temporary), 'sentinel'), 'outside'); symlinkSync(external, cache, 'dir');
  }
}
`);
  chmodSync(osmium, 0o755);
  return { temp, root, city, cache, bin };
}

function run(found, extra = {}) {
  return spawnSync(process.execPath, [SCRIPT, '--city', 'staffanstorp', '--city-root', found.root], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${found.bin}:${process.env.PATH}`, FAKE_OSMIUM_EXPORT: JSON.stringify(exportDocument), ...extra }
  });
}

test('build-preview-streets rejects an invalid city bbox through the strict bbox reader', () => {
  const found = fixture('lundodle-preview-streets-bbox-');
  try {
    const file = join(found.city, 'bbox.json'), value = JSON.parse(readFileSync(file, 'utf8'));
    value.bbox.extra = 1; writeFileSync(file, JSON.stringify(value));
    const result = run(found);
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /unknown field: bbox\.bbox\.extra/);
  } finally { rmSync(found.temp, { recursive: true, force: true }); }
});

test('build-preview-streets cleanup refuses a replaced cache path', () => {
  const found = fixture('lundodle-preview-streets-cleanup-'), external = join(found.temp, 'external');
  mkdirSync(external);
  try {
    const result = run(found, { FAKE_OSMIUM_ATTACK: external });
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /symlink|unsafe path/i);
    const temporary = readFileSync(join(external, 'temporary-name'), 'utf8');
    assert.equal(readFileSync(join(external, temporary, 'sentinel'), 'utf8'), 'outside');
  } finally { rmSync(found.temp, { recursive: true, force: true }); }
});
