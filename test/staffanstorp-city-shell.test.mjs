import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cityContext } from '../scripts/lib/city.mts';

const identity = {
  id: 'staffanstorp',
  productName: 'Staffanstorpodle',
  cityName: 'Staffanstorp',
  domain: 'staffanstorp.example',
  repository: 'albinmedoc/lundodle',
  storageNamespace: 'staffanstorpodle',
  locale: 'sv-SE',
  seedNamespace: 'staffanstorp',
  ogImageAlt: 'Stiliserad vit skorsten mot mörkgrön bakgrund',
  dates: { epoch: '2027-01-01', launch: '2027-01-15', spaced: '2027-01-26' },
  map: { minZoom: 6, maxZoom: 16, builderCenter: [13.2114, 55.6427] },
  features: { handmadeDays: false },
};

const emptySources = {
  'learn/bridges.json': { bridges: [] },
  'learn/core.json': { core: { areas: [], streets: [], bridges: [], landmarks: [] } },
  'learn/days.json': { days: {} },
  'learn/declined.json': { declined: [] },

  'learn/played.json': { days: {} },
  'learn/regions.json': { regions: {} },
  'learn/sources.json': { sources: {}, unlinked: [] },
  'places/discovery-landmarks.json': { landmarks: [] },
  'places/longlist.json': { categories: {} },
  'places/places.json': { places: [] },
};

function filesBelow(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    assert.equal(entry.isSymbolicLink(), false, child);
    return entry.isDirectory() ? filesBelow(child) : [child];
  });
}

const allowedIdentityFields = new Map([
  ['learn/pending.json', [
    [['streets', 1], 'Malmövägen'],
    [['streets', 3], 'Norra Lundavägen'],
    [['streets', 8], 'Södra Lundavägen'],
    [['landmarks', 13, 'name'], 'Norra Lundavägens fickpark'],
    [['landmarks', 13, 'description'], 'Norra Lundavägens fickpark är en av kommunens namngivna parker i Staffanstorp.'],
  ]],
  ['learn/streets.json', [
    [['streets', 0, 'description'], 'Storgatan går genom centrala Staffanstorp och möter både Malmövägen och Valhallavägen i cirkulationsplatser.'],
    [['streets', 1, 'name'], 'Malmövägen'],
    [['streets', 1, 'description'], 'Malmövägen går genom Staffanstorp och möter Storgatan samt Södra Lundavägen i den centrala delen av tätorten.'],
    [['streets', 3, 'name'], 'Norra Lundavägen'],
    [['streets', 3, 'description'], 'Norra Lundavägen löper genom centrala Staffanstorp; vid korsningen med Skolgatan finns en fickpark som anlades 2010.'],
    [['streets', 8, 'name'], 'Södra Lundavägen'],
    [['streets', 8, 'description'], 'Södra Lundavägen är en äldre gatumiljö med bebyggelse på båda sidor, där flera hus är från omkring sekelskiftet 1900.'],
  ]],
  ['editorial/street-review.json', [
    [['streets', 1, 'name'], 'Malmövägen'],
    [['streets', 1, 'selection_source', 'name'], 'Malmövägen'],
    [['streets', 3, 'name'], 'Norra Lundavägen'],
    [['streets', 3, 'selection_source', 'name'], 'Norra Lundavägen'],
    [['streets', 8, 'name'], 'Södra Lundavägen'],
    [['streets', 8, 'selection_source', 'name'], 'Södra Lundavägen'],
  ]],
  ['editorial/landmark-review.json', [
    [['landmarks', 13, 'name'], 'Norra Lundavägens fickpark'],
  ]],
]);

function redactAllowedIdentityFields(relative, text) {
  const allowed = allowedIdentityFields.get(relative);
  if (!allowed) return text;
  const document = JSON.parse(text);
  for (const [path, expected] of allowed) {
    let parent = document;
    for (const segment of path.slice(0, -1)) parent = parent[segment];
    const key = path.at(-1);
    assert.equal(parent[key], expected, `${relative}:${path.join('.')}`);
    parent[key] = '';
  }
  return JSON.stringify(document);
}

function assertNoOtherCityIdentity(text) {
  const normalized = text.replaceAll(identity.repository, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  assert.doesNotMatch(normalized, /malmo|lund/);
}

test('Staffanstorp identity isolation rejects a bare Lund value', () => {
  assert.throws(() => assertNoOtherCityIdentity('{"note":"Lund"}'));
});

test('Staffanstorp identity isolation permits canonical street names only in their exact fields', () => {
  const pending = JSON.parse(readFileSync('cities/staffanstorp/learn/pending.json', 'utf8'));
  pending.note = 'Malmövägen';
  assert.throws(() => assertNoOtherCityIdentity(redactAllowedIdentityFields('learn/pending.json', JSON.stringify(pending))));
  delete pending.note;
  pending.streets[1] = 'Malmö';
  assert.throws(() => redactAllowedIdentityFields('learn/pending.json', JSON.stringify(pending)));
});

function treeSnapshot(paths) {
  const snapshot = new Map();
  const visit = (path) => {
    if (!existsSync(path)) {
      snapshot.set(path, null);
      return;
    }
    const stat = lstatSync(path, { bigint: true });
    const type = stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other';
    snapshot.set(path, {
      type,
      mode: stat.mode,
      mtimeNs: stat.mtimeNs,
      size: stat.size,
      bytes: stat.isFile() ? readFileSync(path) : null,
    });
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
    }
  };
  for (const path of paths) visit(path);
  return snapshot;
}

function sideEffectSentinels() {
  const root = mkdtempSync(join(tmpdir(), 'staffanstorp-empty-core-'));
  const signals = join(root, 'signals');
  mkdirSync(signals);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    import childProcess from 'node:child_process';
    import http from 'node:http';
    import https from 'node:https';
    import { syncBuiltinESMExports } from 'node:module';
    const signal = (name, value) => appendFileSync(${JSON.stringify(signals)} + '/' + name, value + '\\n');
    const rejectNetwork = (...args) => { signal('network', String(args[0])); throw new Error('NETWORK_SENTINEL'); };
    const rejectChild = (...args) => { signal('child', String(args[0])); throw new Error('CHILD_PROCESS_SENTINEL'); };
    globalThis.fetch = rejectNetwork;
    http.request = rejectNetwork;
    http.get = rejectNetwork;
    https.request = rejectNetwork;
    https.get = rejectNetwork;
    for (const name of ['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']) childProcess[name] = rejectChild;
    syncBuiltinESMExports();
  `);
  return { root, signals, preload };
}

test('Staffanstorp remains an isolated unreleased city profile', () => {
  const context = cityContext('staffanstorp');
  assert.deepEqual(context.config, identity);
  assert.deepEqual(JSON.parse(readFileSync(context.cityPath('bbox.json'), 'utf8')), {
    name: 'staffanstorp-preliminary',
    description: 'Preliminär forskningsyta för Staffanstorps tätort; inte fastställd produktionsyta.',
    bbox: { west: 13.185, south: 55.627, east: 13.238, north: 55.659 },
  });
  assert.deepEqual(JSON.parse(readFileSync('cities/released.json', 'utf8')), ['malmo', 'lund']);
  assert.equal(existsSync(context.cityPath('wrangler.jsonc')), false);
  assert.equal(lstatSync(context.cityPath('learn')).isDirectory(), true);
  assert.equal(lstatSync(context.cityPath('places')).isDirectory(), true);

  const brand = JSON.parse(readFileSync(context.cityPath('assets/brand.json'), 'utf8'));
  assert.deepEqual(brand, {
    version: 1,
    canvas: { size: 24, cornerRadius: 5 },
    colors: { background: '#1f4d3a', light: '#ffffff', shade: '#b9d8c8' },
    tower: { floors: 4, top: 3, bottom: 21, gap: 0.8, centerX: 12, twist: 0, twistOffset: 0, halfWidth: 2, taper: 0.2, mastOffset: 3, mastTopOffset: 0.5, strokeWidth: 0.5 },
    render: { maskableScale: 0.78, ogScale: 0.84 },
  });
  assert.notDeepEqual(brand, JSON.parse(readFileSync('cities/lund/assets/brand.json', 'utf8')));
  assert.notDeepEqual(brand, JSON.parse(readFileSync('cities/malmo/assets/brand.json', 'utf8')));

  for (const [relative, expected] of Object.entries(emptySources)) {
    assert.deepEqual(JSON.parse(readFileSync(context.cityPath(relative), 'utf8')), expected, relative);
  }

  const profileText = filesBelow(context.cityRoot).map((file) => {
    const relative = file.slice(context.cityRoot.length + 1);
    return redactAllowedIdentityFields(relative, readFileSync(file, 'utf8'));
  }).join('\n');
  assertNoOtherCityIdentity(profileText);
});

test('Staffanstorp preparation and build stop before generated, child-process, or network work while core is empty', () => {
  const context = cityContext('staffanstorp');
  const buildExisted = existsSync(context.build);
  const cacheExisted = existsSync(context.cache);
  const buildSentinel = context.buildPath(`empty-core-${process.pid}`);
  const cacheSentinel = context.cachePath(`empty-core-${process.pid}`);
  const sentinels = sideEffectSentinels();
  mkdirSync(context.build, { recursive: true });
  mkdirSync(context.cache, { recursive: true });
  writeFileSync(buildSentinel, 'build sentinel\n');
  writeFileSync(cacheSentinel, 'cache sentinel\n');

  try {
    for (const command of ['prepare.mjs', 'build.mjs']) {
      const generatedBefore = treeSnapshot([context.build, context.cache]);
      const result = spawnSync(process.execPath, [
        '--import', pathToFileURL(sentinels.preload).href,
        `scripts/${command}`,
        '--city',
        'staffanstorp',
      ], { encoding: 'utf8' });
      assert.equal(result.status, 1, `${command}: ${result.stdout}\n${result.stderr}`);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, 'prepare: city staffanstorp has no core content; add editorial data before building\n');
      assert.deepEqual(treeSnapshot([context.build, context.cache]), generatedBefore, `${command} generated state`);
      assert.equal(existsSync(join(sentinels.signals, 'child')), false, `${command} child process work`);
      assert.equal(existsSync(join(sentinels.signals, 'network')), false, `${command} network work`);
    }
  } finally {
    rmSync(sentinels.root, { recursive: true, force: true });
    rmSync(buildSentinel, { force: true });
    rmSync(cacheSentinel, { force: true });
    if (!buildExisted) rmSync(context.build, { recursive: true, force: true });
    if (!cacheExisted) rmSync(context.cache, { recursive: true, force: true });
  }
});
