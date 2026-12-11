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

function scalar(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) return trimmed.slice(1, -1);
  return trimmed;
}

function jobMetadata(text) {
  const lines = text.split('\n');
  const jobIndent = lines[0].search(/\S/);
  const metadata = {};
  for (const line of lines.slice(1)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const field = line.match(/^(\s*)([a-z][a-z0-9-]*):\s*(.*)$/);
    if (field?.[1].length === jobIndent + 2) metadata[field[2]] = scalar(field[3]);
  }
  return metadata;
}

function assertActiveJob(text, label) {
  assert.equal(jobMetadata(text).if, undefined, `${label} job must be active and ungated`);
}

function foldedRunBody(lines) {
  return lines.reduce((body, line) => {
    const text = line.trim();
    if (text === '') return `${body}\n`;
    return body === '' || body.endsWith('\n') ? `${body}${text}` : `${body} ${text}`;
  }, '');
}

function parseStep(lines, start, end, indent) {
  const step = { env: {} };
  for (let index = start; index < end; index++) {
    const line = lines[index];
    if (line.trimStart().startsWith('#')) continue;
    const firstItem = index === start ? line.match(/^\s*-\s*(.*)$/) : undefined;
    const firstField = firstItem?.[1].match(/^(name|if|run|uses|shell|env|id):\s*(.*)$/);
    const field = firstField ?? line.match(/^(\s*)(name|if|run|uses|shell|env|id):\s*(.*)$/);
    if (!field) continue;
    const key = firstField ? field[1] : field[2];
    const value = firstField ? field[2] : field[3];
    const fieldIndent = firstField ? indent : field[1].length;
    if (!firstField && fieldIndent !== indent + 2) continue;
    const runBlock = key === 'run' ? value.match(/^([|>])[-+]?$/) : undefined;
    if (runBlock) {
      const body = [];
      while (index + 1 < end && (lines[index + 1].trim() === '' || lines[index + 1].search(/\S/) > fieldIndent)) {
        const bodyLine = lines[++index];
        body.push(bodyLine.slice(Math.min(bodyLine.length, fieldIndent + 2)));
      }
      step.run = runBlock[1] === '>' ? foldedRunBody(body) : body.join('\n');
    } else if (key === 'env') {
      while (index + 1 < end && (lines[index + 1].trim() === '' || lines[index + 1].search(/\S/) > fieldIndent)) {
        const envLine = lines[++index];
        if (envLine.trimStart().startsWith('#')) continue;
        const env = envLine.match(/^\s*([A-Z][A-Z0-9_]*):\s*(.*)$/);
        if (env) step.env[env[1]] = scalar(env[2]);
      }
    } else step[key] = scalar(value);
  }
  return step;
}

function steps(text) {
  const lines = text.split('\n');
  const section = lines.findIndex((line) => /^\s*steps:\s*$/.test(line));
  assert.notEqual(section, -1, 'missing steps');
  const sectionIndent = lines[section].search(/\S/);
  const starts = [];
  let stepIndent;
  for (let index = section + 1; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const lineIndent = line.search(/\S/);
    if (lineIndent <= sectionIndent) break;
    const item = line.match(/^(\s*)-\s*(?:.*)$/);
    if (!item) continue;
    stepIndent ??= item[1].length;
    if (item[1].length === stepIndent) starts.push(index);
  }
  return starts.map((start, index) => parseStep(lines, start, starts[index + 1] ?? lines.length, stepIndent));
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
    assert.throws(() => assertNonMalmoBrowserGate(mutated, selector), /browser installation must use the active non-Malmö gate/);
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
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /shared job must be active and ungated/);
  }

  const checkCity = job(workflow('check'), 'city');
  const disabledCity = checkCity.replace('  city:\n', '  city:\n    if: false\n');
  assert.notEqual(disabledCity, checkCity);
  assert.throws(() => assertCheckCityRequiredSteps(disabledCity), /check city job must be active and ungated/);

  const candidateBuild = job(workflow('candidate-city'), 'build');
  const disabledBuild = candidateBuild.replace('  build:\n', '  build:\n    if: false\n');
  assert.notEqual(disabledBuild, candidateBuild);
  assert.throws(() => assertCandidateBuildRequiredSteps(disabledBuild), /candidate build job must be active and ungated/);

  const candidateCity = job(workflow('candidate'), 'city');
  const disabledCandidateCity = candidateCity.replace('  city:\n', '  city:\n    if: false\n');
  assert.notEqual(disabledCandidateCity, candidateCity);
  assert.throws(() => assertActiveJob(disabledCandidateCity, 'candidate caller city'), /candidate caller city job must be active and ungated/);
});

test('check city required steps reject disabling conditions', () => {
  const city = job(workflow('check'), 'city');
  for (const name of ['Build what the tests need', 'Check new dates against main', 'Assemble the site']) {
    const mutated = city.replace(`      - name: ${name}\n`, `      - name: ${name}\n        if: false\n`);
    assert.notEqual(mutated, city);
    assert.throws(() => assertCheckCityRequiredSteps(mutated), new RegExp(`${name} must be unconditional`));
  }

  const proof = city.replace(
    `if: "!contains(github.event.pull_request.labels.*.name, 'changes the game')"`,
    `if: false # !contains(github.event.pull_request.labels.*.name, 'changes the game')`,
  );
  assert.notEqual(proof, city);
  assert.throws(() => assertCheckCityRequiredSteps(proof), /proof step must use exactly the changes-the-game label condition/);
});

test('candidate build required steps reject disabling conditions', () => {
  const build = job(workflow('candidate-city'), 'build');
  for (const [marker, message] of [
    ['      - name: Build what the tests need\n', /Build what the tests need must be unconditional/],
    ['      - name: Assemble the site\n', /Assemble the site must be unconditional/],
    ['      - uses: actions/upload-artifact@', /candidate upload step must be unconditional/],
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
    assert.throws(() => assertSharedMalmoBrowserSuite(mutated), /shared full-suite browser test must be active for Malmö/);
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
  assert.match(cityCall, /uses: \.\/\.github\/workflows\/candidate-city\.yml/);
  assert.match(cityCall, /with:\s*\n\s*city: \$\{\{ matrix\.city \}\}/);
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
  assertCandidateBuildRequiredSteps(build);
  assert.match(build, /name: site-\$\{\{ inputs\.city \}\}-\$\{\{ github\.sha \}\}/);
  assert.match(build, /path: build\/\$\{\{ inputs\.city \}\}\/site/);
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
