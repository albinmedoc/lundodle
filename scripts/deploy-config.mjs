import { appendFileSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cityContext } from './lib/city.mts';

const REPOSITORY = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TOP = ['name', 'main', 'compatibility_date', 'assets', 'd1_databases', 'r2_buckets', 'vars', 'observability', 'triggers', 'routes'];
const SAFE = /^[a-z0-9][a-z0-9./:-]*$/;

function fail(message) {
  throw new Error(`deploy-config: ${message}`);
}

function options(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!['--city', '--city-root', '--github-output', '--expect-config', '--expect-build'].includes(name)) fail(`unknown option: ${name}`);
    if (!value || value.startsWith('--')) fail(`${name} requires a value`);
    if (Object.hasOwn(out, name)) fail(`duplicate option: ${name}`);
    out[name] = value;
  }
  if (!out['--city']) fail('--city is required');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(out['--city'])) fail('--city requires a safe city id');
  return out;
}

function exactObject(value, label, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`unknown Wrangler field: ${label}.${key}`);
  for (const key of keys) if (!Object.hasOwn(value, key)) fail(`missing Wrangler field: ${label}.${key}`);
  return value;
}

function nonempty(value, label) {
  if (typeof value !== 'string' || !value) fail(`${label} must be a nonempty string`);
  return value;
}

function regularFile(path, label) {
  let stat;
  try { stat = lstatSync(path); } catch { fail(`${label} does not exist: ${path}`); }
  if (stat.isSymbolicLink() || !stat.isFile()) fail(`${label} must be a regular non-symlink file: ${path}`);
  return stat;
}

function parseConfig(path) {
  regularFile(path, 'Wrangler config');
  let value;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch { fail(`Wrangler config must be valid strict JSON: ${path}`); }
  const config = exactObject(value, 'config', TOP);
  nonempty(config.name, 'name');
  nonempty(config.main, 'main');
  nonempty(config.compatibility_date, 'compatibility_date');
  const assets = exactObject(config.assets, 'assets', ['directory', 'binding', 'run_worker_first']);
  nonempty(assets.directory, 'assets.directory');
  nonempty(assets.binding, 'assets.binding');
  if (!Array.isArray(assets.run_worker_first) || assets.run_worker_first.some((item) => typeof item !== 'string')) fail('assets.run_worker_first must be a string array');
  if (!Array.isArray(config.d1_databases) || !config.d1_databases.length) fail('d1_databases must be a nonempty array');
  for (const database of config.d1_databases) {
    exactObject(database, 'd1_databases entry', ['binding', 'database_name', 'database_id', 'migrations_dir']);
    for (const field of ['binding', 'database_name', 'database_id', 'migrations_dir']) nonempty(database[field], `d1_databases.${field}`);
  }
  if (!Array.isArray(config.r2_buckets) || !config.r2_buckets.length) fail('r2_buckets must be a nonempty array');
  for (const bucket of config.r2_buckets) {
    exactObject(bucket, 'r2_buckets entry', ['binding', 'bucket_name']);
    nonempty(bucket.binding, 'r2_buckets.binding');
    nonempty(bucket.bucket_name, 'r2_buckets.bucket_name');
  }
  exactObject(config.vars, 'vars', ['LIVE_URL']);
  nonempty(config.vars.LIVE_URL, 'vars.LIVE_URL');
  exactObject(config.observability, 'observability', ['enabled']);
  if (typeof config.observability.enabled !== 'boolean') fail('observability.enabled must be boolean');
  exactObject(config.triggers, 'triggers', ['crons']);
  if (!Array.isArray(config.triggers.crons) || config.triggers.crons.some((item) => typeof item !== 'string')) fail('triggers.crons must be a string array');
  if (!Array.isArray(config.routes)) fail('routes must be an array');
  for (const route of config.routes) {
    exactObject(route, 'routes entry', ['pattern', 'custom_domain']);
    nonempty(route.pattern, 'routes.pattern');
    if (typeof route.custom_domain !== 'boolean') fail('routes.custom_domain must be boolean');
  }
  return config;
}

function validateConfig(root, id, context, path, config) {
  const directory = dirname(path);
  const expect = (field, value, target) => {
    if (value !== target || resolve(directory, value) !== resolve(root, target.replace(/^\.\.\/\.\.\//, ''))) fail(`${field} must resolve to ${target}`);
  };
  expect('assets.directory', config.assets.directory, `../../build/${id}/site`);
  expect('main', config.main, '../../worker/index.mts');
  const databases = config.d1_databases.filter((entry) => entry.binding === 'DB');
  if (databases.length !== 1) fail('exactly one required DB binding must exist');
  expect('DB migrations_dir', databases[0].migrations_dir, '../../worker/migrations');
  const buckets = config.r2_buckets.filter((entry) => entry.binding === 'LIVE');
  if (buckets.length !== 1) fail('exactly one required LIVE binding must exist');
  const routes = config.routes.filter((route) => route.custom_domain && route.pattern === context.config.domain);
  if (routes.length !== 1 || config.routes.length !== 1) fail(`exactly one custom-domain route must match ${context.config.domain}`);
  context.path('worker/index.mts');
  context.path('worker/migrations');
  context.buildPath('site');
  return { database: databases[0].database_id, bucket: buckets[0].bucket_name, route: routes[0].pattern };
}

function existingConfigs(root) {
  const cities = join(root, 'cities');
  const found = [];
  for (const entry of readdirSync(cities, { withFileTypes: true })) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name) || !entry.isDirectory()) continue;
    const path = join(cities, entry.name, 'wrangler.jsonc');
    try { lstatSync(path); } catch { continue; }
    found.push({ id: entry.name, path });
  }
  return found;
}

function uniqueResources(resources) {
  for (const [field, label] of [['database', 'D1 database_id'], ['bucket', 'R2 bucket_name'], ['route', 'route domain']]) {
    const seen = new Map();
    for (const resource of resources) {
      const previous = seen.get(resource[field]);
      if (previous) fail(`duplicate ${label} across ${previous} and ${resource.id}`);
      seen.set(resource[field], resource.id);
    }
  }
}

function deploymentPlan(city, requestedRoot) {
  const originalRoot = resolve(requestedRoot ?? REPOSITORY);
  const rootStat = lstatSync(originalRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) fail('repository root must be a stable non-symlink directory');
  const root = resolve(originalRoot);
  let released;
  try { released = JSON.parse(readFileSync(join(root, 'cities/released.json'), 'utf8')); } catch { fail('cities/released.json must be valid JSON'); }
  if (!Array.isArray(released) || !released.includes(city)) fail(`city is not released: ${city}`);
  const selected = cityContext(city, root);
  const resources = [];
  for (const item of existingConfigs(root)) {
    const context = cityContext(item.id, root);
    const config = parseConfig(item.path);
    resources.push({ id: item.id, ...validateConfig(root, item.id, context, item.path, config) });
  }
  if (!resources.some((item) => item.id === city)) fail(`Wrangler config does not exist for selected city: ${city}`);
  uniqueResources(resources);
  const current = lstatSync(root);
  if (current.dev !== rootStat.dev || current.ino !== rootStat.ino) fail('repository root identity was replaced');
  const plan = {
    city,
    site: `https://${selected.config.domain}`,
    config: `cities/${city}/wrangler.jsonc`,
    build: `build/${city}/site`,
    artifact: `site-${city}`,
    environment: `production-${city}`,
  };
  for (const value of Object.values(plan)) if (!SAFE.test(value)) fail('deployment metadata is not shell-safe');
  return plan;
}

try {
  const argv = options(process.argv.slice(2));
  const plan = deploymentPlan(argv['--city'], argv['--city-root']);
  if (argv['--expect-config'] && argv['--expect-config'] !== plan.config) fail('selected config does not match validated config');
  if (argv['--expect-build'] && argv['--expect-build'] !== plan.build) fail('selected build does not match validated build');
  if (argv['--github-output']) appendFileSync(argv['--github-output'], `${Object.entries(plan).map(([key, value]) => `${key}=${value}`).join('\n')}\n`);
  else process.stdout.write(`${JSON.stringify(plan)}\n`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
