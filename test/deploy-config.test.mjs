import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchDateReached, stockholmCalendarDate } from '../scripts/lib/deploy-date.mts';

const script = resolve('scripts/deploy-config.mjs');
const malmo = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));

function dates(launch = '2000-01-15') {
  const shift = (offset) => new Date(Date.parse(`${launch}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
  return { epoch: shift(-14), launch, spaced: shift(11) };
}

function profile(id, domain, launch = '2000-01-15') {
  return { ...malmo, id, productName: `${id}dle`, cityName: id, domain, storageNamespace: id, seedNamespace: id, dates: dates(launch) };
}

function config(id, domain, databaseId = `${id}-database`, bucket = `${id}-bucket`) {
  return {
    name: `${id}dle`,
    main: '../../src/worker/index.mts',
    compatibility_date: '2026-09-01',
    assets: { directory: `../../build/${id}/site`, binding: 'ASSETS', run_worker_first: ['/api/*'] },
    d1_databases: [{ binding: 'DB', database_name: `${id}dle`, database_id: databaseId, migrations_dir: '../../src/worker/migrations' }],
    r2_buckets: [{ binding: 'LIVE', bucket_name: bucket }],
    vars: { LIVE_URL: `https://data.${domain}` },
    observability: { enabled: true },
    triggers: { crons: ['* * * * *'] },
    routes: [{ pattern: domain, custom_domain: true }],
  };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'deploy-config-'));
  mkdirSync(join(root, 'src/worker/migrations'), { recursive: true });
  mkdirSync(join(root, 'cities'), { recursive: true });
  writeFileSync(join(root, 'src/worker/index.mts'), 'export default {}');
  writeFileSync(join(root, 'cities/released.json'), JSON.stringify(['alpha', 'beta']));
  for (const [id, domain] of [['alpha', 'alpha.test'], ['beta', 'beta.test']]) {
    mkdirSync(join(root, `cities/${id}`), { recursive: true });
    writeFileSync(join(root, `cities/${id}/city.json`), JSON.stringify(profile(id, domain)));
    writeFileSync(join(root, `cities/${id}/wrangler.jsonc`), JSON.stringify(config(id, domain)));
  }
  return root;
}

function run(root, city = 'beta', extra = []) {
  return spawnSync(process.execPath, [script, '--city', city, '--city-root', root, ...extra], { encoding: 'utf8' });
}

function artifact(root, id, overrides = {}) {
  const city = profile(id, `${id}.test`);
  const site = join(root, `build/${id}/site`);
  mkdirSync(join(site, 'data'), { recursive: true });
  writeFileSync(join(site, 'data/quiz.json'), JSON.stringify({ city: overrides.quizCity ?? {
    id: city.id,
    productName: city.productName,
    cityName: city.cityName,
    seedNamespace: city.seedNamespace,
    dates: city.dates,
    domain: city.domain,
    repository: city.repository,
    storageNamespace: city.storageNamespace,
  } }));
  writeFileSync(join(site, 'index.html'), overrides.html ?? `<html data-city-id="${city.id}" data-storage-namespace="${city.storageNamespace}"></html>`);
  const prefix = id === 'malmo' ? 'malmo' : `city:${id}`;
  const separator = id === 'malmo' ? '-' : ':';
  writeFileSync(join(site, 'sw.js'), overrides.worker ?? [
    `const CITY = '${id}';`,
    `const CODE = '${prefix}${separator}code${separator}111111111111';`,
    `const MAP = '${prefix}${separator}map${separator}222222222222';`,
    `const STEADY = '${prefix}${separator}steady';`,
  ].join('\n'));
  return site;
}

function barrierRun(root, point) {
  const barrier = join(root, `barrier-${point}`);
  const child = spawn(process.execPath, [script, '--city', 'beta', '--city-root', root, '--require-build'], {
    env: { ...process.env, DEPLOY_CONFIG_TEST_BARRIER: barrier, DEPLOY_CONFIG_TEST_POINT: point },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const done = new Promise((resolveDone, reject) => {
    child.on('error', reject);
    child.on('close', (status) => resolveDone({ status, stdout, stderr }));
  });
  return { barrier, done };
}

async function waitFor(path) {
  for (let attempt = 0; attempt < 200 && !existsSync(path); attempt += 1) await new Promise((resolveWait) => setTimeout(resolveWait, 5));
  assert.equal(existsSync(path), true, `timed out waiting for ${path}`);
}

function update(root, city, change) {
  const path = join(root, `cities/${city}/wrangler.jsonc`);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  change(value);
  writeFileSync(path, JSON.stringify(value));
}

function updateProfile(root, city, change) {
  const path = join(root, `cities/${city}/city.json`);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  change(value);
  writeFileSync(path, JSON.stringify(value));
}

function rejected(change, pattern) {
  const root = fixture();
  try {
    change(root);
    const result = run(root);
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, pattern);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('deployment selection requires an explicit released city and emits only safe city metadata', () => {
  const root = fixture();
  try {
    const missing = spawnSync(process.execPath, [script, '--city-root', root], { encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /--city is required/);
    assert.match(run(root, 'unknown').stderr, /not released/);

    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      city: 'beta',
      site: 'https://beta.test',
      config: 'cities/beta/wrangler.jsonc',
      build: 'build/beta/site',
      artifact: 'site-beta',
      environment: 'production-beta',
    });
    assert.doesNotMatch(result.stdout, /database|bucket|alpha|malmo|73570ba5/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Stockholm calendar dates change at local midnight across winter and DST transitions', () => {
  for (const [instant, expected] of [
    ['2026-01-14T22:59:59.999Z', '2026-01-14'],
    ['2026-01-14T23:00:00.000Z', '2026-01-15'],
    ['2026-03-28T22:59:59.999Z', '2026-03-28'],
    ['2026-03-28T23:00:00.000Z', '2026-03-29'],
    ['2026-10-24T21:59:59.999Z', '2026-10-24'],
    ['2026-10-24T22:00:00.000Z', '2026-10-25'],
  ]) assert.equal(stockholmCalendarDate(new Date(instant)), expected, instant);
});

test('Stockholm launch comparison rejects before launch and accepts equality and later dates', () => {
  const launch = '2026-03-29';
  assert.equal(launchDateReached(launch, new Date('2026-03-28T22:59:59.999Z')), false);
  assert.equal(launchDateReached(launch, new Date('2026-03-28T23:00:00.000Z')), true);
  assert.equal(launchDateReached(launch, new Date('2026-03-29T22:00:00.000Z')), true);
});

test('released cities cannot be planned before their Europe/Stockholm launch date', () => {
  const root = fixture();
  try {
    updateProfile(root, 'beta', (value) => { value.dates = dates('9999-01-15'); });
    const future = run(root);
    assert.notEqual(future.status, 0, future.stdout);
    assert.match(future.stderr, /launch date.*Europe\/Stockholm|before.*launch/i);

    updateProfile(root, 'beta', (value) => { value.dates = dates('2000-01-15'); });
    const past = run(root);
    assert.equal(past.status, 0, past.stderr);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('deployment selection rejects cross-city assets, routes and resource identities', async () => {
  for (const [name, change, pattern] of [
    ['assets', (root) => update(root, 'beta', (value) => { value.assets.directory = '../../build/alpha/site'; }), /assets.*build\/beta\/site/],
    ['route', (root) => update(root, 'beta', (value) => { value.routes[0].pattern = 'alpha.test'; }), /route.*beta\.test/],
    ['database', (root) => update(root, 'beta', (value) => { value.d1_databases[0].database_id = 'alpha-database'; }), /duplicate D1 database_id/],
    ['bucket', (root) => update(root, 'beta', (value) => { value.r2_buckets[0].bucket_name = 'alpha-bucket'; }), /duplicate R2 bucket_name/],
    ['worker', (root) => update(root, 'beta', (value) => { value.name = 'alphadle'; }), /duplicate Worker name/],
  ]) {
    await test(name, () => rejected(change, pattern));
  }
});

test('required deploy artifacts are complete selected-city semantic builds without symlinks', async (t) => {
  await t.test('config-only selection does not require a build', () => {
    const root = fixture();
    try { assert.equal(run(root).status, 0); } finally { rmSync(root, { recursive: true, force: true }); }
  });
  await t.test('missing and partial sites are rejected', () => {
    const root = fixture();
    try {
      assert.match(run(root, 'beta', ['--require-build']).stderr, /deployable site does not exist/);
      artifact(root, 'beta');
      rmSync(join(root, 'build/beta/site/sw.js'));
      assert.match(run(root, 'beta', ['--require-build']).stderr, /sw\.js does not exist/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  await t.test('a valid selected-city site passes', () => {
    const root = fixture();
    try {
      artifact(root, 'beta');
      const result = run(root, 'beta', ['--require-build']);
      assert.equal(result.status, 0, result.stderr);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  await t.test('cross-city bytes and malformed worker identity are rejected', () => {
    const root = fixture();
    try {
      artifact(root, 'alpha');
      mkdirSync(join(root, 'build/beta'), { recursive: true });
      cpSync(join(root, 'build/alpha/site'), join(root, 'build/beta/site'), { recursive: true });
      assert.match(run(root, 'beta', ['--require-build']).stderr, /quiz city id: expected beta, got alpha/);
      rmSync(join(root, 'build/beta/site'), { recursive: true });
      artifact(root, 'beta', { worker: "const CITY = 'beta';\nconst CODE = 'city:alpha:code:111111111111';\nconst MAP = 'city:beta:map:222222222222';\nconst STEADY = 'city:beta:steady';" });
      assert.match(run(root, 'beta', ['--require-build']).stderr, /invalid stamped worker CODE/);
      rmSync(join(root, 'build/beta/site'), { recursive: true });
      artifact(root, 'beta', { html: '<html data-city-id="alpha" data-storage-namespace="beta"></html>' });
      assert.match(run(root, 'beta', ['--require-build']).stderr, /data-city-id must equal beta/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  await t.test('site and recursive internal symlinks are rejected', () => {
    const root = fixture();
    try {
      artifact(root, 'alpha');
      mkdirSync(join(root, 'build/beta'), { recursive: true });
      symlinkSync('../../alpha/site', join(root, 'build/beta/site'));
      assert.match(run(root, 'beta', ['--require-build']).stderr, /unsafe path: build\/beta\/site|deployable site must be a regular non-symlink directory/);
      rmSync(join(root, 'build/beta/site'));
      artifact(root, 'beta');
      symlinkSync('../../../../cities/beta/city.json', join(root, 'build/beta/site/internal-link'));
      assert.match(run(root, 'beta', ['--require-build']).stderr, /symlink inside deployable site/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

test('artifact validation rejects deterministic site and repository replacement', async (t) => {
  await t.test('site replacement', async () => {
    const root = fixture();
    try {
      const site = artifact(root, 'beta');
      const { barrier, done } = barrierRun(root, 'site');
      await waitFor(`${barrier}.ready`);
      renameSync(site, `${site}.old`);
      artifact(root, 'beta');
      writeFileSync(`${barrier}.release`, 'go');
      const result = await done;
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /deployable site identity was replaced/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  await t.test('repository replacement', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'deploy-config-parent-'));
    const root = join(parent, 'repo');
    const source = fixture();
    try {
      renameSync(source, root);
      artifact(root, 'beta');
      const { barrier, done } = barrierRun(root, 'root');
      await waitFor(`${barrier}.ready`);
      renameSync(root, `${root}.old`);
      cpSync(`${root}.old`, root, { recursive: true });
      writeFileSync(`${barrier}.release`, 'go');
      const result = await done;
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /repository root identity was replaced/);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });
});

test('deployment selection rejects malformed, incomplete and unsafe Wrangler files', () => {
  rejected((root) => writeFileSync(join(root, 'cities/beta/wrangler.jsonc'), '{ broken'), /valid strict JSON/);
  rejected((root) => update(root, 'beta', (value) => { value.unknown = true; }), /unknown Wrangler field/);
  rejected((root) => update(root, 'beta', (value) => { value.main = '../../cities/alpha/worker.mts'; }), /main.*worker\/index\.mts/);
  rejected((root) => update(root, 'beta', (value) => { value.d1_databases[0].migrations_dir = '../../cities/alpha/migrations'; }), /migrations.*worker\/migrations/);
  rejected((root) => update(root, 'beta', (value) => { value.d1_databases[0].binding = 'OTHER'; }), /DB binding/);
  rejected((root) => update(root, 'beta', (value) => { value.r2_buckets[0].binding = 'OTHER'; }), /LIVE binding/);
  rejected((root) => update(root, 'beta', (value) => { value.routes.push({ pattern: 'beta.test', custom_domain: true }); }), /exactly one.*route/);
  rejected((root) => {
    rmSync(join(root, 'cities/beta/wrangler.jsonc'));
    symlinkSync('../alpha/wrangler.jsonc', join(root, 'cities/beta/wrangler.jsonc'));
  }, /regular non-symlink/);
  rejected((root) => {
    rmSync(join(root, 'cities/beta'), { recursive: true });
    symlinkSync('alpha', join(root, 'cities/beta'));
  }, /symlink/);
});

test('a Lund-like dry-run plan contains no Malmö or other-city deployment target', () => {
  const root = fixture();
  try {
    for (const [field, apply, pattern] of [
      ['worker', (value) => { value.name = 'alphadle'; }, /duplicate Worker name/],
      ['database', (value) => { value.d1_databases[0].database_id = 'alpha-database'; }, /duplicate D1 database_id/],
      ['bucket', (value) => { value.r2_buckets[0].bucket_name = 'alpha-bucket'; }, /duplicate R2 bucket_name/],
      ['route', (value) => { value.routes[0].pattern = 'alpha.test'; }, /route.*beta\.test/],
    ]) {
      const path = join(root, 'cities/beta/wrangler.jsonc');
      const original = readFileSync(path, 'utf8');
      update(root, 'beta', apply);
      assert.match(run(root).stderr, pattern, field);
      writeFileSync(path, original);
    }
    update(root, 'beta', (value) => {
      value.name = 'lundodle';
      value.d1_databases[0].database_name = 'lundodle';
      value.d1_databases[0].database_id = 'lund-production-id-placeholder';
      value.r2_buckets[0].bucket_name = 'lundodle';
    });
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    const plan = JSON.parse(result.stdout);
    assert.equal(plan.config, 'cities/beta/wrangler.jsonc');
    assert.equal(plan.build, 'build/beta/site');
    assert.equal(plan.artifact, 'site-beta');
    assert.equal(plan.environment, 'production-beta');
    assert.equal(plan.site, 'https://beta.test');
    assert.doesNotMatch(result.stdout, /malmo|malmodle|alpha|82621953-5e8d-4b41-8059-e2b5995bf61c/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
