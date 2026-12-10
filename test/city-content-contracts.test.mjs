import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as cityModule from '../scripts/lib/city.mts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'city-content-contracts-'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
  return { root, context: cityModule.cityContext('malmo', root) };
}

function writeJson(context, relative, value) {
  writeFileSync(context.cityPath(relative), `${JSON.stringify(value, null, 2)}\n`);
}

function sentinel(root) {
  const signals = join(root, 'signals');
  mkdirSync(signals);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    globalThis.fetch = () => { appendFileSync(${JSON.stringify(join(signals, 'network'))}, 'fetch'); throw new Error('NETWORK_SENTINEL'); };
    const reject = () => { appendFileSync(${JSON.stringify(join(signals, 'child'))}, 'child'); throw new Error('CHILD_SENTINEL'); };
    childProcess.spawnSync = reject;
    childProcess.execFileSync = reject;
    syncBuiltinESMExports();
  `);
  return { signals, preload };
}

test('source contract rejects a malformed top-level document with a city-scoped diagnostic', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/about.json', []);
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/about\.json must be an object/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract requires every canonical top-level collection', () => {
  const cases = [
    ['learn/core.json', {}, 'core must be an object'],
    ['learn/pending.json', { areas: [], streets: [], bridges: [] }, 'landmarks must be an array'],
    ['learn/about.json', {}, 'areas must be an object'],
    ['learn/streets.json', {}, 'streets must be an array'],
    ['learn/bridges.json', {}, 'bridges must be an array'],
    ['learn/regions.json', {}, 'regions must be an object'],
    ['learn/sources.json', { sources: {} }, 'unlinked must be an array'],
    ['learn/days.json', {}, 'days must be an object'],
    ['learn/played.json', {}, 'days must be an object'],
    ['learn/declined.json', {}, 'declined must be an array'],
    ['places/places.json', {}, 'places must be an array'],
    ['places/longlist.json', {}, 'categories must be an object'],
    ['landmarks/landmarks.json', {}, 'landmarks must be an array'],
  ];
  for (const [relative, value, problem] of cases) {
    const { root, context } = fixture();
    try {
      writeJson(context, relative, value);
      assert.throws(
        () => cityModule.assertCitySourceContent(context),
        new RegExp(`prepare: city malmo ${relative.replace('.', '\\.') } ${problem}`),
        relative,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract rejects duplicate canonical names within a collection', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'places/places.json', {
      places: [
        { name: 'Samma plats', category: 'park' },
        { name: 'Samma plats', category: 'torg', why: 'editorial metadata stays accepted' },
      ],
    });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo places\/places\.json places has duplicate name Samma plats/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects unsupported place and pending landmark categories', () => {
  const cases = [
    ['places/places.json', { places: [{ name: 'Fel plats', category: 'ny-kategori' }] }, 'places\\[0\\]'],
    ['learn/pending.json', { areas: [], streets: [], bridges: [], landmarks: [{ name: 'Fel väntande', category: 'ny-kategori' }] }, 'landmarks\\[0\\]'],
  ];
  for (const [relative, value, field] of cases) {
    const { root, context } = fixture();
    try {
      writeJson(context, relative, value);
      assert.throws(
        () => cityModule.assertCitySourceContent(context),
        new RegExp(`prepare: city malmo ${relative.replace('.', '\\.') } ${field} category ny-kategori is not supported`),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract rejects core names without corresponding source records', () => {
  const cases = [
    ['areas', 'Okänt område'],
    ['streets', 'Okänd gata'],
    ['bridges', 'Okänd bro'],
    ['landmarks', 'Okänd plats'],
  ];
  for (const [section, name] of cases) {
    const { root, context } = fixture();
    try {
      writeJson(context, 'learn/core.json', { core: { areas: [], streets: [], bridges: [], landmarks: [], [section]: [name] } });
      assert.throws(
        () => cityModule.assertCitySourceContent(context),
        new RegExp(`prepare: city malmo learn/core\\.json core\\.${section} references ${name}, which is not in the corresponding source collection`),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract rejects core and pending membership for the same canonical name', () => {
  const cases = [
    ['areas', 'Gamla Staden', 'Gamla Staden'],
    ['streets', 'Adelgatan', 'Adelgatan'],
    ['bridges', 'Skeppsbron', 'Skeppsbron'],
    ['landmarks', 'Stortorget', { name: 'Stortorget', category: 'torg' }],
  ];
  for (const [section, name, pendingEntry] of cases) {
    const { root, context } = fixture();
    try {
      writeJson(context, 'learn/core.json', { core: { areas: [], streets: [], bridges: [], landmarks: [], [section]: [name] } });
      writeJson(context, 'learn/pending.json', { areas: [], streets: [], bridges: [], landmarks: [], [section]: [pendingEntry] });
      assert.throws(
        () => cityModule.assertCitySourceContent(context),
        new RegExp(`prepare: city malmo learn/pending\\.json ${section} includes ${name}, which is already in core`),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract rejects pending landmarks already present in canonical places', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/core.json', { core: { areas: [], streets: [], bridges: [], landmarks: [] } });
    writeJson(context, 'learn/pending.json', { areas: [], streets: [], bridges: [], landmarks: [{ name: 'Stortorget', category: 'torg' }] });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/pending\.json landmarks includes Stortorget, which is already in places\/places\.json/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects dated core names that are not core members', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/core.json', {
      core: { areas: [], streets: [], bridges: [], landmarks: [] },
      since: { '2027-01-01': ['Stortorget'] },
    });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/core\.json since\.2027-01-01 references Stortorget, which is not in core/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects malformed nested source collections before consumers', () => {
  const cases = [
    ['learn/about.json', { areas: { 'Gamla Staden': null } }, 'areas.Gamla Staden must be an object'],
    ['learn/regions.json', { regions: { Fel: {} } }, 'regions.Fel must be an array'],
    ['learn/sources.json', { sources: { Fel: 42 }, unlinked: [] }, 'sources.Fel must be a string'],
    ['learn/days.json', { days: { '2027-01-01': null } }, 'days.2027-01-01 must be an object'],
    ['learn/played.json', { days: { '2026-10-10': 42 } }, 'days.2026-10-10 must be a string'],
    ['learn/declined.json', { declined: ['5'] }, 'declined[0] must be a positive safe integer'],
    ['places/longlist.json', { categories: { park: { label: 'Park', places: [{ name: 'Fel kandidat' }] } } }, 'categories.park.places[0].kind must be a non-empty string'],
  ];
  for (const [relative, value, problem] of cases) {
    const { root, context } = fixture();
    try {
      writeJson(context, relative, value);
      assert.throws(
        () => cityModule.assertCitySourceContent(context),
        new RegExp(`prepare: city malmo ${relative.replace('.', '\\.') } ${problem.replaceAll('.', '\\.').replaceAll('[', '\\[').replaceAll(']', '\\]')}`),
        relative,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('direct prepare and build reject malformed sources before child, network, cache or output work', () => {
  for (const script of ['prepare.mjs', 'build.mjs']) {
    const { root, context } = fixture();
    const { signals, preload } = sentinel(root);
    try {
      writeJson(context, 'learn/about.json', []);
      const run = spawnSync(process.execPath, [
        '--import', pathToFileURL(preload).href,
        resolve('scripts', script),
        '--city', 'malmo',
        '--city-root', root,
      ], { encoding: 'utf8' });
      assert.equal(run.status, 1, `${script}: ${run.stdout}${run.stderr}`);
      assert.equal(run.stdout, '', script);
      assert.equal(run.stderr.trim(), 'prepare: city malmo learn/about.json must be an object', script);
      assert.equal(existsSync(join(signals, 'child')), false, `${script}: child process work occurred`);
      assert.equal(existsSync(join(signals, 'network')), false, `${script}: network work occurred`);
      assert.equal(existsSync(join(root, 'build')), false, `${script}: build work occurred`);
      assert.equal(existsSync(join(root, '.cache')), false, `${script}: cache work occurred`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('validator-bypass mutations reach the child-process sentinel in prepare and build', () => {
  for (const script of ['prepare.mjs', 'build.mjs']) {
    const { root, context } = fixture();
    const { signals, preload } = sentinel(root);
    try {
      for (const directory of ['scripts', 'app', 'types']) cpSync(resolve(directory), join(root, directory), { recursive: true });
      writeJson(context, 'learn/about.json', []);
      const entry = join(root, 'scripts', script);
      const original = readFileSync(entry, 'utf8');
      const mutant = original.replace('assertCityCoreContent(context);', 'void context;');
      assert.notEqual(mutant, original, script);
      writeFileSync(entry, mutant);
      const run = spawnSync(process.execPath, [
        '--import', pathToFileURL(preload).href,
        entry,
        '--city', 'malmo',
        '--city-root', root,
      ], { encoding: 'utf8' });
      assert.notEqual(run.status, 0, script);
      assert.equal(existsSync(join(signals, 'child')), true, `${script}: bypass did not reach child process work`);
      assert.doesNotMatch(run.stderr, /learn\/about\.json must be an object/, script);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
