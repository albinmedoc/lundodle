import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { cityContext } from '../scripts/lib/city.mts';

const profile = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));

function copyTree(root, id) {
  const city = join(root, 'cities', id);
  mkdirSync(city, { recursive: true });
  writeFileSync(join(city, 'city.json'), JSON.stringify({
    ...profile,
    id,
    productName: `${id}dle`,
    cityName: id,
    domain: `${id}.example`,
    repository: `owner/${id}`,
    storageNamespace: `${id}dle`,
    seedNamespace: id,
    map: { ...profile.map, file: `${id}.pmtiles` },
  }));
  for (const dir of ['learn', 'places', 'landmarks']) cpSync(resolve('cities/malmo', dir), join(city, dir), { recursive: true });
  cpSync(resolve('cities/malmo/bbox.json'), join(city, 'bbox.json'));
  const context = cityContext(id, root);
  mkdirSync(context.cache, { recursive: true });
  cpSync(resolve('data/cache/malmo.pmtiles'), context.cachePath('map.pmtiles'));
  return context;
}

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'editorial-cities-'));
  for (const dir of ['app', 'bygg', 'dev', 'worker']) cpSync(resolve(dir), join(root, dir), { recursive: true });
  mkdirSync(join(root, 'build/data'), { recursive: true });
  cpSync(resolve('build/data/districts.geojson'), join(root, 'build/data/districts.geojson'));
  mkdirSync(join(root, 'data/cache'), { recursive: true });
  for (const file of ['streets.json', 'shapes.json']) cpSync(resolve('data/cache', file), join(root, 'data/cache', file));
  const alpha = copyTree(root, 'alpha');
  const beta = copyTree(root, 'beta');
  for (const file of ['learn/core.json', 'places/places.json', 'landmarks/landmarks.json', 'config/bbox.json']) {
    const old = join(root, file);
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, 'malicious old-root sentinel');
  }
  return { root, alpha, beta };
}

function treeSnapshot(root) {
  const out = {};
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else out[file.slice(root.length + 1)] = {
        hash: createHash('sha256').update(readFileSync(file)).digest('hex'),
        mtimeMs: statSync(file).mtimeMs,
      };
    }
  }
  walk(root);
  return out;
}

const run = (root, script, ...args) => execFileSync(process.execPath, [resolve(script), ...args, '--city-root', root], { cwd: root, stdio: 'pipe' });

test('join, handmade review and played write only the selected city while old roots stay untouched', { timeout: 180000 }, () => {
  const { root, alpha, beta } = fixtureRoot();
  try {
    const coreFile = alpha.cityPath('learn/core.json');
    const pendingFile = alpha.cityPath('learn/pending.json');
    const placesFile = alpha.cityPath('places/places.json');
    writeFileSync(alpha.cityPath('learn/played.json'), `${JSON.stringify({ days: {} }, null, 2)}\n`);
    const coreBefore = readFileSync(coreFile, 'utf8');
    const pending = JSON.parse(readFileSync(pendingFile, 'utf8'));
    const sourcePlace = JSON.parse(readFileSync(placesFile, 'utf8')).places[0];
    const name = 'Fixture New Place';
    pending.landmarks.push({ ...sourcePlace, name, osm: [], description: sourcePlace.description ?? 'Fixture description.', verified: true });
    writeFileSync(pendingFile, `${JSON.stringify(pending, null, 2)}\n`);
    const oldFiles = ['learn/core.json', 'places/places.json', 'landmarks/landmarks.json', 'config/bbox.json'].map((file) => join(root, file));
    const snapshot = () => ({
      beta: treeSnapshot(beta.cityRoot),
      old: Object.fromEntries(oldFiles.map((file) => [file, { body: readFileSync(file, 'utf8'), mtimeMs: statSync(file).mtimeMs }])),
    });
    const protectedBefore = snapshot();
    const on = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    run(root, 'scripts/join.mjs', '--city', 'alpha', '--names', name, '--on', on);
    assert.notEqual(readFileSync(coreFile, 'utf8'), coreBefore);
    assert.deepEqual(snapshot(), protectedBefore);
    const db = join(root, 'review.db');
    execFileSync(process.execPath, ['-e', `import(${JSON.stringify(resolve('scripts/lib/d1.mts'))}).then((m) => m.localD1(process.argv[1]))`, db], { cwd: resolve('.'), stdio: 'pipe' });
    run(root, 'scripts/handmade.mjs', 'review', '--city', 'alpha', '--db', db);
    assert.equal(existsSync(alpha.buildPath('review.json')), true);
    assert.deepEqual(snapshot(), protectedBefore);
    run(root, 'scripts/build-quiz.mjs', '--city', 'alpha');
    const playedFile = alpha.cityPath('learn/played.json');
    const playedDoc = JSON.parse(readFileSync(playedFile, 'utf8'));
    delete playedDoc.days[Object.keys(playedDoc.days).at(-1)];
    writeFileSync(playedFile, `${JSON.stringify(playedDoc, null, 2)}\n`);
    const playedBefore = readFileSync(playedFile, 'utf8');
    run(root, 'scripts/played.mjs', '--city', 'alpha');
    assert.notEqual(readFileSync(playedFile, 'utf8'), playedBefore);
    assert.deepEqual(snapshot(), protectedBefore);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
