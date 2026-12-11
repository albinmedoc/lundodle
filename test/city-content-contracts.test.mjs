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
    ['places/discovery-landmarks.json', {}, 'landmarks must be an array'],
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

test('source contract rejects whitespace-only usable names', () => {
  const { root, context } = fixture();
  try {
    const document = cityModule.readCityJson(context, 'places/places.json');
    writeJson(context, 'places/places.json', { places: [...document.places, { name: '   ', category: 'park' }] });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo places\/places\.json places\[\d+\]\.name must be a non-empty string/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract requires finite bridge coordinates', () => {
  const { root, context } = fixture();
  try {
    const document = cityModule.readCityJson(context, 'learn/bridges.json');
    const [{ lat: _lat, ...bridge }, ...rest] = document.bridges;
    writeJson(context, 'learn/bridges.json', { bridges: [bridge, ...rest] });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/bridges\.json bridges\[0\]\.lat must be a finite number/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects half-coordinate longlist candidates', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'places/longlist.json', {
      categories: { park: { label: 'Park', places: [{ name: 'Halv plats', kind: 'park', lat: 55.6 }] } },
    });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo places\/longlist\.json categories\.park\.places\[0\] must have finite lat and lon together/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract preserves coordinate-less longlist candidates', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'places/longlist.json', {
      categories: { park: { label: 'Park', places: [
        { name: 'Utan koordinater', kind: 'park' },
        { name: 'Utan koordinater', kind: 'garden' },
      ] } },
    });
    assert.doesNotThrow(() => cityModule.assertCitySourceContent(context));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract preserves cross-collection source-name precedence outside membership', () => {
  const { root, context } = fixture();
  try {
    const document = cityModule.readCityJson(context, 'places/places.json');
    writeJson(context, 'places/places.json', {
      places: [...document.places, { name: 'Adelgatan', category: 'park', osm: [] }],
    });
    assert.doesNotThrow(() => cityModule.assertCitySourceContent(context));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects one runtime name in two core sections', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/core.json', {
      core: { areas: ['Stortorget'], streets: [], bridges: [], landmarks: ['Stortorget'] },
    });
    writeJson(context, 'learn/about.json', { areas: { Stortorget: {} } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/core\.json core has duplicate name Stortorget across sections/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects one runtime name in two pending sections', () => {
  const cases = [
    { areas: ['Delad identitet'], streets: ['Delad identitet'], bridges: [], landmarks: [] },
    { areas: ['Delad identitet'], streets: [], bridges: [], landmarks: [{ name: 'Delad identitet', category: 'park' }] },
  ];
  for (const pending of cases) {
    const { root, context } = fixture();
    try {
      writeJson(context, 'learn/pending.json', pending);
      assert.throws(
        () => cityModule.assertCitySourceContent(context),
        /prepare: city malmo learn\/pending\.json pending has duplicate name Delad identitet across sections/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract rejects a core name pending in another section', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/core.json', {
      core: { areas: ['Gamla Staden'], streets: [], bridges: [], landmarks: [] },
    });
    writeJson(context, 'learn/pending.json', {
      areas: [], streets: ['Gamla Staden'], bridges: [], landmarks: [],
    });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/pending\.json streets includes Gamla Staden, which is already in core/,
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
      writeJson(context, 'learn/days.json', { days: {} });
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
    writeJson(context, 'learn/days.json', { days: {} });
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

test('source contract rejects impossible core since dates', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/core.json', {
      core: { areas: [], streets: [], bridges: [], landmarks: ['Stortorget'] },
      since: { '2027-02-30': ['Stortorget'] },
    });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/core\.json since\.2027-02-30 must be a valid YYYY-MM-DD date/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects impossible handmade day dates', () => {
  const { root, context } = fixture();
  try {
    const document = cityModule.readCityJson(context, 'learn/days.json');
    const entry = Object.values(document.days)[0];
    writeJson(context, 'learn/days.json', { days: { '2027-02-30': entry } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/days\.json days\.2027-02-30 must be a valid YYYY-MM-DD date/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract requires the runtime handmade slot count', () => {
  const { root, context } = fixture();
  try {
    const document = cityModule.readCityJson(context, 'learn/days.json');
    const [day, entry] = Object.entries(document.days)[0];
    writeJson(context, 'learn/days.json', { days: { [day]: { ...entry, slots: entry.slots.slice(0, 9) } } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      new RegExp(`prepare: city malmo learn/days\\.json days\\.${day}\\.slots must contain 10 entries`),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects impossible played dates', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/played.json', { days: { '2026-02-30': 'set-id' } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/played\.json days\.2026-02-30 must be a valid YYYY-MM-DD date/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects empty played set IDs', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/played.json', { days: { '2026-10-10': '   ' } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/played\.json days\.2026-10-10 must be a non-empty string/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects blank region names', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/regions.json', { regions: { '   ': ['Gamla Staden'] } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/regions\.json regions has a blank name/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract rejects empty region member arrays', () => {
  const { root, context } = fixture();
  try {
    writeJson(context, 'learn/regions.json', { regions: { Centrum: [] } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      /prepare: city malmo learn\/regions\.json regions\.Centrum must contain at least one member/,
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

test('source contract enforces source-only handmade day semantics', () => {
  const cases = [
    ['question type', (days) => { Object.values(days)[0].slots[0].type = 'unknown'; }, /type unknown is not a question type/],
    ['core membership', (days) => { Object.values(days)[0].slots[0].target = 'Inte i core'; }, /target Inte i core is not in core\.json/],
    ['one target per day', (days) => { Object.values(days)[0].slots[1].target = Object.values(days)[0].slots[0].target; }, /is asked twice/],
  ];
  for (const [label, mutate, problem] of cases) {
    const { root, context } = fixture();
    try {
      const document = cityModule.readCityJson(context, 'learn/days.json');
      mutate(document.days);
      writeJson(context, 'learn/days.json', document);
      assert.throws(() => cityModule.assertCitySourceContent(context), problem, label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract rejects handmade targets before their core since date', () => {
  const { root, context } = fixture();
  try {
    const days = cityModule.readCityJson(context, 'learn/days.json');
    const [day, entry] = Object.entries(days.days)[0];
    const target = entry.slots[0].target;
    const core = cityModule.readCityJson(context, 'learn/core.json');
    writeJson(context, 'learn/core.json', { ...core, since: { '2099-01-01': [target] } });
    assert.throws(
      () => cityModule.assertCitySourceContent(context),
      new RegExp(`learn/days\\.json days\\.${day} target ${target} joins only on 2099-01-01`),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source contract enforces handmade day metadata and cross-day invariants', () => {
  const cases = [
    ['unknown field', (days) => { Object.values(days)[0].extra = true; }, /has an unknown field extra/],
    ['credit name', (days) => { Object.values(days)[0].by = '   '; }, /has no usable name to credit/],
    ['credit title', (days) => { Object.values(days)[0].title = '\u200b'; }, /has no usable title/],
    ['sent number', (days) => { Object.values(days)[0].sent = 0; }, /has no usable number for the day sent in/],
    ['sent uniqueness', (days) => { const entries = Object.values(days); entries[1].sent = entries[0].sent; }, /sent in, which is also played on/],
    ['target-set uniqueness', (days) => {
      const [firstDay, first] = Object.entries(days)[0];
      days['2099-01-01'] = { ...structuredClone(first), sent: null };
      assert.notEqual(firstDay, '2099-01-01');
    }, /asks what .* asks/],
  ];
  for (const [label, mutate, problem] of cases) {
    const { root, context } = fixture();
    try {
      const document = cityModule.readCityJson(context, 'learn/days.json');
      mutate(document.days);
      writeJson(context, 'learn/days.json', document);
      assert.throws(() => cityModule.assertCitySourceContent(context), problem, label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract validates canonical place and pending landmark direct-consumer shapes', () => {
  const cases = [
    ['places/places.json', (document) => { document.places.push({ name: 'Utan OSM-lista', category: 'park' }); }, /places\[\d+\]\.osm must be an array/],
    ['places/places.json', (document) => { document.places.push({ name: 'Fel OSM-id', category: 'park', osm: ['building/1'] }); }, /osm\[0\] must be an OpenStreetMap id/],
    ['places/places.json', (document) => { document.places.push({ name: 'Halv koordinat', category: 'park', osm: [], lat: 55.6 }); }, /must have finite lat and lon together/],
    ['places/places.json', (document) => { document.places.push({ name: 'En gren', category: 'park', osm: [], branches: [{ lat: 55.6, lon: 13 }] }); }, /branches must contain at least 2 entries/],
    ['places/places.json', (document) => { document.places.push({ name: 'Fel gren', category: 'park', osm: [], branches: [{ lat: 55.6, lon: 13 }, { lat: null, lon: 13 }] }); }, /branches\[1\] must have finite lat and lon/],
    ['learn/pending.json', (document) => { document.landmarks.push({ name: 'Halv väntande', category: 'park', lon: 13 }); }, /must have finite lat and lon together/],
    ['learn/pending.json', (document) => { document.landmarks.push({ name: 'Fel väntande OSM', category: 'park', osm: 'node\/1' }); }, /osm must be an array/],
    ['learn/pending.json', (document) => { document.landmarks.push({ name: 'Fel väntande gren', category: 'park', branches: [{ lat: 55.6, lon: 13 }, { lat: 55.7, lon: '13' }] }); }, /branches\[1\] must have finite lat and lon/],
  ];
  for (const [relative, mutate, problem] of cases) {
    const { root, context } = fixture();
    try {
      const document = cityModule.readCityJson(context, relative);
      mutate(document);
      writeJson(context, relative, document);
      assert.throws(() => cityModule.assertCitySourceContent(context), problem, relative);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('source contract preserves coordinate-less places and pending landmarks with optional metadata', () => {
  const { root, context } = fixture();
  try {
    const places = cityModule.readCityJson(context, 'places/places.json');
    places.places.push({ name: 'Formplats', category: 'park', osm: [], district: 'Gamla Staden', editorial: { keep: true } });
    writeJson(context, 'places/places.json', places);
    const pending = cityModule.readCityJson(context, 'learn/pending.json');
    pending.landmarks.push({ name: 'Väntande formplats', category: 'park', note: 'bevaras' });
    writeJson(context, 'learn/pending.json', pending);
    assert.doesNotThrow(() => cityModule.assertCitySourceContent(context));
  } finally {
    rmSync(root, { recursive: true, force: true });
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
