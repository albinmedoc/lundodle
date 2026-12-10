import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { dailySet, setId } from '../app/daily.mts';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';
import { devAssetsTag } from '../scripts/lib/dev-assets.mts';

const FIXTURE = resolve('test/fixtures/city');
const ENGINE = ['app', 'bygg', 'scripts', 'types'];
const GENERATED = ['data/districts.geojson', 'cache/map.pmtiles', 'cache/streets.json', 'cache/shapes.json'];
const SHARED_EXCLUSIONS = ['sw.js', 'index.html'];
const LEAKAGE_EXCLUSIONS = ['byte-identical shared app and builder assets', 'service-worker compatibility matchers'];
const MALMO_LEAK = /Malmö|Malmödle|Malmo|\bmalmo\b|malmodle|OskarDamkjaer\/malmodle|malmo-code-|malmo-map-|malmo-steady/;

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const hash = (body) => createHash('sha256').update(body).digest('hex');

function files(root) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else found.push(relative(root, file).split('\\').join('/'));
    }
  };
  walk(root);
  return found.sort();
}

function snapshot(root) {
  return Object.fromEntries(files(root).map((name) => {
    const file = join(root, name);
    return [name, { hash: hash(readFileSync(file)), mtimeMs: statSync(file).mtimeMs }];
  }));
}

function copyFixtureProfile(root, id) {
  cpSync(FIXTURE, join(root, 'cities', id), { recursive: true });
  rmSync(join(root, 'cities', id, 'generated'), { recursive: true });
}

function seedGenerated(root, id) {
  const city = cityContext(id, root);
  for (const source of GENERATED) {
    const relativePath = source.replace(/^data\//, `build/${id}/data/`).replace(/^cache\//, `.cache/${id}/`);
    const target = join(root, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    const body = readFileSync(join(FIXTURE, 'generated', source));
    writeFileSync(target, id === 'malmo' && source === 'cache/map.pmtiles' ? Buffer.concat([body, Buffer.from('malmo')]) : body);
  }
  mkdirSync(city.cache, { recursive: true });
  cpSync(join(FIXTURE, 'generated/osm-liberty.json'), city.cachePath('osm-liberty.json'));
  writeFileSync(city.cachePath('dev-assets.tag'), `${devAssetsTag(city)}\n`);
}

function isolatedRoot() {
  const root = mkdtempSync(join(tmpdir(), 'multi-city-build-'));
  for (const dir of ENGINE) cpSync(resolve(dir), join(root, dir), { recursive: true });
  copyFixtureProfile(root, 'fixture');
  copyFixtureProfile(root, 'malmo');
  cpSync(resolve('cities/malmo/city.json'), join(root, 'cities/malmo/city.json'));
  cpSync(resolve('cities/malmo/assets/brand.json'), join(root, 'cities/malmo/assets/brand.json'));
  seedGenerated(root, 'malmo');
  seedGenerated(root, 'fixture');
  return root;
}

function runBuild(root, id) {
  const command = [process.execPath, resolve('scripts/build.mjs'), '--city', id, '--city-root', root];
  execFileSync(command[0], command.slice(1), { cwd: root, stdio: 'pipe' });
  return command;
}

function runtimeArtifacts(city) {
  const site = city.buildPath('site');
  return {
    quiz: json(city.buildPath('data/quiz.json')),
    all: json(city.buildPath('data/quiz-all.json')),
    html: readFileSync(join(site, 'index.html'), 'utf8'),
    manifest: json(join(site, 'manifest.webmanifest')),
    style: json(join(site, 'style.json')),
    sw: readFileSync(join(site, 'sw.js'), 'utf8'),
  };
}

function assertIdentity(city, artifacts) {
  const expected = runtimeCityConfig(city.config);
  assert.deepEqual(artifacts.quiz.city, expected);
  assert.deepEqual(artifacts.all.city, expected);
  assert.match(artifacts.html, new RegExp(`<title>${city.config.productName}</title>`));
  assert.match(artifacts.html, new RegExp(`data-city-id="${city.config.id}"`));
  assert.match(artifacts.html, new RegExp(`data-storage-namespace="${city.config.storageNamespace}"`));
  assert.match(artifacts.html, new RegExp(`https://${city.config.domain}/`));
  assert.match(artifacts.html, new RegExp(`github\\.com/${city.config.repository}/issues/new`));
  assert.equal(artifacts.manifest.name, city.config.productName);
  assert.equal(artifacts.style.name, city.config.cityName);
  assert.equal(artifacts.style.sources.openmaptiles.url, 'pmtiles://map.pmtiles');
  assert.match(artifacts.sw, new RegExp(`^const CITY = '${city.config.id}';$`, 'm'));
  const prefix = city.config.id === 'malmo' ? 'malmo' : `city:${city.config.id}`;
  assert.match(artifacts.sw, new RegExp(`^const CODE = '${prefix}${city.config.id === 'malmo' ? '-' : ':'}code`,'m'));
  assert.match(artifacts.sw, new RegExp(`^const MAP = '${prefix}${city.config.id === 'malmo' ? '-' : ':'}map`,'m'));
  assert.match(artifacts.sw, new RegExp(`^const STEADY = '${prefix}${city.config.id === 'malmo' ? '-' : ':'}steady';$`, 'm'));
  assert.deepEqual(readFileSync(join(city.buildPath('site'), 'map.pmtiles')), readFileSync(city.cachePath('map.pmtiles')));
}

function sharedJavaScript(city) {
  const site = city.buildPath('site');
  return files(site).filter((name) => /\.(?:m?js)$/.test(name) && !SHARED_EXCLUSIONS.includes(name));
}

function fixtureSourceText() {
  return files(FIXTURE)
    .filter((name) => !name.endsWith('.pmtiles'))
    .map((name) => `${name}\n${readFileSync(join(FIXTURE, name), 'utf8')}`)
    .join('\n');
}

function cityRenderedText(city) {
  const site = city.buildPath('site');
  const selected = [
    city.buildPath('data/quiz.json'), city.buildPath('data/quiz-all.json'), city.buildPath('style.json'),
    join(site, 'index.html'), join(site, 'manifest.webmanifest'), join(site, 'style.json'), join(site, 'data/quiz.json'),
    join(site, 'bygg/data/all.json'), join(site, 'icons/icon.svg'),
    ...['natt', 'papper', 'klar'].map((name) => join(site, name, 'index.html')),
  ];
  return selected.map((file) => `${relative(city.root, file)}\n${readFileSync(file, 'utf8')}`).join('\n');
}

test('Malmö and a tracked synthetic city build independently through the shared engine', { timeout: 180000 }, () => {
  const root = isolatedRoot();
  try {
    const malmo = cityContext('malmo', root);
    const fixture = cityContext('fixture', root);
    assert.equal(malmo.build, join(root, 'build/malmo'));
    assert.equal(fixture.build, join(root, 'build/fixture'));
    assert.equal(malmo.cache, join(root, '.cache/malmo'));
    assert.equal(fixture.cache, join(root, '.cache/fixture'));

    const commands = [runBuild(root, 'malmo')];
    const malmoBeforeFixture = { build: snapshot(malmo.build), cache: snapshot(malmo.cache) };
    commands.push(runBuild(root, 'fixture'));
    assert.deepEqual({ build: snapshot(malmo.build), cache: snapshot(malmo.cache) }, malmoBeforeFixture);
    assert.deepEqual(commands.map((command) => command.slice(1)), [
      [resolve('scripts/build.mjs'), '--city', 'malmo', '--city-root', root],
      [resolve('scripts/build.mjs'), '--city', 'fixture', '--city-root', root],
    ]);

    const malmoArtifacts = runtimeArtifacts(malmo);
    const fixtureArtifacts = runtimeArtifacts(fixture);
    assertIdentity(malmo, malmoArtifacts);
    assertIdentity(fixture, fixtureArtifacts);
    assert.ok(malmoArtifacts.quiz.items.length >= 16);
    assert.equal(fixtureArtifacts.quiz.items.length, malmoArtifacts.quiz.items.length);
    assert.deepEqual(fixtureArtifacts.quiz.items, malmoArtifacts.quiz.items);
    assert.notEqual(malmo.config.productName, fixture.config.productName);
    assert.notEqual(malmo.config.cityName, fixture.config.cityName);
    assert.notDeepEqual(malmoArtifacts.quiz.city, fixtureArtifacts.quiz.city);
    assert.notEqual(hash(readFileSync(malmo.cachePath('map.pmtiles'))), hash(readFileSync(fixture.cachePath('map.pmtiles'))));

    const day = '2026-10-25';
    const malmoSet = setId(dailySet(malmoArtifacts.quiz.city, malmoArtifacts.quiz.items, day, malmoArtifacts.quiz.decoys));
    const fixtureSet = setId(dailySet(fixtureArtifacts.quiz.city, fixtureArtifacts.quiz.items, day, fixtureArtifacts.quiz.decoys));
    assert.notEqual(malmoSet, fixtureSet);
    assert.equal(setId(dailySet(malmoArtifacts.quiz.city, malmoArtifacts.quiz.items, day, malmoArtifacts.quiz.decoys)), malmoSet);
    assert.equal(setId(dailySet(fixtureArtifacts.quiz.city, fixtureArtifacts.quiz.items, day, fixtureArtifacts.quiz.decoys)), fixtureSet);

    const shared = sharedJavaScript(malmo);
    assert.deepEqual(sharedJavaScript(fixture), shared);
    assert.ok(shared.length > 10);
    for (const name of shared) assert.deepEqual(readFileSync(join(malmo.buildPath('site'), name)), readFileSync(join(fixture.buildPath('site'), name)), name);
    assert.deepEqual(SHARED_EXCLUSIONS, ['sw.js', 'index.html']);
    assert.deepEqual(LEAKAGE_EXCLUSIONS, ['byte-identical shared app and builder assets', 'service-worker compatibility matchers']);

    assert.doesNotMatch(fixtureSourceText(), MALMO_LEAK);
    assert.doesNotMatch(cityRenderedText(fixture), MALMO_LEAK);
    const selectedWorkerDeclarations = fixtureArtifacts.sw.split('\n').slice(0, 4).join('\n');
    assert.doesNotMatch(selectedWorkerDeclarations, MALMO_LEAK);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
