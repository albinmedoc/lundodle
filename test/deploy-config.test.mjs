import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const script = resolve('scripts/deploy-config.mjs');
const malmo = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));

function profile(id, domain) {
  return { ...malmo, id, productName: `${id}dle`, cityName: id, domain, storageNamespace: id, seedNamespace: id };
}

function config(id, domain, databaseId = `${id}-database`, bucket = `${id}-bucket`) {
  return {
    name: `${id}dle`,
    main: '../../worker/index.mts',
    compatibility_date: '2026-09-01',
    assets: { directory: `../../build/${id}/site`, binding: 'ASSETS', run_worker_first: ['/api/*'] },
    d1_databases: [{ binding: 'DB', database_name: `${id}dle`, database_id: databaseId, migrations_dir: '../../worker/migrations' }],
    r2_buckets: [{ binding: 'LIVE', bucket_name: bucket }],
    vars: { LIVE_URL: `https://data.${domain}` },
    observability: { enabled: true },
    triggers: { crons: ['* * * * *'] },
    routes: [{ pattern: domain, custom_domain: true }],
  };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'deploy-config-'));
  mkdirSync(join(root, 'worker/migrations'), { recursive: true });
  mkdirSync(join(root, 'cities'), { recursive: true });
  writeFileSync(join(root, 'worker/index.mts'), 'export default {}');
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

function update(root, city, change) {
  const path = join(root, `cities/${city}/wrangler.jsonc`);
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

test('deployment selection rejects cross-city assets, routes and resource identities', async () => {
  for (const [name, change, pattern] of [
    ['assets', (root) => update(root, 'beta', (value) => { value.assets.directory = '../../build/alpha/site'; }), /assets.*build\/beta\/site/],
    ['route', (root) => update(root, 'beta', (value) => { value.routes[0].pattern = 'alpha.test'; }), /route.*beta\.test/],
    ['database', (root) => update(root, 'beta', (value) => { value.d1_databases[0].database_id = 'alpha-database'; }), /duplicate D1 database_id/],
    ['bucket', (root) => update(root, 'beta', (value) => { value.r2_buckets[0].bucket_name = 'alpha-bucket'; }), /duplicate R2 bucket_name/],
  ]) {
    await test(name, () => rejected(change, pattern));
  }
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
    assert.doesNotMatch(result.stdout, /malmo|malmodle|alpha|73570ba5-c319-498d-913f-ed6beea9915f/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
