import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, chmodSync, symlinkSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';
import { devMountsFor, mountsFor } from '../scripts/lib/site.mts';
const fixture = {
  id: 'lund', productName: 'Lundödle', cityName: 'Lund', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle', locale: 'sv-SE', seedNamespace: 'lund', ogImageAlt: 'Lund från ovan',
  dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
  map: { minZoom: 6, maxZoom: 16 },
  features: { handmadeDays: true },
};

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'build-paths-'));
  mkdirSync(join(root, 'cities/lund'), { recursive: true });
  writeFileSync(join(root, 'cities/lund/city.json'), JSON.stringify(fixture));
  return root;
}
function seedBrandingFixture(city) { mkdirSync(city.buildPath('app/icons'), { recursive: true }); writeFileSync(city.buildPath('app/icons/icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n'); const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XynOAAAAAElFTkSuQmCC', 'base64'); for (const file of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'og.png']) writeFileSync(city.buildPath(`app/icons/${file}`), png); writeFileSync(city.buildPath('app/manifest.webmanifest'), JSON.stringify({ name: city.config.productName })); }
function malmoBuildFixture({ site = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'malmo-build-paths-'));
  const source = cityContext('malmo');
  cpSync(source.cityRoot, join(root, 'cities/malmo'), { recursive: true });
  const city = cityContext('malmo', root);
  mkdirSync(city.cache, { recursive: true });
  mkdirSync(city.buildPath('data'), { recursive: true });
  for (const file of ['map.pmtiles', 'streets.json', 'shapes.json']) cpSync(source.cachePath(file), city.cachePath(file));
  cpSync(source.buildPath('data/districts.geojson'), city.buildPath('data/districts.geojson'));
  if (site) {
    for (const dir of ['app', 'bygg']) cpSync(resolve(dir), join(root, dir), { recursive: true });
    cpSync(source.buildPath('style.json'), city.buildPath('style.json')); seedBrandingFixture(city);
  } else cpSync(source.cachePath('osm-liberty.json'), city.cachePath('osm-liberty.json'));
  return { root, city };
}

const runControllerScript = (root, script, ...args) => execFileSync(process.execPath, [resolve(script), ...args, '--city-root', root], { cwd: root, stdio: 'pipe' });
function controllerBuildSnapshot() {
  const city = cityContext('malmo');
  const file = (path) => ({ hash: createHash('sha256').update(readFileSync(path)).digest('hex'), mtimeMs: statSync(path).mtimeMs });
  const site = city.buildPath('site');
  return { quiz: file(city.buildPath('data/quiz.json')), style: file(city.buildPath('style.json')), site: existsSync(site) ? treeSnapshot(site) : null };
}
test('city contexts isolate generated build and cache roots', () => {
  const malmo = cityContext('malmo');
  assert.equal(malmo.build, resolve('build/malmo'));
  assert.equal(malmo.cache, resolve('.cache/malmo'));
  assert.equal(malmo.buildPath('data/quiz.json'), resolve('build/malmo/data/quiz.json'));
  assert.equal(malmo.cachePath('map.pmtiles'), resolve('.cache/malmo/map.pmtiles'));

  const root = fixtureRoot();
  try {
    const lund = cityContext('lund', root);
    assert.equal(lund.build, join(root, 'build/lund'));
    assert.equal(lund.cache, join(root, '.cache/lund'));
    assert.notEqual(lund.build, malmo.build);
    assert.notEqual(lund.cache, malmo.cache);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('site and development mounts derive generated artifacts from one city context', () => {
  const city = cityContext('malmo');
  assert.deepEqual(mountsFor(city).filter((mount) => mount.file), [
    { url: '/style.json', file: city.buildPath('style.json') },
    { url: '/data/quiz.json', file: city.buildPath('data/quiz.json') },
    { url: '/map.pmtiles', file: city.cachePath('map.pmtiles') },
    { url: '/bygg/data/all.json', file: city.buildPath('data/quiz-all.json') },
  ]);
  assert.deepEqual(mountsFor(city).filter((mount) => mount.generatedFile), [{ url: '/manifest.webmanifest', generatedFile: 'app/manifest.webmanifest' }]); assert.deepEqual(mountsFor(city).filter((mount) => mount.generatedDir), [{ url: '/icons/', generatedDir: 'app/icons' }]);
  assert.deepEqual(mountsFor(city).filter((mount) => mount.cityFile), [{ url: '/bygg/data/longlist.json', cityFile: 'places/longlist.json' }]); assert.deepEqual(devMountsFor(city).filter((mount) => mount.file), [{ url: '/dev/data/review.json', file: city.buildPath('review.json') }]);
});

test('production scripts contain no legacy global generated paths', () => {
  const found = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.m(?:j|t)s$/.test(file)) {
        readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
          if (/build\/(?:data|style\.json|site)|data\/cache\/malmo\.pmtiles/.test(line)) found.push(`${file.slice(resolve('.').length + 1)}:${index + 1}`);
        });
      }
    }
  }
  walk(resolve('scripts'));
  found.sort();
  assert.deepEqual(found, []);
});

test('quiz and style defaults write only inside the selected city namespace while explicit outputs remain exact', () => {
  const before = controllerBuildSnapshot();
  const { root, city } = malmoBuildFixture();
  const explicitRoot = join(root, 'explicit');
  const quiz = join(explicitRoot, 'quiz.json');
  const style = join(explicitRoot, 'style');
  try {
    runControllerScript(root, 'scripts/build-quiz.mjs', '--city', 'malmo');
    runControllerScript(root, 'scripts/build-style.mjs', '--city', 'malmo');
    assert.equal(existsSync(city.buildPath('data/quiz.json')), true);
    assert.equal(existsSync(city.buildPath('style.json')), true);

    runControllerScript(root, 'scripts/build-quiz.mjs', '--city', 'malmo', '--out', quiz, '--pmtiles', city.cachePath('map.pmtiles'));
    runControllerScript(root, 'scripts/build-style.mjs', '--city', 'malmo', '--out', style);
    assert.deepEqual(JSON.parse(readFileSync(quiz, 'utf8')), JSON.parse(readFileSync(city.buildPath('data/quiz.json'), 'utf8')));
    assert.deepEqual(JSON.parse(readFileSync(join(style, 'style.json'), 'utf8')), JSON.parse(readFileSync(city.buildPath('style.json'), 'utf8')));
    assert.deepEqual(controllerBuildSnapshot(), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('site defaults use the selected city namespace without touching legacy global output', () => {
  const controllerBefore = controllerBuildSnapshot();
  const { root, city } = malmoBuildFixture({ site: true });
  const legacy = city.path('build/site/city-isolation-sentinel');
  mkdirSync(dirname(legacy), { recursive: true });
  writeFileSync(legacy, 'legacy');
  const before = statSync(legacy);
  try {
    runControllerScript(root, 'scripts/build-quiz.mjs', '--city', 'malmo');
    runControllerScript(root, 'scripts/build-quiz.mjs', '--city', 'malmo', '--all');
    runControllerScript(root, 'scripts/build-site.mjs', '--city', 'malmo');

    assert.equal(readFileSync(legacy, 'utf8'), 'legacy');
    assert.equal(statSync(legacy).mtimeMs, before.mtimeMs);
    assert.equal(existsSync(city.buildPath('site/index.html')), true);
    assert.equal(existsSync(city.buildPath('site/map.pmtiles')), true);
    assert.deepEqual(controllerBuildSnapshot(), controllerBefore);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function commandSpy(root) {
  const log = join(root, 'commands.jsonl');
  const runner = join(root, 'runner.mjs');
  writeFileSync(runner, `#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\nif (process.env.FAIL_STEP && process.argv[2]?.includes(process.env.FAIL_STEP)) process.exit(7);\n`);
  chmodSync(runner, 0o755);
  return { runner, read: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [] };
}

test('prepare and build forward one explicit city to every city-dependent child and stop on failure', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-orchestration-'));
  try {
    const spy = commandSpy(root);
    const env = { ...process.env, LUNDODLE_CHILD_RUNNER: spy.runner };
    const prepared = spawnSync(process.execPath, ['scripts/prepare.mjs', '--city', 'malmo'], { env, encoding: 'utf8' });
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.deepEqual(spy.read(), [
      [resolve('scripts/fetch-app-assets.mjs')],
      [resolve('scripts/build-icons.mjs'), '--city', 'malmo'],
      [resolve('scripts/build-style.mjs'), '--city', 'malmo'],
      [resolve('scripts/fetch-dev-assets.mjs'), '--city', 'malmo'],

      [resolve('scripts/build-quiz.mjs'), '--city', 'malmo'],
      [resolve('scripts/build-quiz.mjs'), '--all', '--city', 'malmo'],
    ]);

    rmSync(join(root, 'commands.jsonl'));
    const built = spawnSync(process.execPath, ['scripts/build.mjs', '--city', 'malmo'], { env, encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
    assert.deepEqual(spy.read(), [
      [resolve('scripts/prepare.mjs'), '--city', 'malmo'],
      [resolve('scripts/build-site.mjs'), '--city', 'malmo'],
    ]);

    rmSync(join(root, 'commands.jsonl'));
    const failed = spawnSync(process.execPath, ['scripts/build.mjs', '--city', 'malmo'], { env: { ...env, FAIL_STEP: 'prepare.mjs' }, encoding: 'utf8' });
    assert.equal(failed.status, 7);
    assert.deepEqual(spy.read(), [[resolve('scripts/prepare.mjs'), '--city', 'malmo']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('automatic npm install lifecycle skips preparation while npm run prepare executes it', () => {
  const root = mkdtempSync(join(tmpdir(), 'prepare-lifecycle-'));
  try {
    mkdirSync(join(root, 'scripts/lib'), { recursive: true });
    cpSync(resolve('scripts/npm-prepare.mjs'), join(root, 'scripts/npm-prepare.mjs'));
    cpSync(resolve('scripts/lib/orchestrate.mts'), join(root, 'scripts/lib/orchestrate.mts'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module', scripts: { prepare: 'node scripts/npm-prepare.mjs' } }));
    const spy = commandSpy(root);
    const env = { ...process.env, LUNDODLE_CHILD_RUNNER: spy.runner };
    const automatic = spawnSync('npm', ['install', '--offline', '--no-audit', '--no-fund'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(automatic.status, 0, automatic.stdout + automatic.stderr);
    assert.deepEqual(spy.read(), []);
    const explicit = spawnSync('npm', ['run', 'prepare', '--', '--city', 'malmo'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(explicit.status, 0, explicit.stdout + explicit.stderr);
    assert.deepEqual(spy.read(), [[join(root, 'scripts/prepare.mjs'), '--city', 'malmo']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
function dualCityRoot() {
  const root = mkdtempSync(join(tmpdir(), 'dual-city-build-'));
  for (const dir of ['app', 'bygg', 'dev', 'worker']) cpSync(resolve(dir), join(root, dir), { recursive: true });
  const profiles = {
    alpha: { ...fixture, id: 'alpha', productName: 'Alphadle', cityName: 'Alpha', domain: 'alpha.example', repository: 'owner/alpha', storageNamespace: 'alphadle', seedNamespace: 'alpha' },
    beta: { ...fixture, id: 'beta', productName: 'Betadle', cityName: 'Beta', domain: 'beta.example', repository: 'owner/beta', storageNamespace: 'betadle', seedNamespace: 'beta' },
  };
  for (const [id, profile] of Object.entries(profiles)) {
    mkdirSync(join(root, 'cities', id), { recursive: true });
    writeFileSync(join(root, 'cities', id, 'city.json'), JSON.stringify(profile));
    for (const dir of ['learn', 'places', 'landmarks', 'assets']) cpSync(resolve('cities/malmo', dir), join(root, 'cities', id, dir), { recursive: true });
    cpSync(resolve('cities/malmo/bbox.json'), join(root, 'cities', id, 'bbox.json'));
    for (const file of ['learn/sources.json', 'places/longlist.json', 'landmarks/landmarks.json']) {
      const selected = join(root, 'cities', id, file);
      writeFileSync(selected, JSON.stringify({ ...JSON.parse(readFileSync(selected, 'utf8')), sentinel: id }));
    }
    const bbox = join(root, 'cities', id, 'bbox.json'); writeFileSync(bbox, JSON.stringify({ ...JSON.parse(readFileSync(bbox, 'utf8')), description: `${id} bounds` }));
    const context = cityContext(id, root);
    mkdirSync(context.cache, { recursive: true });
    mkdirSync(context.buildPath('data'), { recursive: true }); seedBrandingFixture(context);
    cpSync(cityContext('malmo').cachePath('map.pmtiles'), context.cachePath('map.pmtiles'));
    for (const file of ['streets.json', 'shapes.json']) cpSync(cityContext('malmo').cachePath(file), context.cachePath(file));
    cpSync(cityContext('malmo').buildPath('data/districts.geojson'), context.buildPath('data/districts.geojson'));
    cpSync(cityContext('malmo').cachePath('osm-liberty.json'), context.cachePath('osm-liberty.json'));
  }
  for (const file of ['learn/core.json', 'places/places.json', 'landmarks/landmarks.json', 'config/bbox.json']) {
    const hostile = join(root, file);
    mkdirSync(dirname(hostile), { recursive: true });
    writeFileSync(hostile, 'malicious old-root sentinel');
  }
  return { root, profiles };
}

function treeSnapshot(root, out = {}) {
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else {
        const body = readFileSync(file);
        out[file.slice(root.length + 1)] = { hash: createHash('sha256').update(body).digest('hex'), mtimeMs: statSync(file).mtimeMs };
      }
    }
  }
  walk(root);
  return out;
}

const runScript = (root, script, ...args) => execFileSync(process.execPath, [resolve(script), ...args, '--city-root', root], { cwd: root, stdio: 'pipe' });
const spawnScript = (root, script, ...args) => new Promise((resolveRun, reject) => {
  const child = spawn(process.execPath, [resolve(script), ...args, '--city-root', root], { cwd: root, stdio: 'pipe' });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', reject);
  child.on('exit', (code) => code === 0 ? resolveRun() : reject(new Error(`${script} exited ${code}: ${stderr}`)));
});

async function servedCity(root, id, port) {
  const child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', id, '--city-root', root, '--port', String(port)], { cwd: root, stdio: 'pipe' });
  try {
    let home;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try {
        home = await fetch(`http://127.0.0.1:${port}/`);
        if (home.ok) break;
      } catch {}
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.equal(home?.status, 200);
    const [html, quiz, style, map] = await Promise.all([
      home.text(),
      fetch(`http://127.0.0.1:${port}/data/quiz.json`).then((response) => response.json()),
      fetch(`http://127.0.0.1:${port}/style.json`).then((response) => response.json()),
      fetch(`http://127.0.0.1:${port}/map.pmtiles`).then((response) => response.text()),
    ]);
    return { html, quiz, style, map };
  } finally {
    child.kill('SIGKILL');
  }
}

test('serve rejects mismatched or missing selected artifacts before listening even when another city is complete', () => {
  const { root } = dualCityRoot();
  try {
    const alpha = cityContext('alpha', root);
    const beta = cityContext('beta', root);
    mkdirSync(alpha.buildPath('data'), { recursive: true });
    mkdirSync(beta.buildPath('data'), { recursive: true });
    writeFileSync(alpha.buildPath('data/quiz.json'), JSON.stringify({ city: runtimeCityConfig(beta.config), items: [] }));
    writeFileSync(beta.buildPath('data/quiz.json'), JSON.stringify({ city: runtimeCityConfig(beta.config), items: [] }));
    writeFileSync(beta.buildPath('style.json'), '{}');
    writeFileSync(beta.cachePath('map.pmtiles'), 'beta');

    const mismatch = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'alpha', '--city-root', root, '--port', '1'], { cwd: root, encoding: 'utf8' });
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /quiz city id: expected alpha, got beta/);
    assert.doesNotMatch(mismatch.stdout, /serving on/);

    writeFileSync(alpha.buildPath('data/quiz.json'), JSON.stringify({ city: runtimeCityConfig(alpha.config), items: [] }));
    rmSync(alpha.buildPath('style.json'), { force: true });
    rmSync(alpha.cachePath('map.pmtiles'), { force: true });
    const missing = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'alpha', '--city-root', root, '--port', '1'], { cwd: root, encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /missing selected city artifacts/);
    assert.doesNotMatch(missing.stdout, /serving on/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('serve revalidates a city-owned mount after startup before request I/O', { timeout: 60000 }, async () => { const { root } = dualCityRoot(); const port = 17000 + process.pid % 1000; let child; try { for (const id of ['alpha', 'beta']) { runScript(root, 'scripts/build-quiz.mjs', '--city', id); runScript(root, 'scripts/build-quiz.mjs', '--city', id, '--all'); runScript(root, 'scripts/build-style.mjs', '--city', id); writeFileSync(cityContext(id, root).cachePath('map.pmtiles'), `map-${id}`); } child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'alpha', '--city-root', root, '--port', String(port)], { cwd: root, stdio: 'pipe' }); let home; for (let attempt = 0; attempt < 100; attempt += 1) { try { home = await fetch(`http://127.0.0.1:${port}/`); if (home.ok) break; } catch {} await new Promise((done) => setTimeout(done, 50)); } assert.equal(home?.status, 200); const ranged = await fetch(`http://127.0.0.1:${port}/bygg/data/longlist.json`, { headers: { Range: 'bytes=0-4' } }); assert.equal(ranged.status, 206); assert.equal((await ranged.arrayBuffer()).byteLength, 5); const alphaPlaces = join(root, 'cities/alpha/places'); rmSync(alphaPlaces, { recursive: true }); symlinkSync(join(root, 'cities/beta/places'), alphaPlaces); const response = await fetch(`http://127.0.0.1:${port}/bygg/data/longlist.json`); assert.notEqual(response.status, 200); assert.doesNotMatch(await response.text(), /beta/i); } finally { child?.kill('SIGKILL'); rmSync(root, { recursive: true, force: true }); } });

test('city-root anchors legacy editorial defaults without rebasing explicit overrides', { timeout: 60000 }, () => {
  const { root } = dualCityRoot();
  try {
    execFileSync(process.execPath, [resolve('scripts/build-quiz.mjs'), '--city', 'alpha', '--city-root', root], { cwd: dirname(root), stdio: 'pipe' });
    assert.equal(JSON.parse(readFileSync(cityContext('alpha', root).buildPath('data/quiz.json'), 'utf8')).city.id, 'alpha');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('two city quiz, style and site builds are byte-and-mtime isolated, including concurrent sites and serving', { timeout: 180000 }, async () => {
  const { root } = dualCityRoot();
  try {
    for (const id of ['alpha', 'beta']) {
      runScript(root, 'scripts/build-quiz.mjs', '--city', id);
      runScript(root, 'scripts/build-quiz.mjs', '--city', id, '--all');
      runScript(root, 'scripts/build-style.mjs', '--city', id);
      writeFileSync(cityContext(id, root).cachePath('map.pmtiles'), `map-${id}`);
    }
    runScript(root, 'scripts/build-site.mjs', '--city', 'alpha');
    const alpha = cityContext('alpha', root);
    const beforeBeta = treeSnapshot(alpha.build);
    runScript(root, 'scripts/build-site.mjs', '--city', 'beta');
    assert.deepEqual(treeSnapshot(alpha.build), beforeBeta);

    rmSync(alpha.buildPath('site'), { recursive: true, force: true });
    rmSync(cityContext('beta', root).buildPath('site'), { recursive: true, force: true });
    await Promise.all([
      spawnScript(root, 'scripts/build-site.mjs', '--city', 'alpha'),
      spawnScript(root, 'scripts/build-site.mjs', '--city', 'beta'),
    ]);
    assert.equal(readFileSync(alpha.buildPath('site/map.pmtiles'), 'utf8'), 'map-alpha');
    assert.equal(readFileSync(cityContext('beta', root).buildPath('site/map.pmtiles'), 'utf8'), 'map-beta');
    assert.equal(readdirSync(alpha.build).some((name) => name.includes('.tmp-')), false);
    assert.equal(readdirSync(cityContext('beta', root).build).some((name) => name.includes('.tmp-')), false);

    mkdirSync(join(root, 'build/data'), { recursive: true });
    writeFileSync(join(root, 'build/data/quiz.json'), JSON.stringify({ city: { id: 'evil' } }));
    writeFileSync(join(root, 'build/style.json'), JSON.stringify({ name: 'evil' }));
    mkdirSync(join(root, 'build/site'), { recursive: true });
    writeFileSync(join(root, 'build/site/index.html'), 'evil');
    const basePort = 15000 + process.pid % 1000;
    const [servedAlpha, servedBeta] = await Promise.all([servedCity(root, 'alpha', basePort), servedCity(root, 'beta', basePort + 1)]);
    assert.equal(servedAlpha.quiz.city.id, 'alpha');
    assert.equal(servedBeta.quiz.city.id, 'beta');
    assert.equal(servedAlpha.style.name, 'Alpha');
    assert.equal(servedBeta.style.name, 'Beta');
    assert.equal(servedAlpha.map, 'map-alpha');
    assert.equal(servedBeta.map, 'map-beta');
    assert.match(servedAlpha.html, /<title>Alphadle<\/title>/);
    assert.match(servedBeta.html, /<title>Betadle<\/title>/);
    assert.doesNotMatch(servedAlpha.html + servedBeta.html, /evil/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('generated namespaces reject symlink components without creating missing roots', () => {
  const { root } = dualCityRoot();
  try {
    rmSync(join(root, 'build'), { recursive: true, force: true });
    rmSync(join(root, '.cache'), { recursive: true, force: true });
    const alpha = cityContext('alpha', root);
    assert.equal(alpha.buildPath('new/deep/file'), join(root, 'build/alpha/new/deep/file'));
    assert.equal(alpha.cachePath('new/deep/file'), join(root, '.cache/alpha/new/deep/file'));
    assert.equal(existsSync(join(root, 'build')), false);
    assert.equal(existsSync(join(root, '.cache')), false);

    mkdirSync(join(root, 'build/beta'), { recursive: true });
    writeFileSync(join(root, 'build/beta/sentinel'), 'beta');
    symlinkSync('beta', join(root, 'build/alpha'));
    assert.throws(() => cityContext('alpha', root), /unsafe path.*symlink/i);
    assert.equal(readFileSync(join(root, 'build/beta/sentinel'), 'utf8'), 'beta');

    rmSync(join(root, 'build/alpha'));
    mkdirSync(join(root, 'build/alpha/data'), { recursive: true });
    symlinkSync('../../beta', join(root, 'build/alpha/data/escape'));
    const safe = cityContext('alpha', root);
    assert.throws(() => safe.buildPath('data/escape/sentinel'), /unsafe path.*symlink/i);
    assert.equal(readFileSync(join(root, 'build/beta/sentinel'), 'utf8'), 'beta');

    mkdirSync(join(root, '.cache/beta'), { recursive: true });
    writeFileSync(join(root, '.cache/beta/sentinel'), 'cache-beta');
    symlinkSync('beta', join(root, '.cache/alpha'));
    assert.throws(() => cityContext('alpha', root), /unsafe path.*symlink/i);
    assert.equal(readFileSync(join(root, '.cache/beta/sentinel'), 'utf8'), 'cache-beta');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('build-site and serve reject missing or mismatched quiz-all before mutation or listening', () => {
  const { root } = dualCityRoot();
  try {
    const alpha = cityContext('alpha', root);
    const beta = cityContext('beta', root);
    mkdirSync(alpha.buildPath('data'), { recursive: true });
    writeFileSync(alpha.buildPath('data/quiz.json'), JSON.stringify({ city: runtimeCityConfig(alpha.config), items: [] }));
    writeFileSync(alpha.buildPath('style.json'), '{}');
    writeFileSync(alpha.cachePath('map.pmtiles'), 'alpha');
    mkdirSync(alpha.buildPath('site'), { recursive: true });
    writeFileSync(alpha.buildPath('site/sentinel'), 'complete-old-site');

    for (const value of [null, { city: runtimeCityConfig(beta.config), items: [] }, { city: { ...runtimeCityConfig(alpha.config), domain: 'wrong.example' }, items: [] }]) {
      if (value) writeFileSync(alpha.buildPath('data/quiz-all.json'), JSON.stringify(value));
      else rmSync(alpha.buildPath('data/quiz-all.json'), { force: true });
      const built = spawnSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city', 'alpha', '--city-root', root], { cwd: dirname(root), encoding: 'utf8' });
      assert.notEqual(built.status, 0);
      assert.equal(readFileSync(alpha.buildPath('site/sentinel'), 'utf8'), 'complete-old-site');
      const served = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'alpha', '--city-root', root, '--port', '1'], { cwd: dirname(root), encoding: 'utf8' });
      assert.notEqual(served.status, 0);
      assert.doesNotMatch(served.stdout, /serving on/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('strict valued options fail before child execution and never consume another option', () => {
  const root = mkdtempSync(join(tmpdir(), 'strict-options-'));
  try {
    const spy = commandSpy(root);
    const env = { ...process.env, LUNDODLE_CHILD_RUNNER: spy.runner };
    for (const script of ['scripts/prepare.mjs', 'scripts/build.mjs']) {
      for (const argv of [['--city'], ['--city', '--city-root'], ['--city', 'malmo', '--city-root'], ['--city', 'malmo', '--city-root', '--out']]) {
        const run = spawnSync(process.execPath, [resolve(script), ...argv], { env, encoding: 'utf8' });
        assert.notEqual(run.status, 0, `${script} ${argv.join(' ')}`);
      }
    }
    assert.deepEqual(spy.read(), []);
    const quiz = spawnSync(process.execPath, [resolve('scripts/build-quiz.mjs'), '--city', 'malmo', '--out', '--pmtiles'], { encoding: 'utf8' });
    assert.notEqual(quiz.status, 0);
    assert.equal(existsSync(resolve('--pmtiles')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prepare runs every child in the external repository root instead of a hostile cwd or the controller checkout', () => {
  const { root } = dualCityRoot();
  const hostile = mkdtempSync(join(tmpdir(), 'prepare-hostile-cwd-'));
  try {
    const log = join(hostile, 'prepare-children.jsonl');
    const runner = join(hostile, 'runner.mjs');
    writeFileSync(runner, `#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2) }) + '\\n');`);
    chmodSync(runner, 0o755);
    const run = spawnSync(process.execPath, [resolve('scripts/prepare.mjs'), '--city', 'alpha', '--city-root', root], {
      cwd: hostile,
      env: { ...process.env, LUNDODLE_CHILD_RUNNER: runner },
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    const children = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(children.length, 6);
    assert.deepEqual([...new Set(children.map(({ cwd }) => cwd))], [root]); assert.deepEqual(children.find(({ argv }) => argv[0] === resolve('scripts/build-icons.mjs')).argv, [resolve('scripts/build-icons.mjs'), '--city', 'alpha', '--city-root', root]);
    assert.deepEqual(readdirSync(hostile).sort(), ['prepare-children.jsonl', 'runner.mjs']);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
  }
});

test('orchestration is repository-rooted from a hostile cwd and forwards an external city root', () => {
  const { root } = dualCityRoot();
  const hostile = mkdtempSync(join(tmpdir(), 'hostile-cwd-'));
  try {
    const spy = commandSpy(hostile);
    const env = { ...process.env, LUNDODLE_CHILD_RUNNER: spy.runner };
    const run = spawnSync(process.execPath, [resolve('scripts/build.mjs'), '--city', 'alpha', '--city-root', root], { cwd: hostile, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(spy.read(), [
      [resolve('scripts/prepare.mjs'), '--city', 'alpha', '--city-root', root],
      [resolve('scripts/build-site.mjs'), '--city', 'alpha', '--city-root', root],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
  }
});

test('same-city site builds serialize, recover locks and clean temporary paths on failure', { timeout: 180000 }, async () => {
  const { root } = dualCityRoot();
  try {
    const alpha = cityContext('alpha', root);
    runScript(root, 'scripts/build-quiz.mjs', '--city', 'alpha');
    runScript(root, 'scripts/build-quiz.mjs', '--city', 'alpha', '--all');
    runScript(root, 'scripts/build-style.mjs', '--city', 'alpha');
    for (let pair = 0; pair < 6; pair += 1) {
      await Promise.all([
        spawnScript(root, 'scripts/build-site.mjs', '--city', 'alpha'),
        spawnScript(root, 'scripts/build-site.mjs', '--city', 'alpha'),
      ]);
      assert.equal(existsSync(alpha.buildPath('site/index.html')), true);
      assert.equal(existsSync(alpha.buildPath('site/sw.js')), true);
    }

    const lock = join(alpha.build, '.site.lock');
    const staleToken = '99999999-00000000-0000-4000-8000-000099999999';
    const staleOwner = `${lock}.owner-${staleToken}`;
    writeFileSync(staleOwner, JSON.stringify({ pid: 99999999, token: staleToken, created: Date.now() - 60000 }));
    linkSync(staleOwner, lock);
    linkSync(staleOwner, `${lock}.guard`);
    await Promise.all(Array.from({ length: 3 }, () => spawnScript(root, 'scripts/build-site.mjs', '--city', 'alpha')));
    assert.equal(existsSync(alpha.buildPath('site/index.html')), true);
    assert.equal(existsSync(alpha.buildPath('site/sw.js')), true);
    assert.equal(readdirSync(alpha.build).some((name) => name.startsWith('.site.lock') || name.includes('.tmp-') || name.includes('.backup-')), false);

    writeFileSync(lock, JSON.stringify({ pid: process.pid, created: Date.now() }));
    const blocked = spawnSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city', 'alpha', '--city-root', root], {
      cwd: root, encoding: 'utf8', env: { ...process.env, LUNDODLE_BUILD_LOCK_TIMEOUT_MS: '100' },
    });
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /timed out waiting for build lock/i);
    assert.equal(existsSync(lock), true);
    assert.equal(readdirSync(alpha.build).some((name) => name.startsWith('.site.lock.owner-')), false);
    rmSync(lock, { recursive: true, force: true });

    for (const failure of ['copy', 'stamp', 'publish']) {
      const failed = spawnSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city', 'alpha', '--city-root', root], {
        cwd: root, encoding: 'utf8', env: { ...process.env, LUNDODLE_BUILD_SITE_FAIL: failure },
      });
      assert.notEqual(failed.status, 0, failure);
      assert.equal(existsSync(alpha.buildPath('site/index.html')), true);
      assert.equal(readdirSync(alpha.build).some((name) => name.startsWith('.site.lock') || name.includes('.tmp-') || name.includes('.backup-')), false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('played uses the selected root and validates quiz identity before writing', { timeout: 60000 }, () => {
  const { root } = dualCityRoot();
  const hostile = mkdtempSync(join(tmpdir(), 'played-hostile-'));
  try {
    const alpha = cityContext('alpha', root);
    runScript(root, 'scripts/build-quiz.mjs', '--city', 'alpha');
    const played = alpha.cityPath('learn/played.json');
    const before = readFileSync(played, 'utf8');
    mkdirSync(join(hostile, 'learn'), { recursive: true });
    writeFileSync(join(hostile, 'learn/played.json'), 'hostile');
    const quiz = JSON.parse(readFileSync(alpha.buildPath('data/quiz.json'), 'utf8'));
    writeFileSync(alpha.buildPath('data/quiz.json'), JSON.stringify({ ...quiz, city: { ...quiz.city, storageNamespace: 'wrong' } }));
    const mismatch = spawnSync(process.execPath, [resolve('scripts/played.mjs'), '--city', 'alpha', '--city-root', root], { cwd: hostile, encoding: 'utf8' });
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /quiz city storageNamespace/);
    assert.equal(readFileSync(played, 'utf8'), before);
    assert.equal(readFileSync(join(hostile, 'learn/played.json'), 'utf8'), 'hostile');

    writeFileSync(alpha.buildPath('data/quiz.json'), JSON.stringify(quiz));
    const valid = spawnSync(process.execPath, [resolve('scripts/played.mjs'), '--city', 'alpha', '--city-root', root], { cwd: hostile, encoding: 'utf8' });
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(readFileSync(join(hostile, 'learn/played.json'), 'utf8'), 'hostile');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
  }
});

test('check-live rejects selected-city identity mismatches before comparing sets', { timeout: 60000 }, async () => {
  const { root } = dualCityRoot();
  let requested = '';
  const server = createServer((req, res) => {
    requested = req.url;
    const alpha = cityContext('alpha', root);
    const local = JSON.parse(readFileSync(alpha.buildPath('data/quiz.json'), 'utf8'));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ...local, city: { ...local.city, dates: { ...local.city.dates, spaced: '2026-10-22' } } }));
  });
  try {
    runScript(root, 'scripts/build-quiz.mjs', '--city', 'alpha');
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const port = server.address().port;
    const child = spawn(process.execPath, [resolve('scripts/check-live.mjs'), '--city', 'alpha', '--city-root', root, '--site', `http://127.0.0.1:${port}`], { cwd: dirname(root), stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const code = await new Promise((done, reject) => { child.on('error', reject); child.on('exit', done); });
    assert.notEqual(code, 0);
    assert.match(stderr, /quiz city dates\.spaced: expected 2026-10-21, got 2026-10-22/);
    assert.doesNotMatch(stdout, /deals the same sets/);
    assert.equal(requested, '/data/quiz.json');
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
