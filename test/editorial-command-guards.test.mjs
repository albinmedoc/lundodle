import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const scripts = resolve('scripts');

function fixture(city = 'lund', pathWithSpaces = false) {
  const root = mkdtempSync(join(tmpdir(), pathWithSpaces ? 'editorial command guards ' : 'editorial-command-guards-'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve(`cities/${city}`), join(root, `cities/${city}`), { recursive: true });
  const signals = join(root, 'signals');
  mkdirSync(signals);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    globalThis.fetch = () => {
      appendFileSync(${JSON.stringify(join(signals, 'network'))}, 'fetch\\n');
      process.exit(86);
    };
    const rejectChild = () => {
      appendFileSync(${JSON.stringify(join(signals, 'child'))}, 'child_process\\n');
      throw new Error('CHILD_PROCESS_SENTINEL');
    };
    childProcess.execFileSync = rejectChild;
    childProcess.spawnSync = rejectChild;
    syncBuiltinESMExports();
  `);
  const loader = join(root, 'loader.mjs');
  writeFileSync(loader, `
    const blocked = new Set(['../src/app/daily.mts', '../src/app/geo.mjs', '../src/day-builder/handmade.mts', './lib/d1.mts', './lib/made.mts', './lib/played.mts', './lib/rebuild.mts']);
    export function resolve(specifier, context, nextResolve) {
      const parent = context.parentURL ?? '';
      const collectorImport = parent.endsWith('/scripts/places-collect.mjs') && specifier === './lib/geo.mjs'
        || parent.endsWith('/scripts/facts-collect.mjs') && specifier === 'node:crypto';
      if (blocked.has(specifier) || collectorImport) throw new Error('IMPORT_SENTINEL');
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

function treeBelow(path, base = path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    const relative = child.slice(base.length + 1);
    const stat = statSync(child, { bigint: true });
    const item = [relative, entry.isDirectory()
      ? { exists: true, type: 'directory' }
      : { exists: true, type: 'file', bytes: readFileSync(child), mtimeNs: stat.mtimeNs }];
    return entry.isDirectory() ? [item, ...treeBelow(child, base)] : [item];
  });
}

function citySnapshot(root, id = 'lund') {
  const city = join(root, `cities/${id}`);
  return Object.fromEntries(treeBelow(city));
}

function run(command, argv, city = 'lund', rejectOperationalImports = false, pathWithSpaces = false) {
  const setup = fixture(city, pathWithSpaces);
  const before = citySnapshot(setup.root, city);
  const nodeArgs = ['--import', pathToFileURL(setup.preload).href];
  if (rejectOperationalImports) nodeArgs.push('--no-warnings', '--experimental-loader', pathToFileURL(setup.loader).href);
  nodeArgs.push(join(scripts, command), ...argv, '--city', city, '--city-root', setup.root);
  const result = spawnSync(process.execPath, nodeArgs, {
    cwd: setup.root,
    encoding: 'utf8',
    env: {
      ...process.env,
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

test('city snapshot detects an added empty directory', () => {
  const setup = fixture();
  try {
    const before = citySnapshot(setup.root);
    mkdirSync(join(setup.root, 'cities/lund/empty'));
    assert.notDeepEqual(citySnapshot(setup.root), before);
  } finally {
    clean(setup);
  }
});

test('city snapshot detects a same-byte rewrite with a changed mtime', () => {
  const setup = fixture();
  try {
    const file = join(setup.root, 'cities/lund/city.json');
    const before = citySnapshot(setup.root);
    const contents = readFileSync(file);
    const previous = statSync(file, { bigint: true }).mtimeNs;
    writeFileSync(file, contents);
    utimesSync(file, new Date(), new Date(Number(previous / 1_000_000n) + 5000));
    assert.notDeepEqual(citySnapshot(setup.root), before);
  } finally {
    clean(setup);
  }
});

test('preload records nested child-process attempts through named imports', () => {
  const setup = fixture();
  try {
    const result = spawnSync(process.execPath, [
      '--import', pathToFileURL(setup.preload).href,
      '--input-type=module',
      '--eval',
      "import { execFileSync } from 'node:child_process'; execFileSync(process.execPath, ['--eval', 'process.exit(0)']);",
    ], { encoding: 'utf8' });
    assert.equal(existsSync(join(setup.signals, 'child')), true);
    assert.notEqual(result.status, 0);
  } finally {
    clean(setup);
  }
});

test('places collector rejects a non-Malmö city before resolving operational imports', () => {
  const attempt = run('places-collect.mjs', [], 'lund', true);
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.equal(attempt.result.stderr.trim(), 'places-collect: city lund is not supported; external sources and caches are Malmö-specific');
  } finally {
    clean(attempt);
  }
});

test('facts collector rejects a non-Malmö city before resolving operational imports', () => {
  const attempt = run('facts-collect.mjs', [], 'lund', true);
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.equal(attempt.result.stderr.trim(), 'facts-collect: city lund is not supported; external sources and caches are Malmö-specific');
  } finally {
    clean(attempt);
  }
});

test('collector guards work when the fixture root contains spaces', () => {
  const attempt = run('facts-collect.mjs', [], 'lund', false, true);
  try {
    assertNoSideEffects(attempt);
    assert.equal(attempt.result.status, 1);
    assert.equal(attempt.result.stdout, '');
    assert.equal(attempt.result.stderr.trim(), 'facts-collect: city lund is not supported; external sources and caches are Malmö-specific');
  } finally {
    clean(attempt);
  }
});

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
