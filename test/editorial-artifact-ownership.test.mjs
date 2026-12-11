import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DISCOVERY = 'places/discovery-landmarks.json';
const OLD_DISCOVERY = 'landmarks/landmarks.json';
const REPORT = 'places/longlist.md';

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function collectorRoot() {
  const root = mkdtempSync(join(tmpdir(), 'places-collector-'));
  const city = join(root, 'cities/malmo');
  mkdirSync(city, { recursive: true });
  cpSync(resolve('cities/malmo/city.json'), join(city, 'city.json'));
  cpSync(resolve('cities/malmo/bbox.json'), join(city, 'bbox.json'));
  const discovery = { landmarks: [{ name: 'Cache Fixture', lat: 55.6, lon: 13, verified: true }] };
  writeJson(join(city, DISCOVERY), discovery);
  writeJson(join(city, OLD_DISCOVERY), discovery);

  const cache = join(root, 'data/cache/places');
  writeJson(join(cache, 'overpass.json'), { elements: [] });
  writeJson(join(cache, 'wikidata.json'), { results: { bindings: [] } });
  writeJson(join(cache, 'whiteguide.json'), { data: [] });
  writeFileSync(join(cache, 'michelin-1.html'), '<html></html>');
  writeJson(join(cache, 'wikivoyage-en.json'), { parse: { wikitext: '' } });
  writeJson(join(cache, 'wikivoyage-sv.json'), { parse: { wikitext: '' } });
  writeFileSync(join(cache, 'visitmalmo-se-gora.html'), '');
  writeFileSync(join(cache, 'visitmalmo-ata.html'), '');
  writeJson(join(cache, 'malmo-konst.geojson'), { features: [] });

  const hook = join(root, 'no-network.mjs');
  writeFileSync(hook, "globalThis.fetch = async () => { throw new Error('network forbidden by collector fixture'); };\n");
  return { root, city, hook };
}

function runCollector(root, hook, ...args) {
  return execFileSync(process.execPath, [
    '--import', pathToFileURL(hook).href,
    resolve('scripts/places-collect.mjs'),
    '--city', 'malmo', '--city-root', root,
    ...args,
  ], { cwd: root, encoding: 'utf8' });
}

test('city discovery landmarks use the explicit places discovery path only', () => {
  for (const root of ['cities/malmo', 'cities/lund', 'test/fixtures/city']) {
    assert.equal(existsSync(join(root, DISCOVERY)), true, `${root}/${DISCOVERY}`);
    assert.equal(existsSync(join(root, OLD_DISCOVERY)), false, `${root}/${OLD_DISCOVERY}`);
  }
  for (const file of ['scripts/places-collect.mjs', 'scripts/resolve-landmarks.mjs', 'scripts/lib/city-source-content.mts']) {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /places\/discovery-landmarks\.json/);
    assert.doesNotMatch(source, /landmarks\/landmarks\.json/);
  }
});

test('collector writes the production intermediate without requiring a generated Markdown report', { timeout: 60000 }, () => {
  const { root, city, hook } = collectorRoot();
  try {
    runCollector(root, hook);
    const jsonFile = join(city, 'places/longlist.json');
    const reportFile = join(city, REPORT);
    assert.equal(existsSync(jsonFile), true);
    assert.equal(existsSync(reportFile), false);
    const json = readFileSync(jsonFile);

    runCollector(root, hook, '--report');
    assert.deepEqual(readFileSync(jsonFile), json);
    assert.match(readFileSync(reportFile, 'utf8'), /^# Long list\n/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('collector and resolver ignore hostile legacy landmark paths', { timeout: 60000 }, () => {
  const { root, city, hook } = collectorRoot();
  try {
    const old = join(city, OLD_DISCOVERY);
    writeFileSync(old, 'hostile legacy landmark sentinel');
    const rootOld = join(root, OLD_DISCOVERY);
    mkdirSync(dirname(rootOld), { recursive: true });
    writeFileSync(rootOld, 'hostile old-root sentinel');
    const before = readFileSync(join(city, DISCOVERY));

    runCollector(root, hook);
    execFileSync(process.execPath, [resolve('scripts/resolve-landmarks.mjs'), '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });

    assert.deepEqual(readFileSync(join(city, DISCOVERY)), before);
    assert.equal(readFileSync(old, 'utf8'), 'hostile legacy landmark sentinel');
    assert.equal(readFileSync(rootOld, 'utf8'), 'hostile old-root sentinel');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('generated longlist Markdown is ignored and not tracked', () => {
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', `cities/malmo/${REPORT}`], { encoding: 'utf8' });
  assert.notEqual(tracked.status, 0);
  const ignored = spawnSync('git', ['check-ignore', `cities/malmo/${REPORT}`], { encoding: 'utf8' });
  assert.equal(ignored.status, 0, ignored.stderr);
});
