import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dailySet, setId } from '../app/daily.mts';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';
import { devAssetsTag } from '../scripts/lib/dev-assets.mts';
import { validateDevAsset } from '../scripts/lib/map-asset-validation.mts';

const FIXTURE = resolve('test/fixtures/city');
const NETWORK_DISABLED = resolve('test/fixtures/network-disabled.mjs');
const ENGINE = ['app', 'bygg', 'scripts', 'types'];
const GENERATED = ['data/districts.geojson', 'cache/map.pmtiles', 'cache/streets.json', 'cache/shapes.json'];
const APP_ASSETS = [
  ...['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css', 'pmtiles.js'].map((name) => `vendor/${name}`),
  ...['Roboto Regular', 'Roboto Medium', 'Roboto Condensed Italic'].flatMap((font) => ['0-255', '256-511', '8192-8447'].map((range) => `glyphs/${font}/${range}.pbf`)),
  ...['osm-liberty.json', 'osm-liberty.png', 'osm-liberty@2x.json', 'osm-liberty@2x.png'].map((name) => `sprite/${name}`),
];
const SHARED_EXCLUSIONS = ['sw.js', 'index.html'];
const LEAKAGE_EXCLUSIONS = ['byte-identical shared app and builder assets', 'service-worker compatibility matchers'];
const MALMO_LEAK = /(?<![\p{L}\p{N}_])(?:Malmö|Malmödle|Malmo|malmodle)(?![\p{L}\p{N}_])|OskarDamkjaer\/malmodle|malmo-code-|malmo-map-|malmo-steady/iu;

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

function trackedFiles(...paths) {
  return execFileSync('git', ['ls-files', '-z', '--', ...paths]).toString().split('\0').filter(Boolean);
}

function copyTrackedEngine(root) {
  for (const source of trackedFiles(...ENGINE)) {
    const target = join(root, source);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(resolve(source), target);
  }
}

function controlText(body) {
  return body.replaceAll('Fixture ', 'Control ');
}

function makeControlSources(root) {
  const cityRoot = join(root, 'cities/malmo');
  for (const name of files(cityRoot).filter((file) => /\.json$/.test(file))) {
    const file = join(cityRoot, name);
    writeFileSync(file, controlText(readFileSync(file, 'utf8')));
  }
  const bboxFile = join(cityRoot, 'bbox.json');
  const bbox = json(bboxFile);
  bbox.name = 'control';
  bbox.description = 'Control bounds used only by the build test.';
  writeFileSync(bboxFile, `${JSON.stringify(bbox, null, 2)}\n`);
}

function copyFixtureProfile(root, id) {
  cpSync(FIXTURE, join(root, 'cities', id), { recursive: true });
  if (id === 'malmo') makeControlSources(root);
  rmSync(join(root, 'cities', id, 'generated'), { recursive: true });
}

function controlMap(body) {
  const selected = Buffer.from(body);
  selected.writeInt32LE(selected.readInt32LE(102) + 1, 102);
  return selected;
}

function seedGenerated(root, id, overrides = new Map()) {
  const city = cityContext(id, root);
  for (const source of GENERATED) {
    const relativePath = source.replace(/^data\//, `build/${id}/data/`).replace(/^cache\//, `.cache/${id}/`);
    const target = join(root, relativePath);
    const body = readFileSync(join(FIXTURE, 'generated', source));
    const transformed = id === 'malmo' && source === 'cache/map.pmtiles'
      ? controlMap(body)
      : id === 'malmo' ? Buffer.from(controlText(body.toString('utf8'))) : body;
    const selected = overrides.get(source) ?? transformed;
    validateDevAsset(relativePath, selected);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, selected);
  }
  mkdirSync(city.cache, { recursive: true });
  const style = readFileSync(join(FIXTURE, 'generated/osm-liberty.json'), 'utf8');
  writeFileSync(city.cachePath('osm-liberty.json'), id === 'malmo' ? controlText(style) : style);
  writeFileSync(city.cachePath('dev-assets.tag'), `${devAssetsTag(city)}\n`);
}

function installAppAssets(root) {
  for (const name of APP_ASSETS) {
    const target = join(root, 'app', name);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(FIXTURE, 'generated/app', name), target);
  }
}

function offlineBin(root) {
  return join(root, '.test-bin');
}

function installNetworkShims(root) {
  const bin = offlineBin(root);
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, 'gh');
  writeFileSync(gh, "#!/bin/sh\nprintf '%s\\n' 'network-disabled: gh' >&2\nexit 1\n");
  chmodSync(gh, 0o755);
  writeFileSync(join(bin, 'gh.cmd'), '@echo off\r\necho network-disabled: gh 1>&2\r\nexit /b 1\r\n');
}

function isolatedRoot() {
  const root = mkdtempSync(join(tmpdir(), 'multi-city-build-'));
  installNetworkShims(root);
  copyTrackedEngine(root);
  installAppAssets(root);
  copyFixtureProfile(root, 'fixture');
  copyFixtureProfile(root, 'malmo');
  cpSync(resolve('cities/malmo/city.json'), join(root, 'cities/malmo/city.json'));
  cpSync(resolve('cities/malmo/assets/brand.json'), join(root, 'cities/malmo/assets/brand.json'));
  seedGenerated(root, 'malmo');
  seedGenerated(root, 'fixture');
  return root;
}

function offlineEnv(root, networkDisabled = NETWORK_DISABLED) {
  const existing = process.env.NODE_OPTIONS?.trim();
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const path = [offlineBin(root), process.env[pathKey]].filter(Boolean).join(delimiter);
  return { ...process.env, [pathKey]: path, NODE_OPTIONS: [existing, `--import=${pathToFileURL(networkDisabled).href}`].filter(Boolean).join(' ') };
}

function runBuild(root, id) {
  const command = [process.execPath, resolve('scripts/build.mjs'), '--city', id, '--city-root', root];
  execFileSync(command[0], command.slice(1), { cwd: root, env: offlineEnv(root), stdio: 'pipe' });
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

function expectedNames(sentinel) {
  return [
    ...Array.from({ length: 6 }, (_, index) => `${sentinel} District ${index + 1}`),
    ...Array.from({ length: 12 }, (_, index) => `${sentinel} Place ${index + 1}`),
  ].sort();
}

function assertSentinelItems(items, sentinel) {
  assert.deepEqual(items.map((item) => item.name).sort(), expectedNames(sentinel));
}

function assertBrandingIsolation(malmoSvg, malmoOg, fixtureSvg, fixtureOg) {
  assert.notEqual(malmoSvg, fixtureSvg);
  assert.notDeepEqual(malmoOg, fixtureOg);
  assert.match(fixtureSvg, /#7048a8/);
  assert.doesNotMatch(malmoSvg, /#7048a8/);
}

test('tracked fixture owns every offline app prerequisite', () => {
  const missing = APP_ASSETS.filter((name) => !existsSync(join(FIXTURE, 'generated/app', name)));
  assert.deepEqual(missing, []);
  const expected = [...APP_ASSETS.map((name) => `test/fixtures/city/generated/app/${name}`), 'test/fixtures/network-disabled.mjs'].sort();
  assert.deepEqual(trackedFiles('test/fixtures/city/generated/app', 'test/fixtures/network-disabled.mjs').sort(), expected);
});

test('network preload imports from a path containing spaces', () => {
  const root = mkdtempSync(join(tmpdir(), 'multi city preload '));
  try {
    const preload = join(root, 'network disabled.mjs');
    cpSync(NETWORK_DISABLED, preload);
    const env = offlineEnv(root, preload);
    assert.ok(env.NODE_OPTIONS.includes(pathToFileURL(preload).href));
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', "await fetch('https://example.invalid')"], { env, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /network-disabled: fetch https:\/\/example\.invalid/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('seeded development assets use production semantic validation', () => {
  const root = isolatedRoot();
  try {
    for (const [source, body, expected] of [
      ['cache/map.pmtiles', Buffer.from('not pmtiles'), /invalid PMTiles v3 header/],
      ['cache/streets.json', Buffer.from('{'), /invalid streets: expected JSON/],
    ]) {
      assert.throws(() => seedGenerated(root, 'fixture', new Map([[source, body]])), expected);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('missing development asset reaches the gh network rejection shim', () => {
  const root = isolatedRoot();
  try {
    rmSync(join(root, '.cache/fixture/map.pmtiles'));
    const env = offlineEnv(root);
    delete env.CI;
    env.GITHUB_REPOSITORY = 'owner/repository';
    const result = spawnSync(process.execPath, [join(root, 'scripts/fetch-dev-assets.mjs'), '--city', 'fixture', '--city-root', root], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /network-disabled: gh/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Malmö leakage matching is case-insensitive without widening word boundaries', () => {
  assert.match('MALMO', MALMO_LEAK);
  assert.match('MALMODLE', MALMO_LEAK);
  assert.doesNotMatch('malmographic', MALMO_LEAK);
});

test('branding isolation rejects fixture branding under the control city', () => {
  const fixtureSvg = '<svg fill="#7048a8"/>';
  const fixtureOg = Buffer.from('fixture-og');
  assert.throws(() => assertBrandingIsolation(fixtureSvg, fixtureOg, fixtureSvg, fixtureOg));
});

test('temporary control city has distinct editorial and generated sentinels', () => {
  const root = isolatedRoot();
  try {
    assert.match(readFileSync(join(root, 'cities/fixture/learn/core.json'), 'utf8'), /Fixture District 1/);
    assert.match(readFileSync(join(root, 'cities/malmo/learn/core.json'), 'utf8'), /Control District 1/);
    assert.match(readFileSync(join(root, 'cities/malmo/places/places.json'), 'utf8'), /Control Place 1/);
    assert.match(readFileSync(join(root, 'build/malmo/data/districts.geojson'), 'utf8'), /Control District 1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('missing app prerequisite attempts fetch under the network-disabled preload', () => {
  const root = isolatedRoot();
  try {
    rmSync(join(root, 'app/vendor/maplibre-gl.mjs'));
    const result = spawnSync(process.execPath, [join(root, 'scripts/fetch-app-assets.mjs')], {
      cwd: root, env: offlineEnv(root), encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /network-disabled: fetch https:\/\/registry\.npmjs\.org\/maplibre-gl/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sentinel item assertion rejects a mixed-city source read', () => {
  const mixed = expectedNames('Fixture').map((name) => ({ name }));
  mixed[7] = { name: 'Control Place 2' };
  assert.throws(() => assertSentinelItems(mixed, 'Fixture'));
});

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
    assertSentinelItems(malmoArtifacts.quiz.items, 'Control');
    assertSentinelItems(malmoArtifacts.all.items, 'Control');
    assertSentinelItems(fixtureArtifacts.quiz.items, 'Fixture');
    assertSentinelItems(fixtureArtifacts.all.items, 'Fixture');
    assert.notDeepEqual(fixtureArtifacts.quiz.items, malmoArtifacts.quiz.items);
    assert.notEqual(malmo.config.productName, fixture.config.productName);
    assert.notEqual(malmo.config.cityName, fixture.config.cityName);
    assert.notDeepEqual(malmoArtifacts.quiz.city, fixtureArtifacts.quiz.city);
    assert.notEqual(hash(readFileSync(malmo.cachePath('map.pmtiles'))), hash(readFileSync(fixture.cachePath('map.pmtiles'))));
    assertBrandingIsolation(
      readFileSync(malmo.buildPath('app/icons/icon.svg'), 'utf8'),
      readFileSync(malmo.buildPath('app/icons/og.png')),
      readFileSync(fixture.buildPath('app/icons/icon.svg'), 'utf8'),
      readFileSync(fixture.buildPath('app/icons/og.png')),
    );

    const day = '2026-10-25';
    const malmoSet = setId(dailySet(malmoArtifacts.quiz.city, fixtureArtifacts.quiz.items, day, fixtureArtifacts.quiz.decoys));
    const fixtureSet = setId(dailySet(fixtureArtifacts.quiz.city, fixtureArtifacts.quiz.items, day, fixtureArtifacts.quiz.decoys));
    assert.notEqual(malmoSet, fixtureSet);
    assert.equal(setId(dailySet(malmoArtifacts.quiz.city, fixtureArtifacts.quiz.items, day, fixtureArtifacts.quiz.decoys)), malmoSet);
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
