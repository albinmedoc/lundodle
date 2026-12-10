import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertCityCoreContent, cityContext } from '../scripts/lib/city.mts';

const identity = {
  id: 'lund',
  productName: 'Lundodle',
  cityName: 'Lund',
  domain: 'lundodle.example',
  repository: 'albinmedoc/lundodle',
  storageNamespace: 'lundodle',
  locale: 'sv-SE',
  seedNamespace: 'lund',
  ogImageAlt: 'Stiliserat vitt torn mot mörkröd bakgrund',
  dates: { epoch: '2027-01-01', launch: '2027-01-15', spaced: '2027-01-26' },
  map: { file: 'lund.pmtiles', minZoom: 6, maxZoom: 16 },
  features: { handmadeDays: false },
};

const sources = {
  'learn/core.json': { core: { areas: [], streets: [], bridges: [], landmarks: [] } },
  'learn/about.json': { areas: {} },
  'learn/bridges.json': { bridges: [] },
  'learn/days.json': { days: {} },
  'learn/pending.json': { areas: [], streets: [], bridges: [], landmarks: [] },
  'learn/played.json': {},
  'learn/regions.json': { regions: {} },
  'learn/sources.json': {},
  'learn/streets.json': { streets: [] },
  'places/places.json': { places: [] },
  'places/longlist.json': { categories: {} },
  'landmarks/landmarks.json': { elements: [] },
};

function filesBelow(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    assert.equal(entry.isSymbolicLink(), false, child);
    return entry.isDirectory() ? filesBelow(child) : [child];
  });
}

function treeSnapshot(path) {
  if (!existsSync(path)) return null;
  const scan = (current) => {
    const stat = lstatSync(current, { bigint: true });
    if (!stat.isDirectory()) return { type: 'file', mtimeNs: stat.mtimeNs, body: readFileSync(current) };
    return {
      type: 'directory',
      mtimeNs: stat.mtimeNs,
      entries: Object.fromEntries(readdirSync(current).sort().map((name) => [name, scan(join(current, name))])),
    };
  };
  return scan(path);
}

test('Lund has an unreleased empty validated city profile with no Malmö data or deployment config', () => {
  const context = cityContext('lund');
  assert.deepEqual(context.config, identity);
  assert.deepEqual(JSON.parse(readFileSync(context.cityPath('bbox.json'), 'utf8')), {
    name: 'lund',
    description: 'Lund med marginal; preliminär avgränsning för framtida innehåll, inte fastställd produktionsyta.',
    bbox: { west: 13.12, south: 55.665, east: 13.28, north: 55.755 },
    minzoom: 6,
    maxzoom: 16,
  });
  assert.deepEqual(JSON.parse(readFileSync('cities/released.json', 'utf8')), ['malmo']);
  assert.equal(existsSync(context.cityPath('wrangler.jsonc')), false);
  assert.equal(lstatSync(context.cityPath('learn')).isDirectory(), true);
  assert.equal(lstatSync(context.cityPath('places')).isDirectory(), true);
  assert.equal(lstatSync(context.cityPath('landmarks')).isDirectory(), true);
  assert.deepEqual(JSON.parse(readFileSync(context.cityPath('assets/brand.json'), 'utf8')), {
    version: 1,
    canvas: { size: 24, cornerRadius: 5 },
    colors: { background: '#6f1d2c', light: '#ffffff', shade: '#e8c7ce' },
    tower: { floors: 5, top: 4, bottom: 20, gap: 0.65, centerX: 10.8, twist: 0.18, twistOffset: 0.08, halfWidth: 2.4, taper: 0.7, mastOffset: 3, mastTopOffset: 0.5, strokeWidth: 0.5 },
    render: { maskableScale: 0.78, ogScale: 0.82 },
  });
  for (const [relative, expected] of Object.entries(sources)) {
    assert.deepEqual(JSON.parse(readFileSync(context.cityPath(relative), 'utf8')), expected, relative);
  }
  const text = filesBelow(context.cityRoot).map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.doesNotMatch(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), /malmo/);
});

test('the real Lund build fails before any asset or network work when core content is empty', () => {
  const generated = [resolve('build/lund'), resolve('.cache/lund')];
  const before = generated.map(treeSnapshot);
  const run = spawnSync(process.execPath, [resolve('scripts/build.mjs'), '--city', 'lund'], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.equal(run.stderr.trim(), 'prepare: city lund has no core content; add editorial data before building');
  assert.equal(run.stdout, '');
  assert.doesNotMatch(run.stderr, /unknown city|ENOENT|missing|map|dev-assets|fetch|network|malm[oö]/i);
  assert.deepEqual(generated.map(treeSnapshot), before);
});

test('the core content preflight is generic and reports malformed collections clearly', () => {
  const root = mkdtempSync(join(tmpdir(), 'city-content-preflight-'));
  try {
    mkdirSync(join(root, 'cities'), { recursive: true });
    cpSync(resolve('cities/lund'), join(root, 'cities/alpha'), { recursive: true });
    const cityFile = join(root, 'cities/alpha/city.json');
    const city = JSON.parse(readFileSync(cityFile, 'utf8'));
    writeFileSync(cityFile, JSON.stringify({ ...city, id: 'alpha', domain: 'alpha.example', storageNamespace: 'alphadle', seedNamespace: 'alpha', map: { ...city.map, file: 'alpha.pmtiles' } }));
    const context = cityContext('alpha', root);
    assert.throws(() => assertCityCoreContent(context), /prepare: city alpha has no core content; add editorial data before building/);
    writeFileSync(context.cityPath('learn/core.json'), JSON.stringify({ core: { areas: {}, streets: [], bridges: [], landmarks: [] } }));
    assert.throws(() => assertCityCoreContent(context), /prepare: city alpha core\.areas must be an array/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Lund branding generates complete valid artifacts outside the repository and differs from Malmö', () => {
  const root = mkdtempSync(join(tmpdir(), 'lund-branding-'));
  try {
    mkdirSync(join(root, 'cities'), { recursive: true });
    cpSync(resolve('cities/lund'), join(root, 'cities/lund'), { recursive: true });
    cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
    const renderer = resolve('scripts/build-icons.mjs');
    for (const city of ['lund', 'malmo']) execFileSync(process.execPath, [renderer, '--city', city, '--city-root', root], { cwd: tmpdir(), stdio: 'pipe' });
    const app = join(root, 'build/lund/app');
    const pngs = {
      'icon-180.png': [180, 180],
      'icon-192.png': [192, 192],
      'icon-512.png': [512, 512],
      'icon-maskable-512.png': [512, 512],
      'og.png': [1200, 630],
    };
    for (const [file, [width, height]] of Object.entries(pngs)) {
      const body = readFileSync(join(app, 'icons', file));
      assert.deepEqual(body.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), file);
      assert.deepEqual([body.readUInt32BE(16), body.readUInt32BE(20)], [width, height], file);
    }
    const svg = readFileSync(join(app, 'icons/icon.svg'), 'utf8');
    assert.match(svg, /^<svg[^>]+viewBox="0 0 24 24"/);
    assert.match(svg, /#6f1d2c/);
    assert.match(svg, /#ffffff/);
    assert.match(svg, /#e8c7ce/);
    const manifest = JSON.parse(readFileSync(join(app, 'manifest.webmanifest'), 'utf8'));
    assert.deepEqual([manifest.name, manifest.short_name, manifest.description, manifest.lang], ['Lundodle', 'Lundodle', 'Tio platser i Lund om dagen. Hitta dem på kartan.', 'sv']);
    assert.equal(readFileSync(join(app, 'icons/icon.svg')).equals(readFileSync(join(root, 'build/malmo/app/icons/icon.svg'))), false);
    assert.notEqual(manifest.name, JSON.parse(readFileSync(join(root, 'build/malmo/app/manifest.webmanifest'), 'utf8')).name);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
