import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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
const requiredBranding = [...Object.keys(expectedHashes).map((file) => `icons/${file}`), 'manifest.webmanifest'];
const expectedManifestHash = 'c1b2c918684678859eaae2782702634b987d9c244d84b7d4b144c3d9327843c6';
let validatedBrandingRoot;

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'branding-'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
  return root;
}

const hash = (body) => createHash('sha256').update(body).digest('hex');
const pngSize = (body) => ({ width: body.readUInt32BE(16), height: body.readUInt32BE(20) });

function assertCompleteBranding(root) {
  for (const [file, expected] of Object.entries(expectedHashes)) assert.equal(hash(readFileSync(join(root, 'build/malmo/app/icons', file))), expected, file);
  assert.equal(hash(readFileSync(join(root, 'build/malmo/app/manifest.webmanifest'))), expectedManifestHash);
}

function seedValidatedBrandingFixture(root) {
  const destination = join(root, 'build/malmo/app');
  assert.equal(existsSync(destination), false, 'branding fixture destination must start absent');
  mkdirSync(resolve(destination, '..'), { recursive: true });
  cpSync(join(validatedBrandingRoot, 'build/malmo/app'), destination, { recursive: true, errorOnExist: true, force: false });
}

before(() => {
  validatedBrandingRoot = fixtureRoot();
  execFileSync(process.execPath, [renderer, '--city', 'malmo', '--city-root', validatedBrandingRoot], { cwd: validatedBrandingRoot, stdio: 'pipe' });
  assertCompleteBranding(validatedBrandingRoot);
});

after(() => rmSync(validatedBrandingRoot, { recursive: true, force: true }));

test('validated branding fixture copies are complete and isolated', () => {
  const first = fixtureRoot();
  const second = fixtureRoot();
  try {
    seedValidatedBrandingFixture(first);
    seedValidatedBrandingFixture(second);
    assertCompleteBranding(first);
    assertCompleteBranding(second);
    for (const relative of ['', 'icons', ...requiredBranding]) {
      const source = statSync(join(validatedBrandingRoot, 'build/malmo/app', relative));
      const firstCopy = statSync(join(first, 'build/malmo/app', relative));
      const secondCopy = statSync(join(second, 'build/malmo/app', relative));
      assert.notDeepEqual([firstCopy.dev, firstCopy.ino], [source.dev, source.ino], relative);
      assert.notDeepEqual([secondCopy.dev, secondCopy.ino], [source.dev, source.ino], relative);
      assert.notDeepEqual([secondCopy.dev, secondCopy.ino], [firstCopy.dev, firstCopy.ino], relative);
    }
    writeFileSync(join(first, 'build/malmo/app/icons/icon.svg'), 'mutated fixture copy');
    assertCompleteBranding(second);
    assertCompleteBranding(validatedBrandingRoot);
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
  }
});

function prepareSiteFixture(root, cityId = 'malmo') {
  for (const dir of ['app', 'bygg', 'dev', 'worker']) cpSync(resolve(dir), join(root, dir), { recursive: true });
  const city = JSON.parse(readFileSync(join(root, `cities/${cityId}/city.json`), 'utf8'));
  const runtime = Object.fromEntries(['id', 'productName', 'cityName', 'seedNamespace', 'dates', 'domain', 'repository', 'storageNamespace'].map((key) => [key, city[key]]));
  mkdirSync(join(root, `build/${cityId}/data`), { recursive: true });
  mkdirSync(join(root, `.cache/${cityId}`), { recursive: true });
  for (const file of ['quiz.json', 'quiz-all.json']) writeFileSync(join(root, `build/${cityId}/data`, file), JSON.stringify({ city: runtime, items: [] }));
  writeFileSync(join(root, `build/${cityId}/style.json`), '{}');
  writeFileSync(join(root, `.cache/${cityId}/map.pmtiles`), 'map');
}

function generatedSnapshot(root) {
  return Object.fromEntries(requiredBranding.map((relative) => [relative, readFileSync(join(root, 'build/malmo/app', relative))]));
}

function childExit(child) {
  return new Promise((resolveExit) => child.once('exit', (code, signal) => resolveExit({ code, signal })));
}

async function waitForExitOrGeneratedLockContender(child, cache) {
  let exited;
  child.once('exit', (code, signal) => { exited = { code, signal }; });
  const deadline = Date.now() + 10000;
  while (!exited) {
    const owners = readdirSync(cache).filter((name) => name.startsWith('.generated-publication.lock.owner-'));
    if (owners.length >= 2) return { kind: 'contender' };
    if (Date.now() >= deadline) assert.fail('build-site neither exited nor contended for the generated publication lock');
    await new Promise((done) => setTimeout(done, 5));
  }
  return { kind: 'exit', ...exited };
}

async function waitForExitOrListen(child, port) {
  let exited = false;
  child.once('exit', () => { exited = true; });
  for (let attempt = 0; attempt < 60 && !exited; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      if (response.ok) return 'listening';
    } catch {}
    await new Promise((done) => setTimeout(done, 25));
  }
  return exited ? 'exited' : 'timeout';
}

test('Malmö branding is generated in its city build with preserved bytes and manifest identity', () => {
  const root = fixtureRoot();
  try {
    seedValidatedBrandingFixture(root);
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
    assert.equal(hash(manifestBody), expectedManifestHash);
    const manifest = JSON.parse(manifestBody);
    assert.deepEqual({ name: manifest.name, shortName: manifest.short_name, description: manifest.description }, {
      name: 'Malmödle', shortName: 'Malmödle', description: 'Tio platser i Malmö om dagen. Hitta dem på kartan.',
    });

    for (const dir of ['app', 'bygg']) cpSync(resolve(dir), join(root, dir), { recursive: true });
    const city = JSON.parse(readFileSync(join(root, 'cities/malmo/city.json'), 'utf8'));
    const runtime = Object.fromEntries(['id', 'productName', 'cityName', 'seedNamespace', 'dates', 'domain', 'repository', 'storageNamespace'].map((key) => [key, city[key]]));
    mkdirSync(join(root, 'build/malmo/data'), { recursive: true });
    mkdirSync(join(root, '.cache/malmo'), { recursive: true });
    for (const file of ['quiz.json', 'quiz-all.json']) writeFileSync(join(root, 'build/malmo/data', file), JSON.stringify({ city: runtime, items: [] }));
    writeFileSync(join(root, 'build/malmo/style.json'), '{}');
    writeFileSync(join(root, '.cache/malmo/map.pmtiles'), 'map');
    execFileSync(process.execPath, [buildSite, '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });
    assert.equal(hash(readFileSync(join(root, 'build/malmo/site/icons/icon.svg'))), expectedHashes['icon.svg']);
    assert.equal(hash(readFileSync(join(root, 'build/malmo/site/manifest.webmanifest'))), expectedManifestHash);
    assert.equal(existsSync(join(root, 'app/icons')), false);
    assert.equal(existsSync(join(root, 'app/manifest.webmanifest')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('build-site snapshots one complete branding generation while rendering publishes', { timeout: 120000 }, async () => {
  const root = fixtureRoot();
  const ready = join(root, 'renderer-first-publication');
  const release = join(root, 'release-renderer');
  const hook = join(root, 'pause-generated-publication.mjs');
  let rendering;
  let building;
  try {
    prepareSiteFixture(root);
    seedValidatedBrandingFixture(root);
    const generationA = generatedSnapshot(root);
    const brandFile = join(root, 'cities/malmo/assets/brand.json');
    const brand = JSON.parse(readFileSync(brandFile, 'utf8'));
    writeFileSync(brandFile, JSON.stringify({ ...brand, colors: { ...brand.colors, background: '#123456' } }));
    writeFileSync(hook, `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const rename = fs.renameSync;
let paused = false;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (!paused && String(from).endsWith('.tmp') && String(to).endsWith('/build/malmo/app/icons/icon.svg')) {
    paused = true;
    fs.writeFileSync(${JSON.stringify(ready)}, 'ready');
    while (!fs.existsSync(${JSON.stringify(release)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
};
syncBuiltinESMExports();
`);
    rendering = spawn(process.execPath, ['--import', hook, renderer, '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });
    const renderingExit = childExit(rendering);
    const readyDeadline = Date.now() + 60000;
    while (!existsSync(ready)) {
      if (rendering.exitCode !== null) assert.fail(`renderer exited before publication barrier: ${rendering.exitCode}`);
      if (Date.now() >= readyDeadline) assert.fail('renderer did not reach the first-publication barrier');
      await new Promise((done) => setTimeout(done, 5));
    }

    building = spawn(process.execPath, [buildSite, '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });
    const buildingExit = childExit(building);
    const observed = await waitForExitOrGeneratedLockContender(building, join(root, '.cache/malmo'));
    if (observed.kind === 'exit') assert.equal(observed.code, 0, 'build-site failed before renderer release');
    writeFileSync(release, 'go');
    const [rendered, built] = await Promise.all([renderingExit, buildingExit]);
    assert.deepEqual(rendered, { code: 0, signal: null });
    assert.deepEqual(built, { code: 0, signal: null });

    const generationB = generatedSnapshot(root);
    const site = Object.fromEntries(requiredBranding.map((relative) => [relative, readFileSync(join(root, 'build/malmo/site', relative))]));
    const matches = (generation) => requiredBranding.every((relative) => site[relative].equals(generation[relative]));
    assert.equal(matches(generationA) || matches(generationB), true, 'site branding mixed generation A and B');
    assert.equal(readdirSync(join(root, '.cache/malmo')).some((name) => name.startsWith('.generated-publication.lock')), false);
    assert.equal(readdirSync(join(root, 'build/malmo'), { recursive: true }).some((name) => /\.(?:tmp|bak)$|\.site\.(?:tmp|backup)-/.test(String(name))), false);
  } finally {
    writeFileSync(release, 'go');
    rendering?.kill('SIGKILL');
    building?.kill('SIGKILL');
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

test('brand input validation rejects a strict negative matrix without changing a complete generation', () => {
  const root = fixtureRoot();
  const file = join(root, 'cities/malmo/assets/brand.json');
  try {
    seedValidatedBrandingFixture(root);
    const original = readFileSync(file, 'utf8');
    const valid = JSON.parse(original);
    const cases = [
      ['unknown top-level field', { ...valid, surprise: true }, /unknown brand field: brand\.surprise/],
      ['unknown nested field', { ...valid, canvas: { ...valid.canvas, surprise: true } }, /unknown brand field: canvas\.surprise/],
      ['missing top-level field', (({ render, ...rest }) => rest)(valid), /missing brand field: brand\.render/],
      ['missing nested field', { ...valid, colors: (({ shade, ...rest }) => rest)(valid.colors) }, /missing brand field: colors\.shade/],
      ['wrong top-level object type', [], /brand must be an object/],
      ['wrong nested object type', { ...valid, canvas: [] }, /canvas must be an object/],
      ['wrong scalar type', { ...valid, tower: { ...valid.tower, floors: '7' } }, /tower\.floors must be an integer/],
      ['number below range', { ...valid, canvas: { ...valid.canvas, size: 7 } }, /canvas\.size must be a number from 8 to 256/],
      ['number above range', { ...valid, render: { ...valid.render, maskableScale: 1.01 } }, /render\.maskableScale must be a number from 0.1 to 1/],
      ['invalid floor geometry', { ...valid, tower: { ...valid.tower, top: 20, bottom: 21, gap: 1 } }, /tower vertical dimensions must leave positive floor height/],
    ];
    const before = generatedSnapshot(root);
    for (const [name, input, message] of cases) {
      writeFileSync(file, JSON.stringify(input));
      const run = spawnSync(process.execPath, [renderer, '--city', 'malmo', '--city-root', root], { cwd: root, encoding: 'utf8' });
      assert.notEqual(run.status, 0, name);
      assert.match(run.stderr, message, name);
      assert.deepEqual(generatedSnapshot(root), before, name);
    }
    for (const [name, source, message] of [
      ['duplicate top-level key', original.replace('"version": 1,', '"version": 1,\n  "version": 1,'), /duplicate brand field: version/],
      ['duplicate nested key', original.replace('"size": 24,', '"size": 24,\n    "size": 24,'), /duplicate brand field: canvas\.size/],
    ]) {
      writeFileSync(file, source);
      const run = spawnSync(process.execPath, [renderer, '--city', 'malmo', '--city-root', root], { cwd: root, encoding: 'utf8' });
      assert.notEqual(run.status, 0, name);
      assert.match(run.stderr, message, name);
      assert.deepEqual(generatedSnapshot(root), before, name);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('build rejects every partial branding generation before mutation despite hostile shared fallbacks', () => {
  const root = fixtureRoot();
  try {
    prepareSiteFixture(root);
    seedValidatedBrandingFixture(root);
    const out = join(root, 'build/malmo/site');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'sentinel'), 'unchanged');
    for (const relative of requiredBranding) {
      const generated = join(root, 'build/malmo/app', relative);
      const body = readFileSync(generated);
      rmSync(generated);
      const hostile = join(root, 'app', relative);
      mkdirSync(resolve(hostile, '..'), { recursive: true });
      writeFileSync(hostile, `hostile shared fallback for ${relative}`);
      const run = spawnSync(process.execPath, [buildSite, '--city', 'malmo', '--city-root', root], { cwd: root, encoding: 'utf8' });
      assert.notEqual(run.status, 0, relative);
      assert.match(run.stderr, /missing selected city branding artifacts/, relative);
      assert.equal(readFileSync(join(out, 'sentinel'), 'utf8'), 'unchanged', relative);
      assert.equal(existsSync(join(out, relative)), false, relative);
      writeFileSync(generated, body);
      rmSync(hostile);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('serve rejects every partial branding generation before listening despite hostile shared fallbacks', { timeout: 60000 }, async () => {
  const root = fixtureRoot();
  try {
    prepareSiteFixture(root);
    seedValidatedBrandingFixture(root);
    let index = 0;
    for (const relative of requiredBranding) {
      const generated = join(root, 'build/malmo/app', relative);
      const body = readFileSync(generated);
      rmSync(generated);
      const hostile = join(root, 'app', relative);
      mkdirSync(resolve(hostile, '..'), { recursive: true });
      writeFileSync(hostile, `hostile shared fallback for ${relative}`);
      const port = 21000 + (process.pid % 1000) + index++;
      const child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', String(port)], { cwd: root, stdio: 'pipe' });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      try {
        assert.equal(await waitForExitOrListen(child, port), 'exited', relative);
        assert.match(stderr, /missing selected city branding artifacts/, relative);
      } finally {
        child.kill('SIGKILL');
      }
      writeFileSync(generated, body);
      rmSync(hostile);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('serve revalidates generated branding mounts at request time and never serves another city', { timeout: 60000 }, async () => {
  const root = fixtureRoot();
  const port = 23000 + process.pid % 1000;
  let child;
  try {
    prepareSiteFixture(root);
    seedValidatedBrandingFixture(root);
    const icons = join(root, 'build/malmo/app/icons');
    const betaIcons = join(root, 'build/beta/app/icons');
    mkdirSync(betaIcons, { recursive: true });
    writeFileSync(join(betaIcons, 'icon-192.png'), 'BETA BRAND BYTES');
    child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', String(port)], { cwd: root, stdio: 'pipe' });
    assert.equal(await waitForExitOrListen(child, port), 'listening');
    const before = await fetch(`http://127.0.0.1:${port}/icons/icon-192.png`);
    assert.equal(before.status, 200);
    assert.notEqual(await before.text(), 'BETA BRAND BYTES');
    renameSync(icons, `${icons}.old`);
    symlinkSync(betaIcons, icons);
    const after = await fetch(`http://127.0.0.1:${port}/icons/icon-192.png`);
    assert.notEqual(after.status, 200);
    assert.doesNotMatch(await after.text(), /BETA BRAND BYTES/);
  } finally {
    child?.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [index, replaced] of ['app/icons', 'app'].entries()) {
  test(`serve rejects ordinary replacement of the selected branding ${replaced} directory`, { timeout: 60000 }, async () => {
    const root = fixtureRoot();
    const port = 24000 + process.pid % 1000 + index;
    let child;
    try {
      prepareSiteFixture(root);
      seedValidatedBrandingFixture(root);
      const selectedDir = join(root, 'build/malmo', replaced);
      const betaDir = join(root, 'build/beta', replaced);
      const betaIcon = replaced === 'app' ? join(betaDir, 'icons/icon-192.png') : join(betaDir, 'icon-192.png');
      mkdirSync(resolve(betaIcon, '..'), { recursive: true });
      writeFileSync(betaIcon, 'BETA BRAND BYTES');
      child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', String(port)], { cwd: root, stdio: 'pipe' });
      assert.equal(await waitForExitOrListen(child, port), 'listening');
      assert.equal((await fetch(`http://127.0.0.1:${port}/sw.js`)).status, 200);
      renameSync(selectedDir, `${selectedDir}.old`);
      renameSync(betaDir, selectedDir);
      for (const pathname of ['/icons/icon-192.png', '/manifest.webmanifest', '/sw.js']) {
        const after = await fetch(`http://127.0.0.1:${port}${pathname}`);
        assert.notEqual(after.status, 200, `${replaced}: ${pathname}`);
        assert.doesNotMatch(await after.text(), /BETA BRAND BYTES/, `${replaced}: ${pathname}`);
      }
    } finally {
      child?.kill('SIGKILL');
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('serve accepts branding files regenerated within the retained directories', { timeout: 60000 }, async () => {
  const root = fixtureRoot();
  const port = 25000 + process.pid % 1000;
  let child;
  try {
    prepareSiteFixture(root);
    seedValidatedBrandingFixture(root);
    child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', String(port)], { cwd: root, stdio: 'pipe' });
    assert.equal(await waitForExitOrListen(child, port), 'listening');
    execFileSync(process.execPath, [renderer, '--city', 'malmo', '--city-root', root], { cwd: root, stdio: 'pipe' });
    const icon = await fetch(`http://127.0.0.1:${port}/icons/icon-192.png`);
    assert.equal(icon.status, 200);
    assert.equal(hash(Buffer.from(await icon.arrayBuffer())), expectedHashes['icon-192.png']);
    assert.equal((await fetch(`http://127.0.0.1:${port}/manifest.webmanifest`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/sw.js`)).status, 200);
  } finally {
    child?.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  }
});

test('development serving rejects missing generated branding before listening', () => {
  const root = fixtureRoot();
  try {
    const city = JSON.parse(readFileSync(join(root, 'cities/malmo/city.json'), 'utf8'));
    const runtime = Object.fromEntries(['id', 'productName', 'cityName', 'seedNamespace', 'dates', 'domain', 'repository', 'storageNamespace'].map((key) => [key, city[key]]));
    mkdirSync(join(root, 'build/malmo/data'), { recursive: true });
    mkdirSync(join(root, '.cache/malmo'), { recursive: true });
    for (const file of ['quiz.json', 'quiz-all.json']) writeFileSync(join(root, 'build/malmo/data', file), JSON.stringify({ city: runtime, items: [] }));
    writeFileSync(join(root, 'build/malmo/style.json'), '{}');
    writeFileSync(join(root, '.cache/malmo/map.pmtiles'), 'map');
    const run = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', '1'], { cwd: root, encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /missing selected city branding artifacts: .*icon\.svg.*manifest\.webmanifest/);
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
