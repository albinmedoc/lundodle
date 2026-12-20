import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isMap, parseDocument } from 'yaml';

const workflowDir = '.github/workflows';
const read = (file) => readFileSync(file, 'utf8');
const workflow = (name) => read(`${workflowDir}/${name}.yml`);
const workflows = readdirSync(workflowDir).filter((file) => /\.ya?ml$/.test(file));
const releasedCities = JSON.parse(read('cities/released.json'));

function parseYaml(text, label = 'workflow') {
  const document = parseDocument(text, { uniqueKeys: true });
  assert.equal(document.errors.length, 0, `${label} must be valid YAML: ${document.errors[0]?.message ?? ''}`);
  return { document, value: document.toJS() };
}

function object(value, label) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  return value;
}

function optionalString(value, key, label) {
  if (value[key] !== undefined) assert.equal(typeof value[key], 'string', `${label} ${key} must be a string`);
}

function environment(value, label) {
  if (value === undefined) return undefined;
  const env = object(value, `${label} env`);
  for (const [key, entry] of Object.entries(env)) {
    assert.equal(typeof entry, 'string', `${label} env.${key} must be a string`);
  }
  return env;
}

function validatedStep(value, index) {
  const label = `step ${index + 1}`;
  const step = object(value, label);
  for (const key of ['name', 'uses', 'id', 'run', 'if']) optionalString(step, key, label);
  const env = environment(step.env, label);
  return env === undefined ? step : { ...step, env };
}

function validatedJob(value, name) {
  const label = `${name} job`;
  const parsed = object(value, label);
  for (const key of ['name', 'uses', 'if']) optionalString(parsed, key, label);
  environment(parsed.env, label);
  if (parsed.with !== undefined) object(parsed.with, `${label} with`);
  if (parsed.steps !== undefined) {
    assert.ok(Array.isArray(parsed.steps), 'steps must be an array');
  } else {
    assert.equal(typeof parsed.uses, 'string', `${label} must define steps or reusable-job uses`);
  }
  return parsed;
}

function parsedJobs(text) {
  const { document, value } = parseYaml(text);
  const jobs = object(value.jobs, 'jobs');
  return { document, jobs: Object.fromEntries(Object.entries(jobs).map(([name, valueJob]) => [name, validatedJob(valueJob, name)])) };
}

function job(text, name) {
  const { document, jobs } = parsedJobs(text);
  assert.ok(Object.hasOwn(jobs, name), `missing ${name} job`);
  const jobsNode = document.get('jobs', true);
  assert.ok(isMap(jobsNode), 'jobs must be an object');
  const pair = jobsNode.items.find(({ key }) => key?.value === name);
  assert.ok(pair?.key?.range && pair.value?.range, `missing ${name} job source`);
  const start = text.lastIndexOf('\n', pair.key.range[0] - 1) + 1;
  return text.slice(start, pair.value.range[2] ?? pair.value.range[1]);
}

function runBodies(text) {
  const { jobs } = parsedJobs(text);
  return Object.values(jobs).flatMap((valueJob) => valueJob.steps?.map(validatedStep).flatMap((step) => step.run ?? []) ?? []);
}

function matrixEntries(text) {
  return [...text.matchAll(/- city: ([a-z0-9-]+)\s*\n\s*site: (https:\/\/\S+)\s*\n\s*product: (\S+)/g)]
    .map(([, city, site, product]) => ({ city, site, product }));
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

function parsedJob(text) {
  const { value } = parseYaml(`jobs:\n${text}`, 'job');
  const jobs = object(value.jobs, 'jobs');
  const entries = Object.entries(jobs);
  assert.equal(entries.length, 1, 'expected exactly one job');
  const [name, valueJob] = entries[0];
  return validatedJob(valueJob, name);
}

function assertActiveJob(text, label) {
  assert.equal(parsedJob(text).if, undefined, `${label} job must be active and ungated`);
}

function steps(text) {
  const parsed = parsedJob(text);
  assert.ok(Array.isArray(parsed.steps), 'steps must be an array');
  return parsed.steps.map(validatedStep);
}

function namedStep(text, name) {
  const found = steps(text).filter((step) => step.name === name);
  assert.equal(found.length, 1, `expected exactly one ${name} step`);
  return found[0];
}

function runLines(step) {
  return (step.run ?? '').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}

function executions(text, pattern) {
  return steps(text).flatMap((step) => runLines(step).filter((line) => pattern.test(line)).map((line) => ({ line, step })));
}

function singleExecution(text, pattern, label) {
  const found = executions(text, pattern);
  assert.equal(found.length, 1, `expected exactly one active ${label} execution`);
  return found[0].step;
}

function assertNoSkipsStep(step, log) {
  assert.ok(runLines(step).includes(`if grep '# SKIP' ${log}; then`), `missing active ${log} skip check`);
  assert.ok(runLines(step).includes('exit 1'), `missing active ${log} skip failure`);
}

function assertNonMalmoBrowserGate(text, selector) {
  const condition = `${selector} != 'malmo'`;
  const install = singleExecution(text, /^npx playwright-core install --with-deps chromium firefox webkit$/, 'browser installation');
  const browser = singleExecution(text, /^xvfb-run -a node --test --test-reporter=tap test\/browsers\.test\.mjs \| tee browser\.log$/, 'selected-city browser test');
  assert.equal(install.if, condition, 'browser installation must use the active non-Malmö gate');
  assert.equal(browser.if, condition, 'selected-city browser test must use the active non-Malmö gate');
  assert.equal(browser.env.TEST_CITY, `\${{ ${selector} }}`);
  assertNoSkipsStep(browser, 'browser.log');
  for (const name of ['Build what the tests need', 'Assemble the site']) {
    assert.notEqual(namedStep(text, name).if, condition, `${name} must remain active for Malmö`);
  }
}

function assertSharedMalmoBrowserSuite(text) {
  assertActiveJob(text, 'shared');
  const install = singleExecution(text, /^npx playwright-core install --with-deps chromium firefox webkit$/, 'shared browser installation');
  const full = singleExecution(text, /^xvfb-run -a node --test --test-reporter=tap 'test\/\*\.test\.mjs' \| tee test\.log$/, 'shared full-suite browser test');
  const allSteps = steps(text);
  const fullIndex = allSteps.findIndex((step) => runLines(step).some((line) => /^xvfb-run -a node --test --test-reporter=tap 'test\/\*\.test\.mjs' \| tee test\.log$/.test(line)));
  const checkouts = allSteps.slice(0, fullIndex).filter((step) => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkouts.length, 1, 'shared full suite must have exactly one preceding checkout');
  assert.equal(object(checkouts[0].with, 'shared full-suite checkout with')['fetch-depth'], 0, 'shared full-suite checkout must fetch full history');
  assert.equal(install.if, undefined, 'shared browser installation must be active for Malmö');
  assert.equal(full.if, undefined, 'shared full-suite browser test must be active for Malmö');
  assert.equal(full.env.TEST_CITY, 'malmo');
  assertNoSkipsStep(full, 'test.log');
}

function assertUnconditionalNamedStep(text, name) {
  assert.equal(namedStep(text, name).if, undefined, `${name} must be unconditional`);
}

function assertCheckCityRequiredSteps(text) {
  assertActiveJob(text, 'check city');
  assertNonMalmoBrowserGate(text, 'matrix.city');
  for (const name of ['Build what the tests need', 'Check new dates against main', 'Assemble the site']) {
    assertUnconditionalNamedStep(text, name);
  }
  assert.equal(
    namedStep(text, 'The game is the one main builds').if,
    "!contains(github.event.pull_request.labels.*.name, 'changes the game')",
    'proof step must use exactly the changes-the-game label condition',
  );
}

function assertCandidateBuildRequiredSteps(text) {
  assertActiveJob(text, 'candidate build');
  assertNonMalmoBrowserGate(text, 'inputs.city');
  for (const name of ['Build what the tests need', 'Assemble the site']) assertUnconditionalNamedStep(text, name);
  const uploads = steps(text).filter((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(uploads.length, 1, 'Candidate must upload exactly one city artifact');
  assert.equal(uploads[0].if, undefined, 'candidate upload step must be unconditional');
}

test('selected-city browser gates ignore commented conditions', () => {
  for (const [file, section, selector] of [['check', 'city', 'matrix.city'], ['candidate-city', 'build', 'inputs.city']]) {
    const city = job(workflow(file), section);
    const mutated = city.replace(`if: ${selector} != 'malmo'\n        run: npx playwright-core install`, `# if: ${selector} != 'malmo'\n        run: npx playwright-core install`);
    assert.notEqual(mutated, city);
    assert.throws(() => assertNonMalmoBrowserGate(mutated, selector), /browser installation must use the active non-Malmö gate/);
  }
});

test('selected-city browser gates reject an unconditional false condition', () => {
  for (const [file, section, selector] of [['check', 'city', 'matrix.city'], ['candidate-city', 'build', 'inputs.city']]) {
    const city = job(workflow(file), section);
    const mutated = city.replace(`if: ${selector} != 'malmo'`, `if: false # if: ${selector} != 'malmo'`);
    assert.notEqual(mutated, city);
    assert.throws(() => assertNonMalmoBrowserGate(mutated, selector), /(?:browser installation must use the active non-Malmö gate|if must be a string)/);
  }
});

test('shared browser suites reject duplicate full-suite executions', () => {
  const command = "xvfb-run -a node --test --test-reporter=tap 'test/*.test.mjs' | tee test.log";
  for (const file of ['check', 'candidate']) {
    const shared = job(workflow(file), 'shared');
    const mutated = shared.replace(command, `${command}\n          ${command}`);
    assert.notEqual(mutated, shared);
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /expected exactly one active shared full-suite browser test execution/);
  }
});

test('shared browser suites reject anonymous duplicate full-suite steps', () => {
  const command = "xvfb-run -a node --test --test-reporter=tap 'test/*.test.mjs' | tee test.log";
  for (const file of ['check', 'candidate']) {
    const shared = job(workflow(file), 'shared');
    const mutated = shared.replace('      - name: Test', `      - run: ${command}\n\n      - name: Test`);
    assert.notEqual(mutated, shared);
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /expected exactly one active shared full-suite browser test execution/);
  }
});

test('shared browser suites reject env-first anonymous duplicate full-suite steps', () => {
  const command = "xvfb-run -a node --test --test-reporter=tap 'test/*.test.mjs' | tee test.log";
  for (const file of ['check', 'candidate']) {
    const shared = job(workflow(file), 'shared');
    const duplicate = `      - env:\n          TEST_CITY: malmo\n        run: ${command}\n\n`;
    const mutated = shared.replace('      - name: Test', `${duplicate}      - name: Test`);
    assert.notEqual(mutated, shared);
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /expected exactly one active shared full-suite browser test execution/);
  }
});

for (const [firstKey, firstField] of [
  ['name', 'name: Duplicate'],
  ['uses', 'uses: actions/checkout@example'],
  ['id', 'id: duplicate'],
  ['run', `run: xvfb-run -a node --test --test-reporter=tap 'test/*.test.mjs' | tee test.log`],
  ['if', 'if: always()'],
  ['env', 'env:\n          TEST_CITY: malmo'],
]) {
  test(`shared browser suites count anonymous duplicate steps with ${firstKey} first`, () => {
    const command = "xvfb-run -a node --test --test-reporter=tap 'test/*.test.mjs' | tee test.log";
    for (const file of ['check', 'candidate']) {
      const shared = job(workflow(file), 'shared');
      const run = firstKey === 'run' ? '' : `\n        run: ${command}`;
      const duplicate = `      - ${firstField}${run}\n\n`;
      const mutated = shared.replace('      - name: Test', `${duplicate}      - name: Test`);
      assert.notEqual(mutated, shared);
      assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /expected exactly one active shared full-suite browser test execution/);
    }
  });
}

test('workflow step parsing fails closed on malformed semantic fields', () => {
  for (const [source, message] of [
    ['  sample:\n    steps: disabled\n', /steps must be an array/],
    ['  sample:\n    steps:\n      - name: false\n', /name must be a string/],
    ['  sample:\n    steps:\n      - uses: false\n', /uses must be a string/],
    ['  sample:\n    steps:\n      - id: false\n', /id must be a string/],
    ['  sample:\n    steps:\n      - run: false\n', /run must be a string/],
    ['  sample:\n    steps:\n      - if: false\n        run: echo ok\n', /if must be a string/],
    ['  sample:\n    steps:\n      - env: disabled\n        run: echo ok\n', /env must be an object/],
    ['  sample:\n    uses: false\n', /uses must be a string/],
    ['  sample:\n    uses: .\/.github\/workflows\/sample.yml\n    with: disabled\n', /with must be an object/],
    ['  sample:\n    steps:\n      - run: echo one\n        run: echo two\n', /must be valid YAML/],
    ['  sample:\n    steps:\n      - run: [\n', /must be valid YAML/],
  ]) assert.throws(() => steps(source), message);
});

test('required named steps must be present exactly once', () => {
  const city = job(workflow('check'), 'city');
  const name = 'Build what the tests need';
  const missing = city.replace(`      - name: ${name}\n`, '      - name: Different build step\n');
  assert.notEqual(missing, city);
  assert.throws(() => assertCheckCityRequiredSteps(missing), new RegExp(`expected exactly one ${name} step`));

  const marker = `      - name: ${name}\n        run: node scripts/prepare.mjs --city "$CITY"\n`;
  const duplicate = city.replace(marker, `${marker}\n${marker}`);
  assert.notEqual(duplicate, city);
  assert.throws(() => assertCheckCityRequiredSteps(duplicate), new RegExp(`expected exactly one ${name} step`));
});

for (const indicator of ['>', '>-', '>+']) {
  test(`shared browser suites reject anonymous duplicate ${indicator} folded full-suite steps`, () => {
    const folded = [
      `      - run: ${indicator}`,
      '          xvfb-run -a node --test',
      "          --test-reporter=tap 'test/*.test.mjs'",
      '          | tee test.log',
      '',
    ].join('\n');
    for (const file of ['check', 'candidate']) {
      const shared = job(workflow(file), 'shared');
      const mutated = shared.replace('      - name: Test', `${folded}      - name: Test`);
      assert.notEqual(mutated, shared);
      assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /expected exactly one active shared full-suite browser test execution/);
    }
  });
}

test('selected-city browser gates reject an anonymous folded duplicate browser command', () => {
  const folded = [
    '      - run: >',
    '          xvfb-run -a node --test --test-reporter=tap',
    '          test/browsers.test.mjs | tee browser.log',
    '',
  ].join('\n');
  for (const [file, section, selector] of [['check', 'city', 'matrix.city'], ['candidate-city', 'build', 'inputs.city']]) {
    const city = job(workflow(file), section);
    const mutated = city.replace('      - name: Test', `${folded}      - name: Test`);
    assert.notEqual(mutated, city);
    assert.throws(() => assertNonMalmoBrowserGate(mutated, selector), /expected exactly one active selected-city browser test execution/);
  }
});

test('required workflow jobs reject job-level disabling conditions', () => {
  for (const file of ['check', 'candidate']) {
    const shared = job(workflow(file), 'shared');
    const mutated = shared.replace('  shared:\n', '  shared:\n    if: false\n');
    assert.notEqual(mutated, shared);
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /shared job if must be a string/);
  }

  const checkCity = job(workflow('check'), 'city');
  const disabledCity = checkCity.replace('  city:\n', '  city:\n    if: false\n');
  assert.notEqual(disabledCity, checkCity);
  assert.throws(() => assertCheckCityRequiredSteps(disabledCity), /city job if must be a string/);

  const candidateBuild = job(workflow('candidate-city'), 'build');
  const disabledBuild = candidateBuild.replace('  build:\n', '  build:\n    if: false\n');
  assert.notEqual(disabledBuild, candidateBuild);
  assert.throws(() => assertCandidateBuildRequiredSteps(disabledBuild), /build job if must be a string/);

  const candidateCity = job(workflow('candidate'), 'city');
  const disabledCandidateCity = candidateCity.replace('  city:\n', '  city:\n    if: false\n');
  assert.notEqual(disabledCandidateCity, candidateCity);
  assert.throws(() => assertActiveJob(disabledCandidateCity, 'candidate caller city'), /city job if must be a string/);
});

test('check city required steps reject disabling conditions', () => {
  const city = job(workflow('check'), 'city');
  for (const name of ['Build what the tests need', 'Check new dates against main', 'Assemble the site']) {
    const mutated = city.replace(`      - name: ${name}\n`, `      - name: ${name}\n        if: false\n`);
    assert.notEqual(mutated, city);
    assert.throws(() => assertCheckCityRequiredSteps(mutated), /if must be a string/);
  }

  const proof = city.replace(
    `if: "!contains(github.event.pull_request.labels.*.name, 'changes the game')"`,
    `if: false # !contains(github.event.pull_request.labels.*.name, 'changes the game')`,
  );
  assert.notEqual(proof, city);
  assert.throws(() => assertCheckCityRequiredSteps(proof), /if must be a string/);
});

test('candidate build required steps reject disabling conditions', () => {
  const build = job(workflow('candidate-city'), 'build');
  for (const [marker, message] of [
    ['      - name: Build what the tests need\n', /if must be a string/],
    ['      - name: Assemble the site\n', /if must be a string/],
    ['      - uses: actions/upload-artifact@', /if must be a string/],
  ]) {
    const mutated = marker.includes('uses:')
      ? build.replace(marker, `      - if: false\n        uses: actions/upload-artifact@`)
      : build.replace(marker, `${marker}        if: false\n`);
    assert.notEqual(mutated, build);
    assert.throws(() => assertCandidateBuildRequiredSteps(mutated), message);
  }
});

test('shared browser suites reject a disabled full-suite execution', () => {
  for (const file of ['check', 'candidate']) {
    const shared = job(workflow(file), 'shared');
    const mutated = shared.replace('- name: Test\n        shell:', '- name: Test\n        if: false\n        shell:');
    assert.notEqual(mutated, shared);
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /if must be a string/);
  }
});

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
  assertSharedMalmoBrowserSuite(shared);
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
  assertCheckCityRequiredSteps(city);
});

test('Candidate isolates map and build work inside each reusable city invocation', () => {
  const caller = workflow('candidate');
  const cityCall = job(caller, 'city');
  const shared = job(caller, 'shared');
  assertDiscovery(caller);
  assert.match(cityCall, /needs: discover/);
  assert.match(cityCall, /matrix:\s*\n\s*city: \$\{\{ fromJSON\(needs\.discover\.outputs\.cities\) \}\}/);
  const cityCallData = parsedJob(cityCall);
  assert.equal(cityCallData.uses, './.github/workflows/candidate-city.yml');
  assert.equal(cityCallData.with.city, '${{ matrix.city }}');
  assert.doesNotMatch(cityCall, /needs:.*shared/);
  assertActiveJob(cityCall, 'candidate caller city');
  assert.match(shared, /name: Shared full suite \(malmo\)/);
  assert.match(shared, /CITY: malmo/);
  assertCityCommand(shared, 'prepare.mjs');
  assertSharedMalmoBrowserSuite(shared);

  const reusable = workflow('candidate-city');
  assert.match(reusable, /workflow_call:\s*\n\s*inputs:\s*\n\s*city:\s*\n(?:\s+.*\n)*?\s*required: true/);
  const mapData = job(reusable, 'map-data');
  const build = job(reusable, 'build');
  const mapDataJob = parsedJob(mapData);
  assert.equal(mapDataJob.uses, './.github/workflows/map-data.yml');
  assert.equal(mapDataJob.with.city, '${{ inputs.city }}');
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
  assertCandidateBuildRequiredSteps(build);
  assert.match(build, /name: site-\$\{\{ inputs\.city \}\}-\$\{\{ github\.sha \}\}/);
  assert.match(build, /path: build\/\$\{\{ inputs\.city \}\}\/site/);
});

test('Watch uses env-safe selected-city commands', () => {
  const text = workflow('watch');
  const expected = [
    { city: 'malmo', site: 'https://malmodle.albinmedoc.se', product: 'Malmödle' },
    { city: 'lund', site: 'https://lundodle.albinmedoc.se', product: 'Lundodle' },
  ];
  for (const name of ['live', 'released', 'ahead']) {
    const section = job(text, name);
    const entries = matrixEntries(section);
    assert.deepEqual(entries.map(({ city }) => city).sort(), [...releasedCities].sort(), `${name} matrix must match released cities`);
    assert.deepEqual(entries, expected);
    for (const { site } of entries) assert.match(site, /^https:\/\//);
  }
  const live = job(text, 'live');
  const released = job(text, 'released');
  const ahead = job(text, 'ahead');
  assert.match(live, /PRODUCT: \$\{\{ matrix\.product \}\}/);
  assert.match(live, /grep -Fq -- "\$PRODUCT"/);
  assert.doesNotMatch(live, /grep[^\n]*Malmödle/);
  assert.match(released, /CITY: \$\{\{ matrix\.city \}\}/);
  assert.match(ahead, /CITY: \$\{\{ matrix\.city \}\}/);
  assertCityCommand(released, 'prepare.mjs');
  assertCityCommand(released, 'check-live.mjs');
  assertCityCommand(ahead, 'prepare.mjs');
  assert.match(ahead, /TEST_CITY: \$\{\{ matrix\.city \}\}/);
});

test('every reusable map-data caller passes a city across yml and yaml', () => {
  const callers = workflows.filter((file) => Object.values(parsedJobs(read(`${workflowDir}/${file}`)).jobs)
    .some((valueJob) => valueJob.uses === './.github/workflows/map-data.yml'));
  assert.deepEqual(callers.sort(), ['candidate-city.yml', 'deploy.yml']);
  for (const file of callers) {
    const calls = Object.values(parsedJobs(read(`${workflowDir}/${file}`)).jobs)
      .filter((valueJob) => valueJob.uses === './.github/workflows/map-data.yml');
    for (const call of calls) {
      assert.match(call.with.city, /^\$\{\{ (?:needs\.select\.outputs\.city|inputs\.city) \}\}$/, file);
    }
  }
});

test('production Wrangler configs are city-owned, exact and cross-city isolated', () => {
  assert.equal(existsSync('wrangler.jsonc'), false);
  const expected = {
    malmo: { name: 'malmodle', databaseName: 'malmodle', databaseId: '82621953-5e8d-4b41-8059-e2b5995bf61c', bucket: 'malmodle', domain: 'malmodle.albinmedoc.se', live: 'https://data.malmodle.albinmedoc.se' },
    lund: { name: 'lundodle', databaseName: 'lundodle', databaseId: 'e0c04094-86d2-4725-a6cf-94a444db1e7e', bucket: 'lundodle', domain: 'lundodle.albinmedoc.se', live: 'https://data.lundodle.albinmedoc.se' },
  };
  const identities = [];
  for (const [city, wanted] of Object.entries(expected)) {
    const config = JSON.parse(read(`cities/${city}/wrangler.jsonc`));
    assert.equal(config.name, wanted.name); assert.equal(config.main, '../../src/worker/index.mts'); assert.equal(config.compatibility_date, '2026-09-01');
    assert.deepEqual(config.assets, { directory: `../../build/${city}/site`, binding: 'ASSETS', run_worker_first: ['/api/*'] });
    assert.deepEqual(config.d1_databases, [{ binding: 'DB', database_name: wanted.databaseName, database_id: wanted.databaseId, migrations_dir: '../../src/worker/migrations' }]);
    assert.deepEqual(config.r2_buckets, [{ binding: 'LIVE', bucket_name: wanted.bucket }]); assert.deepEqual(config.vars, { LIVE_URL: wanted.live });
    assert.deepEqual(config.observability, { enabled: true }); assert.deepEqual(config.triggers, { crons: ['* * * * *'] });
    assert.deepEqual(config.routes, [{ pattern: wanted.domain, custom_domain: true }]);
    identities.push([config.name, config.d1_databases[0].database_id, config.r2_buckets[0].bucket_name, config.routes[0].pattern]);
  }
  for (let field = 0; field < identities[0].length; field += 1) assert.equal(new Set(identities.map((identity) => identity[field])).size, identities.length);
});

test('Deploy requires validated city selection and isolates every mutable target', () => {
  assert.equal(existsSync('docs/CNAME'), false);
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
  assertSharedMalmoBrowserSuite(shared);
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
  assert.doesNotMatch(text, /configure-pages|upload-pages-artifact|deploy-pages|github-pages|\npages:/);
  const live = job(text, 'live');
  assert.match(live, /needs: \[select, build, cloudflare\]/);
  assert.match(live, /if: needs\.cloudflare\.result == 'success'/);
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
