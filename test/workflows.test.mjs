import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const workflowDir = '.github/workflows';
const read = (file) => readFileSync(file, 'utf8');
const workflow = (name) => read(`${workflowDir}/${name}.yml`);
const workflows = readdirSync(workflowDir).filter((file) => /\.ya?ml$/.test(file));
const releasedCities = JSON.parse(read('cities/released.json'));

function matrixEntries(text) {
  return [...text.matchAll(/- city: ([a-z0-9-]+)\s*\n\s*site: (https:\/\/\S+)/g)]
    .map(([, city, site]) => ({ city, site }));
}

function job(text, name, next) {
  const start = text.indexOf(`  ${name}:\n`);
  assert.notEqual(start, -1, `missing ${name} job`);
  const end = next ? text.indexOf(`  ${next}:\n`, start + 1) : text.length;
  return text.slice(start, end);
}

function assertCityDiscovery(text) {
  const discover = job(text, 'discover', text.includes('  map-data:\n') ? 'map-data' : 'test');
  assert.match(discover, /cities\/released\.json/);
  assert.match(discover, /cities=.*GITHUB_OUTPUT/);
}

function assertCityCommand(text, script) {
  const lines = text.split('\n').filter((line) => line.includes(script));
  assert.ok(lines.length > 0, `missing ${script} command`);
  for (const line of lines) assert.match(line, /--city (?:"?\$\{\{ matrix\.city \}\}"?|malmo)/, line.trim());
}

test('released cities have one machine-readable source', () => {
  const path = 'cities/released.json';
  assert.equal(existsSync(path), true, `${path} must exist`);
  const cities = JSON.parse(read(path));
  assert.ok(Array.isArray(cities) && cities.length > 0);
  assert.equal(new Set(cities).size, cities.length);
  for (const city of cities) {
    assert.match(city, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(existsSync(`cities/${city}/city.json`), true, `missing profile for ${city}`);
  }
});

test('PR checks run the complete integration gate once per released city', () => {
  const text = workflow('check');
  assertCityDiscovery(text);
  const check = job(text, 'test');
  assert.match(check, /needs: discover/);
  assert.match(check, /matrix:\s*\n\s*city: \$\{\{ fromJSON\(needs\.discover\.outputs\.cities\) \}\}/);
  assert.match(check, /name: Test \(\$\{\{ matrix\.city \}\}\)/);
  for (const script of ['prepare.mjs', 'check-dates.mjs', 'proof.mjs', 'build-site.mjs']) {
    assertCityCommand(check, script);
  }
  assert.match(check, /playwright-core install --with-deps firefox webkit/);
  assert.match(check, /grep '# SKIP' test\.log/);
  assert.match(check, /TEST_CITY: \$\{\{ matrix\.city \}\}/);
  assert.match(check, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'changes the game'\)/);
});

test('Candidate builds map data and a city-scoped artifact per released city', () => {
  const text = workflow('candidate');
  assertCityDiscovery(text);
  const mapData = job(text, 'map-data', 'build');
  const build = job(text, 'build');
  assert.match(mapData, /needs: discover/);
  assert.match(build, /needs: \[discover, map-data\]/);
  for (const section of [mapData, build]) {
    assert.match(section, /matrix:\s*\n\s*city: \$\{\{ fromJSON\(needs\.discover\.outputs\.cities\) \}\}/);
  }
  assert.match(mapData, /city: \$\{\{ matrix\.city \}\}/);
  assert.match(build, /name: Build \(\$\{\{ matrix\.city \}\}\)/);
  assertCityCommand(build, 'prepare.mjs');
  assertCityCommand(build, 'build-site.mjs');
  assert.match(build, /TEST_CITY: \$\{\{ matrix\.city \}\}/);
  assert.match(build, /name: site-\$\{\{ matrix\.city \}\}-\$\{\{ github\.sha \}\}/);
  assert.match(build, /path: build\/\$\{\{ matrix\.city \}\}\/site/);
});

test('Watch declares each released city and live URL explicitly', () => {
  const text = workflow('watch');
  for (const name of ['live', 'released', 'ahead']) {
    const section = job(text, name, name === 'live' ? 'released' : name === 'released' ? 'ahead' : undefined);
    assert.match(section, /name: .+\(\$\{\{ matrix\.city \}\}\)/);
    const entries = matrixEntries(section);
    assert.deepEqual(entries.map(({ city }) => city).sort(), [...releasedCities].sort(), `${name} matrix must match released cities`);
    for (const { site } of entries) assert.match(site, /^https:\/\//, `${name} site must be explicit HTTPS`);
  }
  assertCityCommand(job(text, 'released', 'ahead'), 'prepare.mjs');
  assertCityCommand(job(text, 'released', 'ahead'), 'check-live.mjs');
  assertCityCommand(job(text, 'ahead'), 'prepare.mjs');
  assert.match(job(text, 'ahead'), /TEST_CITY: \$\{\{ matrix\.city \}\}/);
});

test('every reusable map-data caller passes a city', () => {
  const callers = workflows.filter((file) => read(`${workflowDir}/${file}`).includes('uses: ./.github/workflows/map-data.yml'));
  assert.deepEqual(callers.sort(), ['candidate.yml', 'deploy.yml']);
  for (const file of callers) {
    const text = read(`${workflowDir}/${file}`);
    const calls = text.split('uses: ./.github/workflows/map-data.yml').slice(1);
    for (const call of calls) assert.match(call.slice(0, 200), /with:\s*\n\s*city: (?:malmo|\$\{\{ matrix\.city \}\})/, file);
  }
});

test('production site artifact consumers use the Malmö city-scoped build path', () => {
  const consumers = [...workflows.map((file) => `${workflowDir}/${file}`), 'wrangler.jsonc'];
  const legacy = [];
  for (const file of consumers) {
    read(file).split('\n').forEach((line, index) => {
      if (/build\/site(?:\s|["']|$)/.test(line)) legacy.push(`${file}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(legacy, []);
  assert.match(read('wrangler.jsonc'), /"directory": "build\/malmo\/site"/);
  const deploy = workflow('deploy');
  assertCityCommand(deploy, 'prepare.mjs');
  assertCityCommand(deploy, 'build-site.mjs');
  for (const line of deploy.split('\n').filter((line) => line.includes('build/malmo/site'))) {
    assert.match(line, /build\/malmo\/site/);
  }
  assert.equal((deploy.match(/build\/malmo\/site/g) ?? []).length, 5);
});

test('browser integration helpers select the matrix city', () => {
  const helper = read('test/browser.mjs');
  const browsers = read('test/browsers.test.mjs');
  assert.match(helper, /process\.env\.TEST_CITY \?\? 'malmo'/);
  assert.match(helper, /cityContext\(TEST_CITY\)/);
  assert.match(helper, /runtimeCityConfig\(/);
  assert.doesNotMatch(helper, /build\/malmo|\.cache\/malmo|--city', 'malmo'|id: 'malmo'/);
  assert.doesNotMatch(browsers, /build\/malmo|\.cache\/malmo|startsWith\('malmo-code-'/);
  assert.match(browsers, /TEST_CITY === 'malmo' \? 'malmo-code-' : `city:\$\{TEST_CITY\}:code:`/);
});
