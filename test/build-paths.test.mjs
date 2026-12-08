import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';
import { devMountsFor, mountsFor } from '../scripts/lib/site.mts';

const fixture = {
  id: 'lund', productName: 'Lundödle', cityName: 'Lund', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle', locale: 'sv-SE', seedNamespace: 'lund', ogImageAlt: 'Lund från ovan',
  dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
  map: { file: 'lund.pmtiles', minZoom: 6, maxZoom: 16 },
  features: { handmadeDays: true },
};

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'build-paths-'));
  mkdirSync(join(root, 'cities/lund'), { recursive: true });
  writeFileSync(join(root, 'cities/lund/city.json'), JSON.stringify(fixture));
  return root;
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
    { url: '/bygg/data/longlist.json', file: city.path('places/longlist.json') },
  ]);
  assert.deepEqual(devMountsFor(city).filter((mount) => mount.file), [
    { url: '/dev/data/review.json', file: city.buildPath('review.json') },
  ]);
});

test('legacy map staging copies into the selected cache without deleting the release asset', () => {
  const root = fixtureRoot();
  try {
    const source = join(root, 'data/cache/lund.pmtiles');
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, 'legacy-map');
    execFileSync(process.execPath, [resolve('scripts/stage-map.mjs'), '--city', 'lund', '--city-root', root], { cwd: root, stdio: 'pipe' });
    assert.equal(readFileSync(source, 'utf8'), 'legacy-map');
    assert.equal(readFileSync(cityContext('lund', root).cachePath('map.pmtiles'), 'utf8'), 'legacy-map');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('production scripts keep only the deliberate legacy map-pipeline generated paths', () => {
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
  assert.deepEqual(found, [
    'scripts/build-districts.mjs:6',
    'scripts/build-streets.mjs:11',
    'scripts/fetch-dev-assets.mjs:12',
    'scripts/fetch-dev-assets.mjs:13',
    'scripts/lib/quiz/inputs.mts:9',
  ]);
});

test('quiz and style defaults write only inside the selected city namespace while explicit outputs remain exact', () => {
  const city = cityContext('malmo');
  mkdirSync(city.cache, { recursive: true });
  cpSync(city.path(`data/cache/${city.config.map.file}`), city.cachePath('map.pmtiles'));
  cpSync(city.path('data/cache/osm-liberty.json'), city.cachePath('osm-liberty.json'));
  rmSync(city.buildPath('data/quiz.json'), { force: true });
  rmSync(city.buildPath('style.json'), { force: true });

  execFileSync(process.execPath, ['scripts/build-quiz.mjs', '--city', 'malmo'], { stdio: 'pipe' });
  execFileSync(process.execPath, ['scripts/build-style.mjs', '--city', 'malmo'], { stdio: 'pipe' });
  assert.equal(existsSync(city.buildPath('data/quiz.json')), true);
  assert.equal(existsSync(city.buildPath('style.json')), true);

  const explicitRoot = mkdtempSync(join(tmpdir(), 'build-overrides-'));
  const quiz = join(explicitRoot, 'quiz.json');
  const style = join(explicitRoot, 'style');
  const map = city.path(`data/cache/${city.config.map.file}`);
  try {
    execFileSync(process.execPath, ['scripts/build-quiz.mjs', '--city', 'malmo', '--out', quiz, '--pmtiles', map], { stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/build-style.mjs', '--city', 'malmo', '--out', style], { stdio: 'pipe' });
    assert.deepEqual(JSON.parse(readFileSync(quiz, 'utf8')), JSON.parse(readFileSync(city.buildPath('data/quiz.json'), 'utf8')));
    assert.deepEqual(JSON.parse(readFileSync(join(style, 'style.json'), 'utf8')), JSON.parse(readFileSync(city.buildPath('style.json'), 'utf8')));
  } finally {
    rmSync(explicitRoot, { recursive: true, force: true });
  }
});

test('site defaults use the selected city namespace without touching legacy global output', () => {
  const city = cityContext('malmo');
  const legacy = city.path('build/site/city-isolation-sentinel');
  mkdirSync(dirname(legacy), { recursive: true });
  writeFileSync(legacy, 'legacy');
  const before = statSync(legacy);
  rmSync(city.buildPath('site'), { recursive: true, force: true });

  execFileSync(process.execPath, ['scripts/build-quiz.mjs', '--city', 'malmo', '--all'], { stdio: 'pipe' });
  execFileSync(process.execPath, ['scripts/build-site.mjs', '--city', 'malmo'], { stdio: 'pipe' });

  assert.equal(readFileSync(legacy, 'utf8'), 'legacy');
  assert.equal(statSync(legacy).mtimeMs, before.mtimeMs);
  assert.equal(existsSync(city.buildPath('site/index.html')), true);
  assert.equal(existsSync(city.buildPath('site/map.pmtiles')), true);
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
      ['scripts/fetch-app-assets.mjs'],
      ['scripts/build-icons.mjs'],
      ['scripts/build-style.mjs', '--city', 'malmo'],
      ['scripts/fetch-dev-assets.mjs'],
      ['scripts/stage-map.mjs', '--city', 'malmo'],
      ['scripts/build-quiz.mjs', '--city', 'malmo'],
      ['scripts/build-quiz.mjs', '--all', '--city', 'malmo'],
    ]);

    rmSync(join(root, 'commands.jsonl'));
    const built = spawnSync(process.execPath, ['scripts/build.mjs', '--city', 'malmo'], { env, encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
    assert.deepEqual(spy.read(), [
      ['scripts/prepare.mjs', '--city', 'malmo'],
      ['scripts/build-site.mjs', '--city', 'malmo'],
    ]);

    rmSync(join(root, 'commands.jsonl'));
    const failed = spawnSync(process.execPath, ['scripts/build.mjs', '--city', 'malmo'], { env: { ...env, FAIL_STEP: 'prepare.mjs' }, encoding: 'utf8' });
    assert.equal(failed.status, 7);
    assert.deepEqual(spy.read(), [['scripts/prepare.mjs', '--city', 'malmo']]);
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
    assert.deepEqual(spy.read(), [['scripts/prepare.mjs', '--city', 'malmo']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function dualCityRoot() {
  const root = mkdtempSync(join(tmpdir(), 'dual-city-build-'));
  for (const dir of ['app', 'bygg', 'dev', 'worker', 'learn', 'places', 'config']) cpSync(resolve(dir), join(root, dir), { recursive: true });
  mkdirSync(join(root, 'build/data'), { recursive: true });
  cpSync(resolve('build/data/districts.geojson'), join(root, 'build/data/districts.geojson'));
  mkdirSync(join(root, 'data/cache'), { recursive: true });
  for (const file of ['streets.json', 'shapes.json']) cpSync(resolve('data/cache', file), join(root, 'data/cache', file));
  const profiles = {
    alpha: { ...fixture, id: 'alpha', productName: 'Alphadle', cityName: 'Alpha', domain: 'alpha.example', repository: 'owner/alpha', storageNamespace: 'alphadle', seedNamespace: 'alpha', map: { ...fixture.map, file: 'alpha.pmtiles' } },
    beta: { ...fixture, id: 'beta', productName: 'Betadle', cityName: 'Beta', domain: 'beta.example', repository: 'owner/beta', storageNamespace: 'betadle', seedNamespace: 'beta', map: { ...fixture.map, file: 'beta.pmtiles' } },
  };
  for (const [id, profile] of Object.entries(profiles)) {
    mkdirSync(join(root, 'cities', id), { recursive: true });
    writeFileSync(join(root, 'cities', id, 'city.json'), JSON.stringify(profile));
    const context = cityContext(id, root);
    mkdirSync(context.cache, { recursive: true });
    cpSync(resolve('data/cache/malmo.pmtiles'), context.cachePath('map.pmtiles'));
    cpSync(resolve('data/cache/osm-liberty.json'), context.cachePath('osm-liberty.json'));
  }
  return { root, profiles };
}

function treeSnapshot(root) {
  const out = {};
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
