import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const workflowDir = '.github/workflows';
const read = (file) => readFileSync(file, 'utf8');
const workflow = (name) => read(`${workflowDir}/${name}.yml`);
const workflows = readdirSync(workflowDir).filter((file) => /\.ya?ml$/.test(file));
const releasedCities = JSON.parse(read('cities/released.json'));

function job(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.notEqual(start, -1, `missing ${name} job`);
  const relativeEnd = lines.slice(start + 1).findIndex((line) => /^  [a-z0-9-]+:$/.test(line));
  const end = relativeEnd === -1 ? lines.length : start + 1 + relativeEnd;
  return lines.slice(start, end).join('\n');
}

function runBodies(text) {
  const lines = text.split('\n');
  const bodies = [];
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(/^(\s*)run:\s*(.*)$/);
    if (!match) continue;
    const indent = match[1].length;
    const body = [match[2]];
    if (match[2] === '|') {
      while (index + 1 < lines.length && (lines[index + 1].trim() === '' || lines[index + 1].search(/\S/) > indent)) body.push(lines[++index]);
    }
    bodies.push(body.join('\n'));
  }
  return bodies;
}

function matrixEntries(text) {
  return [...text.matchAll(/- city: ([a-z0-9-]+)\s*\n\s*site: (https:\/\/\S+)/g)]
    .map(([, city, site]) => ({ city, site }));
}

function assertDiscovery(text) {
  const discover = job(text, 'discover');
  assert.match(discover, /cities=\$\(node scripts\/released-cities\.mjs\)/);
  assert.match(discover, /echo "cities=\$cities" >> "\$GITHUB_OUTPUT"/);
  assert.doesNotMatch(discover, /cat cities\/released\.json/);
}

function assertCityCommand(text, script) {
  const commands = text.split('\n').filter((line) => line.includes(script));
  assert.ok(commands.length > 0, `missing ${script} command`);
  for (const command of commands) assert.match(command, /--city (?:"\$CITY"|malmo)/, command.trim());
}

function assertNoSkips(text, log) {
  assert.match(text, new RegExp(`grep '# SKIP' ${log.replace('.', '\\.')}`));
}

function namedStep(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.match(/^\s+- name: /)?.[0] && line.trim() === `- name: ${name}`);
  assert.notEqual(start, -1, `missing ${name} step`);
  const indent = lines[start].search(/\S/);
  const relativeEnd = lines.slice(start + 1).findIndex((line) => /^\s+- (?:name: |uses: )/.test(line) && line.search(/\S/) === indent);
  const end = relativeEnd === -1 ? lines.length : start + 1 + relativeEnd;
  return lines.slice(start, end).join('\n');
}

function assertNonMalmoBrowserGate(text, selector) {
  for (const name of ['Install browsers', 'Test the selected city in every browser']) {
    const step = namedStep(text, name);
    assert.match(step, new RegExp(`if: ${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} != 'malmo'`));
  }
  for (const name of ['Build what the tests need', 'Assemble the site']) {
    assert.doesNotMatch(namedStep(text, name), /if: .*malmo/);
  }
}

test('released cities have one machine-readable source', () => {
  assert.equal(existsSync('cities/released.json'), true);
  assert.ok(Array.isArray(releasedCities) && releasedCities.length > 0);
  assert.equal(new Set(releasedCities).size, releasedCities.length);
  for (const city of releasedCities) {
    assert.match(city, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(existsSync(`cities/${city}/city.json`), true, `missing profile for ${city}`);
  }
});

test('workflow discovery uses validated compact city JSON', () => {
  for (const name of ['check', 'candidate']) assertDiscovery(workflow(name));
});

test('run scripts never interpolate a matrix city directly', () => {
  for (const file of workflows) {
    for (const body of runBodies(read(`${workflowDir}/${file}`))) {
      assert.doesNotMatch(body, /\$\{\{\s*matrix\.city\s*\}\}/, `${file} directly interpolates matrix.city in a run script`);
    }
  }
});

test('PR checks split the Malmö full suite from the selected-city gate', () => {
  const text = workflow('check');
  const shared = job(text, 'shared');
  const city = job(text, 'city');
  assertDiscovery(text);
  assert.match(shared, /name: Shared full suite \(malmo\)/);
  assert.match(shared, /CITY: malmo/);
  assertCityCommand(shared, 'prepare.mjs');
  assert.match(shared, /playwright-core install --with-deps chromium firefox webkit/);
  assert.match(shared, /'test\/\*\.test\.mjs'/);
  assert.match(shared, /TEST_CITY: malmo/);
  assertNoSkips(shared, 'test.log');
  assert.match(city, /needs: discover/);
  assert.match(city, /matrix:\s*\n\s*city: \$\{\{ fromJSON\(needs\.discover\.outputs\.cities\) \}\}/);
  assert.match(city, /name: City gate \(\$\{\{ matrix\.city \}\}\)/);
  assert.match(city, /CITY: \$\{\{ matrix\.city \}\}/);
  for (const script of ['prepare.mjs', 'check-dates.mjs', 'proof.mjs', 'build-site.mjs']) assertCityCommand(city, script);
  assert.match(city, /playwright-core install --with-deps chromium firefox webkit/);
  assert.match(city, /node --test --test-reporter=tap test\/browsers\.test\.mjs/);
  assert.doesNotMatch(city, /test\/\*\.test\.mjs/);
  assert.match(city, /TEST_CITY: \$\{\{ matrix\.city \}\}/);
  assertNoSkips(city, 'browser.log');
  assertNonMalmoBrowserGate(city, 'matrix.city');
  for (const name of ['Check new dates against main', 'The game is the one main builds']) {
    assert.doesNotMatch(namedStep(city, name), /matrix\.city != 'malmo'/);
  }
  assert.match(city, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'changes the game'\)/);
});

test('Candidate isolates map and build work inside each reusable city invocation', () => {
  const caller = workflow('candidate');
  const cityCall = job(caller, 'city');
  const shared = job(caller, 'shared');
  assertDiscovery(caller);
  assert.match(cityCall, /needs: discover/);
  assert.match(cityCall, /matrix:\s*\n\s*city: \$\{\{ fromJSON\(needs\.discover\.outputs\.cities\) \}\}/);
  assert.match(cityCall, /uses: \.\/\.github\/workflows\/candidate-city\.yml/);
  assert.match(cityCall, /with:\s*\n\s*city: \$\{\{ matrix\.city \}\}/);
  assert.doesNotMatch(cityCall, /needs:.*shared/);
  assert.match(shared, /name: Shared full suite \(malmo\)/);
  assert.match(shared, /CITY: malmo/);
  assertCityCommand(shared, 'prepare.mjs');
  assert.match(shared, /'test\/\*\.test\.mjs'/);
  assert.match(shared, /TEST_CITY: malmo/);
  assertNoSkips(shared, 'test.log');

  const reusable = workflow('candidate-city');
  assert.match(reusable, /workflow_call:\s*\n\s*inputs:\s*\n\s*city:\s*\n(?:\s+.*\n)*?\s*required: true/);
  const mapData = job(reusable, 'map-data');
  const build = job(reusable, 'build');
  assert.match(mapData, /uses: \.\/\.github\/workflows\/map-data\.yml/);
  assert.match(mapData, /city: \$\{\{ inputs\.city \}\}/);
  assert.match(build, /needs: map-data/);
  assert.doesNotMatch(build, /needs:.*discover|needs:.*map-data.*,/);
  assert.match(build, /CITY: \$\{\{ inputs\.city \}\}/);
  assertCityCommand(build, 'prepare.mjs');
  assertCityCommand(build, 'build-site.mjs');
  assert.match(build, /playwright-core install --with-deps chromium firefox webkit/);
  assert.match(build, /node --test --test-reporter=tap test\/browsers\.test\.mjs/);
  assert.doesNotMatch(build, /test\/\*\.test\.mjs/);
  assert.match(build, /TEST_CITY: \$\{\{ inputs\.city \}\}/);
  assertNoSkips(build, 'browser.log');
  assertNonMalmoBrowserGate(build, 'inputs.city');
  assert.match(build, /name: site-\$\{\{ inputs\.city \}\}-\$\{\{ github\.sha \}\}/);
  assert.match(build, /path: build\/\$\{\{ inputs\.city \}\}\/site/);
  const upload = build.slice(build.indexOf('- uses: actions/upload-artifact@'));
  assert.doesNotMatch(upload, /if: .*malmo/);
});

test('Watch uses env-safe selected-city commands', () => {
  const text = workflow('watch');
  for (const name of ['live', 'released', 'ahead']) {
    const section = job(text, name);
    const entries = matrixEntries(section);
    assert.deepEqual(entries.map(({ city }) => city).sort(), [...releasedCities].sort(), `${name} matrix must match released cities`);
    for (const { site } of entries) assert.match(site, /^https:\/\//);
  }
  const released = job(text, 'released');
  const ahead = job(text, 'ahead');
  assert.match(released, /CITY: \$\{\{ matrix\.city \}\}/);
  assert.match(ahead, /CITY: \$\{\{ matrix\.city \}\}/);
  assertCityCommand(released, 'prepare.mjs');
  assertCityCommand(released, 'check-live.mjs');
  assertCityCommand(ahead, 'prepare.mjs');
  assert.match(ahead, /TEST_CITY: \$\{\{ matrix\.city \}\}/);
});

test('every reusable map-data caller passes a city across yml and yaml', () => {
  const callers = workflows.filter((file) => read(`${workflowDir}/${file}`).includes('uses: ./.github/workflows/map-data.yml'));
  assert.deepEqual(callers.sort(), ['candidate-city.yml', 'deploy.yml']);
  for (const file of callers) {
    const calls = read(`${workflowDir}/${file}`).split('uses: ./.github/workflows/map-data.yml').slice(1);
    for (const call of calls) assert.match(call.slice(0, 200), /with:\s*\n\s*city: (?:\$\{\{ needs\.select\.outputs\.city \}\}|\$\{\{ inputs\.city \}\})/, file);
  }
});

test('production Wrangler config moved into the Malmö profile with repository-relative targets', () => {
  assert.equal(existsSync('wrangler.jsonc'), false);
  const config = JSON.parse(read('cities/malmo/wrangler.jsonc'));
  assert.equal(config.main, '../../worker/index.mts');
  assert.equal(config.assets.directory, '../../build/malmo/site');
  assert.equal(config.d1_databases[0].migrations_dir, '../../worker/migrations');
});

test('Deploy requires validated city selection and isolates every mutable target', () => {
  const text = workflow('deploy');
  assert.match(text, /workflow_dispatch:\s*\n\s*inputs:\s*\n\s*city:\s*\n(?:\s+.*\n)*?\s*required: true/);
  const beforeJobs = text.slice(0, text.indexOf('\njobs:'));
  assert.match(beforeJobs, /concurrency:\s*\n\s*group: deploy-\$\{\{ inputs\.city \}\}\s*\n\s*cancel-in-progress: false/);
  for (const body of runBodies(text)) assert.doesNotMatch(body, /\$\{\{\s*inputs\.city\s*\}\}/);
  const select = job(text, 'select');
  assert.match(select, /node scripts\/deploy-config\.mjs --city "\$CITY" --github-output "\$GITHUB_OUTPUT"/);
  assert.match(select, /CITY: \$\{\{ inputs\.city \}\}/);
  const mapData = job(text, 'map-data');
  assert.match(mapData, /needs: select/);
  assert.match(mapData, /city: \$\{\{ needs\.select\.outputs\.city \}\}/);
  const build = job(text, 'build');
  const shared = job(text, 'shared');
  assert.match(shared, /needs: select/);
  assert.match(shared, /name: Shared full suite \(malmo\)/);
  assert.match(shared, /CITY: malmo/);
  assertCityCommand(shared, 'prepare.mjs');
  assert.match(shared, /playwright-core install --with-deps chromium firefox webkit/);
  assert.match(shared, /'test\/\*\.test\.mjs'/);
  assert.match(shared, /TEST_CITY: malmo/);
  assertNoSkips(shared, 'test.log');
  assert.match(build, /CITY: \$\{\{ needs\.select\.outputs\.city \}\}/);
  assert.match(build, /BUILD: \$\{\{ needs\.select\.outputs\.build \}\}/);
  assert.match(build, /ARTIFACT: \$\{\{ needs\.select\.outputs\.artifact \}\}/);
  assertCityCommand(build, 'prepare.mjs');
  assertCityCommand(build, 'build-site.mjs');
  assert.match(build, /playwright-core install --with-deps chromium firefox webkit/);
  assert.match(build, /node --test --test-reporter=tap test\/browsers\.test\.mjs/);
  assert.doesNotMatch(build, /test\/\*\.test\.mjs/);
  assert.match(build, /TEST_CITY: \$\{\{ needs\.select\.outputs\.city \}\}/);
  assertNoSkips(build, 'browser.log');
  assert.match(build, /name: \$\{\{ needs\.select\.outputs\.artifact \}\}/);
  assert.match(build, /path: \$\{\{ needs\.select\.outputs\.build \}\}/);
  const cloudflare = job(text, 'cloudflare');
  assert.match(cloudflare, /environment:\s*\$\{\{ needs\.select\.outputs\.environment \}\}/);
  assert.doesNotMatch(cloudflare, /concurrency:/);
  assert.match(cloudflare, /needs: \[select, shared, build\]/);
  assert.match(cloudflare, /node scripts\/deploy-config\.mjs --city "\$CITY" --expect-config "\$CONFIG" --expect-build "\$BUILD" --require-build/g);
  assert.equal((cloudflare.match(/--require-build/g) ?? []).length, 2);
  assert.match(cloudflare, /wrangler d1 migrations apply DB --remote --config "\$CONFIG"/);
  assert.match(cloudflare, /wrangler deploy --config "\$CONFIG"/);
  assert.match(cloudflare, /name: \$\{\{ needs\.select\.outputs\.artifact \}\}/);
  const pages = job(text, 'pages');
  assert.match(pages, /needs: \[select, shared, build\]/);
  assert.match(pages, /if: needs\.select\.outputs\.city == 'malmo'/);
  const live = job(text, 'live');
  assert.match(live, /if: always\(\).*needs\.cloudflare\.result == 'success'.*needs\.pages\.result == 'success'.*needs\.pages\.result == 'skipped'/);
  assert.match(live, /SITE: \$\{\{ needs\.select\.outputs\.site \}\}/);
  assert.match(live, /API_SITE: \$\{\{ needs\.select\.outputs\.site \}\}/);
  assert.match(live, /BUILD: \$\{\{ needs\.select\.outputs\.build \}\}/);
  assert.match(live, /TEST_CITY: \$\{\{ needs\.select\.outputs\.city \}\}/);
  assert.doesNotMatch(live, /malmoe\.damk\.eu/);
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
