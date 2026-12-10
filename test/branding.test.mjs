import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const renderer = resolve('scripts/build-icons.mjs');
const buildSite = resolve('scripts/build-site.mjs');
const expectedHashes = {
  'icon.svg': 'b8b174919241946d53110cb567b9ce61591eccd90418798886ec870c82ada3c4',
  'icon-180.png': 'c30ce8778e7a24b1bff4bdc54fd09358daa2fcb2476e9f5d877b923da632bfd5',
  'icon-192.png': '8f0d438011799f64c6680ee89da638db75dd18738ea19b1a45a75edfb85f45b5',
  'icon-512.png': 'c4041d8990e8337da6f6476c4c31dc8de1199ac10d18fba5747b19d56aeaeb15',
  'icon-maskable-512.png': '8bb475ba2d24d9db6e7bd43a95d5d5664ac256232ca07ba526d85cb00a67b6c3',
  'og.png': 'b50353d55fe40dacb8b63160d10223491f7b44dda1b20cac794b8182f93dd648',
};

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'branding-'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
  return root;
}

const hash = (body) => createHash('sha256').update(body).digest('hex');
const pngSize = (body) => ({ width: body.readUInt32BE(16), height: body.readUInt32BE(20) });

test('Malmö branding is generated in its city build with preserved bytes and manifest identity', () => {
  const root = fixtureRoot();
  try {
    execFileSync(process.execPath, [renderer, '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });
    const icons = join(root, 'build/malmo/app/icons');
    for (const [file, expected] of Object.entries(expectedHashes)) {
      const body = readFileSync(join(icons, file));
      assert.equal(hash(body), expected, file);
      if (file.endsWith('.png')) assert.deepEqual(body.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    }
    assert.deepEqual(pngSize(readFileSync(join(icons, 'icon-180.png'))), { width: 180, height: 180 });
    assert.deepEqual(pngSize(readFileSync(join(icons, 'icon-192.png'))), { width: 192, height: 192 });
    assert.deepEqual(pngSize(readFileSync(join(icons, 'icon-512.png'))), { width: 512, height: 512 });
    assert.deepEqual(pngSize(readFileSync(join(icons, 'icon-maskable-512.png'))), { width: 512, height: 512 });
    assert.deepEqual(pngSize(readFileSync(join(icons, 'og.png'))), { width: 1200, height: 630 });
    assert.match(readFileSync(join(icons, 'icon.svg'), 'utf8'), /^<svg[^>]+viewBox="0 0 24 24"/);
    const manifestBody = readFileSync(join(root, 'build/malmo/app/manifest.webmanifest'));
    assert.equal(hash(manifestBody), 'c1b2c918684678859eaae2782702634b987d9c244d84b7d4b144c3d9327843c6');
    const manifest = JSON.parse(manifestBody);
    assert.deepEqual({ name: manifest.name, shortName: manifest.short_name, description: manifest.description }, {
      name: 'Malmödle', shortName: 'Malmödle', description: 'Tio platser i Malmö om dagen. Hitta dem på kartan.',
    });

    for (const dir of ['app', 'bygg']) cpSync(resolve(dir), join(root, dir), { recursive: true });
    const city = JSON.parse(readFileSync(join(root, 'cities/malmo/city.json'), 'utf8'));
    const runtime = Object.fromEntries(['id', 'productName', 'seedNamespace', 'dates', 'domain', 'repository', 'storageNamespace'].map((key) => [key, city[key]]));
    mkdirSync(join(root, 'build/malmo/data'), { recursive: true });
    mkdirSync(join(root, '.cache/malmo'), { recursive: true });
    for (const file of ['quiz.json', 'quiz-all.json']) writeFileSync(join(root, 'build/malmo/data', file), JSON.stringify({ city: runtime, items: [] }));
    writeFileSync(join(root, 'build/malmo/style.json'), '{}');
    writeFileSync(join(root, '.cache/malmo/map.pmtiles'), 'map');
    execFileSync(process.execPath, [buildSite, '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });
    assert.equal(hash(readFileSync(join(root, 'build/malmo/site/icons/icon.svg'))), expectedHashes['icon.svg']);
    assert.equal(hash(readFileSync(join(root, 'build/malmo/site/manifest.webmanifest'))), 'c1b2c918684678859eaae2782702634b987d9c244d84b7d4b144c3d9327843c6');
    assert.equal(existsSync(join(root, 'app/icons')), false);
    assert.equal(existsSync(join(root, 'app/manifest.webmanifest')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('malformed declarative branding is rejected before generated output exists', () => {
  const root = fixtureRoot();
  try {
    const file = join(root, 'cities/malmo/assets/brand.json');
    const source = readFileSync(file, 'utf8').replace('"version": 1,', '"version": 1,\n  "version": 1,');
    writeFileSync(file, source);
    const run = spawnSync(process.execPath, [renderer, '--city', 'malmo', '--city-root', root], { cwd: root, encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /duplicate brand field: version/);
    assert.equal(existsSync(join(root, 'build/malmo/app')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('development serving rejects missing generated branding before listening', () => {
  const root = fixtureRoot();
  try {
    const city = JSON.parse(readFileSync(join(root, 'cities/malmo/city.json'), 'utf8'));
    const runtime = Object.fromEntries(['id', 'productName', 'seedNamespace', 'dates', 'domain', 'repository', 'storageNamespace'].map((key) => [key, city[key]]));
    mkdirSync(join(root, 'build/malmo/data'), { recursive: true });
    mkdirSync(join(root, '.cache/malmo'), { recursive: true });
    for (const file of ['quiz.json', 'quiz-all.json']) writeFileSync(join(root, 'build/malmo/data', file), JSON.stringify({ city: runtime, items: [] }));
    writeFileSync(join(root, 'build/malmo/style.json'), '{}');
    writeFileSync(join(root, '.cache/malmo/map.pmtiles'), 'map');
    const run = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', '1'], { cwd: root, encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /missing selected city artifacts: .*build[/\\]malmo[/\\]app[/\\]icons.*manifest\.webmanifest/);
    assert.doesNotMatch(run.stdout, /serving on/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a synthetic city gets distinct branding without changing shared app code', () => {
  const root = mkdtempSync(join(tmpdir(), 'branding-synthetic-'));
  try {
    mkdirSync(join(root, 'cities'), { recursive: true });
    cpSync(resolve('cities/malmo'), join(root, 'cities/alpha'), { recursive: true });
    const cityFile = join(root, 'cities/alpha/city.json');
    const city = JSON.parse(readFileSync(cityFile, 'utf8'));
    writeFileSync(cityFile, JSON.stringify({ ...city, id: 'alpha', productName: 'Alphadle', cityName: 'Alpha', domain: 'alpha.example', repository: 'owner/alpha', storageNamespace: 'alphadle', seedNamespace: 'alpha' }));
    const brandFile = join(root, 'cities/alpha/assets/brand.json');
    const brand = JSON.parse(readFileSync(brandFile, 'utf8'));
    writeFileSync(brandFile, JSON.stringify({ ...brand, colors: { ...brand.colors, background: '#123456' } }));
    mkdirSync(join(root, 'app'), { recursive: true });
    writeFileSync(join(root, 'app/shared.js'), 'shared application bytes');

    execFileSync(process.execPath, [renderer, '--city', 'alpha', '--city-root', root], { cwd: tmpdir(), stdio: 'pipe' });

    const icon = readFileSync(join(root, 'build/alpha/app/icons/icon.svg'));
    assert.notEqual(hash(icon), expectedHashes['icon.svg']);
    assert.match(icon.toString(), /#123456/);
    const manifest = JSON.parse(readFileSync(join(root, 'build/alpha/app/manifest.webmanifest'), 'utf8'));
    assert.deepEqual([manifest.name, manifest.short_name, manifest.description], ['Alphadle', 'Alphadle', 'Tio platser i Alpha om dagen. Hitta dem på kartan.']);
    assert.equal(readFileSync(join(root, 'app/shared.js'), 'utf8'), 'shared application bytes');
    assert.equal(existsSync(join(root, 'app/icons')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
