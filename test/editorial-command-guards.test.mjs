import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const scripts = resolve('scripts');

function fixture(city = 'lund') {
  const root = mkdtempSync(join(tmpdir(), 'editorial-command-guards-'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve(`cities/${city}`), join(root, `cities/${city}`), { recursive: true });
  const signals = join(root, 'signals');
  mkdirSync(signals);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    globalThis.fetch = () => {
      appendFileSync(${JSON.stringify(join(signals, 'network'))}, 'fetch\\n');
      process.exit(86);
    };
  `);
  const loader = join(root, 'loader.mjs');
  writeFileSync(loader, `
    const blocked = new Set(['../app/daily.mts', '../app/geo.mjs', '../bygg/handmade.mts', './lib/d1.mts', './lib/made.mts', './lib/played.mts', './lib/rebuild.mts']);
    export function resolve(specifier, context, nextResolve) {
      if (blocked.has(specifier)) throw new Error('IMPORT_SENTINEL');
      return nextResolve(specifier, context);
    }
  `);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const npx = join(bin, 'npx');
  writeFileSync(npx, `#!/bin/sh\nprintf 'npx\\n' >> ${JSON.stringify(join(signals, 'child'))}\nexit 87\n`);
  chmodSync(npx, 0o755);
  return { root, signals, preload, loader, bin };
}

function filesBelow(path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? filesBelow(child) : [child];
  });
}

function citySnapshot(root, id = 'lund') {
  const city = join(root, `cities/${id}`);
  return Object.fromEntries(filesBelow(city).map((file) => [file.slice(city.length + 1), readFileSync(file)]));
}

function run(command, argv, city = 'lund', rejectOperationalImports = false) {
  const setup = fixture(city);
  const before = citySnapshot(setup.root, city);
  const nodeOptions = [process.env.NODE_OPTIONS, `--import=${setup.preload}`, rejectOperationalImports && '--no-warnings', rejectOperationalImports && `--experimental-loader=${setup.loader}`].filter(Boolean).join(' ');
  const result = spawnSync(process.execPath, [join(scripts, command), ...argv, '--city', city, '--city-root', setup.root], {
    cwd: setup.root,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_OPTIONS: nodeOptions,
      PATH: `${setup.bin}:${process.env.PATH}`,
    },
  });
  return { ...setup, before, city, result };
}

function assertNoSideEffects(run) {
  assert.deepEqual(citySnapshot(run.root, run.city), run.before);
  assert.equal(existsSync(join(run.root, 'data')), false, 'root cache work occurred');
  assert.equal(existsSync(join(run.root, 'build')), false, 'build/output work occurred');
  assert.equal(existsSync(join(run.root, '.cache')), false, 'generated cache work occurred');
  assert.equal(existsSync(join(run.signals, 'network')), false, 'network work occurred');
  assert.equal(existsSync(join(run.signals, 'child')), false, 'child process work occurred');
}

function clean(run) {
  rmSync(run.root, { recursive: true, force: true });
}

test('places collector rejects a non-Malmö city before cache, network or output work', () => {
  const attempt = run('places-collect.mjs', []);
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.equal(attempt.result.stderr.trim(), 'places-collect: city lund is not supported; external sources and caches are Malmö-specific');
  } finally {
    clean(attempt);
  }
});

test('facts collector rejects a non-Malmö city before cache, network or output work', () => {
  const attempt = run('facts-collect.mjs', []);
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.equal(attempt.result.stderr.trim(), 'facts-collect: city lund is not supported; external sources and caches are Malmö-specific');
  } finally {
    clean(attempt);
  }
});

test('handmade rejects every command path when the selected city disables handmade days', () => {
  const commands = [
    [],
    ['review'],
    ['take', 'all'],
    ['take', '1'],
    ['decline', '1'],
    ['unknown'],
    ['--help'],
  ];
  for (const argv of commands) {
    const attempt = run('handmade.mjs', argv);
    try {
      assertNoSideEffects(attempt);
      assert.equal(attempt.result.status, 1, argv.join(' ') || '(default)');
      assert.equal(attempt.result.stdout, '', argv.join(' ') || '(default)');
      assert.equal(attempt.result.stderr.trim(), 'handmade: city lund is not supported; features.handmadeDays is disabled', argv.join(' ') || '(default)');
    } finally {
      clean(attempt);
    }
  }
});

test('handmade rejects a disabled city before resolving operational modules', () => {
  const attempt = run('handmade.mjs', [], 'lund', true);
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.equal(attempt.result.stderr.trim(), 'handmade: city lund is not supported; features.handmadeDays is disabled');
  } finally {
    clean(attempt);
  }
});

test('handmade keeps the harmless Malmö invalid-command path unchanged', () => {
  const attempt = run('handmade.mjs', ['unknown'], 'malmo');
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.match(attempt.result.stderr, /usage: node scripts\/handmade\.mjs/);
    assert.doesNotMatch(attempt.result.stderr, /not supported|features\.handmadeDays/);
  } finally {
    clean(attempt);
  }
});
