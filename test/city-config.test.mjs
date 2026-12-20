import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext, gameCityConfig, runtimeCityConfig } from '../scripts/lib/city.mts';
import { cityArg } from '../scripts/lib/args.mts';
import { MAX_SCHEDULE_DAYS, bootstrapCityIdentity, validateDisplayString, validateGameCity, validateRuntimeCity, validateScheduleDay } from '../src/app/city.mts';
import { assertQuizCity, quizCity } from '../scripts/lib/quiz.mts';

const valid = {
  id: 'test', productName: 'Testdle', cityName: 'Teststad', domain: 'test.example', repository: 'owner/repo', storageNamespace: 'testdle', locale: 'sv-SE', seedNamespace: 'test', ogImageAlt: 'Teststad från ovan',
  dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
  map: { minZoom: 6, maxZoom: 16, builderCenter: [13, 55.6] },
  features: { handmadeDays: true },
};
const game = ({ id = 'test', productName = 'Testdle', seedNamespace = 'test', dates = valid.dates } = {}) => ({ id, productName, seedNamespace, dates });
const runtime = ({ cityName = valid.cityName, domain = valid.domain, repository = valid.repository, storageNamespace = valid.storageNamespace, ...overrides } = {}) => ({ ...game(overrides), cityName, domain, repository, storageNamespace });

function configured(config) {
  const root = mkdtempSync(join(tmpdir(), 'city-config-'));
  mkdirSync(join(root, 'cities/test'), { recursive: true });
  writeFileSync(join(root, 'cities/test/city.json'), JSON.stringify(config));
  return { load: () => cityContext('test', root), remove: () => rmSync(root, { recursive: true }) };
}

test('Malmö has a validated city profile and current path roots', () => {
  const city = cityContext('malmo');
  assert.deepEqual(city.config, {
    id: 'malmo',
    productName: 'Malmödle',
    cityName: 'Malmö',
    domain: 'malmodle.albinmedoc.se',
    repository: 'albinmedoc/lundodle',
    storageNamespace: 'malmodle',
    locale: 'sv-SE',
    seedNamespace: 'malmo',
    ogImageAlt: 'Turning Torso, vitt mot blått',
    dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
    map: { minZoom: 6, maxZoom: 16, builderCenter: [13, 55.59] },
    features: { handmadeDays: true },
  });
  assert.equal(city.root, resolve('.'));
  assert.equal(city.cityRoot, resolve('cities/malmo'));
  assert.equal(city.build, resolve('build/malmo'));
  assert.equal(city.cache, resolve('.cache/malmo'));
  assert.equal(city.cityPath('learn/core.json'), resolve('cities/malmo/learn/core.json'));
});

test('the game city config contains only validated frozen runtime daily identity and schedule', () => {
  const profile = structuredClone(cityContext('malmo').config);
  const city = gameCityConfig(profile);
  assert.deepEqual(city, {
    id: 'malmo',
    productName: 'Malmödle',
    seedNamespace: 'malmo',
    dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
  });
  assert.ok(Object.isFrozen(city));
  assert.ok(Object.isFrozen(city.dates));
  profile.dates.epoch = '2025-01-01';
  assert.equal(city.dates.epoch, '2026-01-01');
});

test('runtime city validation accepts only the exact game city shape', () => {
  assert.deepEqual(validateGameCity(game()), game());
  assert.deepEqual(validateGameCity(game({ id: 'lund', productName: 'Lundödle', seedNamespace: 'lund' })), game({ id: 'lund', productName: 'Lundödle', seedNamespace: 'lund' }));
  for (const [value, message] of [
    [null, /city must be an object/],
    [[], /city must be an object/],
    [{ ...game(), extra: true }, /unknown field: extra/],
    [{ ...game(), id: undefined }, /id/],
    [{ ...game(), dates: { ...valid.dates, extra: true } }, /dates.extra/],
    [{ ...game(), dates: [] }, /dates must be an object/],
    [{ ...game(), id: 'Test' }, /id/],
    [{ ...game(), seedNamespace: '../test' }, /seedNamespace/],
    [{ ...game(), productName: ' \t' }, /productName/],
    [{ ...game(), dates: { ...valid.dates, launch: '2026-02-30' } }, /dates.launch/],
    [{ ...game(), dates: { epoch: '2026-10-10', launch: '2026-01-01', spaced: '2026-10-21' } }, /date order/],
  ]) assert.throws(() => validateGameCity(value), message);
});

test('quiz runtime city validation includes frozen browser identity', () => {
  const source = runtime({ id: 'lund', productName: 'Lundödle', cityName: 'Lund', seedNamespace: 'lund', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle' });
  const city = validateRuntimeCity(source);
  assert.deepEqual(city, source);
  assert.ok(Object.isFrozen(city));
  assert.ok(Object.isFrozen(city.dates));
  source.domain = 'changed.example';
  assert.equal(city.domain, 'lundodle.se');
  for (const [value, message] of [
    [{ ...runtime(), domain: undefined }, /domain/],
    [{ ...runtime(), repository: 'owner' }, /repository/],
    [{ ...runtime(), storageNamespace: 'Test' }, /storageNamespace/],
    [{ ...runtime(), storageNamespace: '../test' }, /storageNamespace/],
    [{ ...runtime(), surprise: true }, /unknown field: surprise/],
  ]) assert.throws(() => validateRuntimeCity(value), message);
});

test('bootstrap identity reads and validates the rendered root attributes', () => {
  const root = { getAttribute: (name) => ({ 'data-city-id': 'malmo', 'data-storage-namespace': 'malmodle' })[name] ?? null };
  assert.deepEqual(bootstrapCityIdentity(root), { id: 'malmo', storageNamespace: 'malmodle' });
  assert.ok(Object.isFrozen(bootstrapCityIdentity(root)));
  assert.throws(() => bootstrapCityIdentity({ getAttribute: () => null }), /data-city-id/);
  assert.throws(() => bootstrapCityIdentity({ getAttribute: (name) => name === 'data-city-id' ? 'lund' : 'Lundödle' }), /data-storage-namespace/);
});

test('display metadata rejects whitespace edges and invisible control or format characters', () => {
  for (const value of ['Malmödle', 'Malmö', 'Turning Torso, vitt mot blått']) {
    assert.equal(validateDisplayString(value, 'label'), value);
  }
  for (const value of ['', ' \t', ' Malmödle', 'Malmödle ', 'Malmö\0', 'Malmö\u202e', 'Malmö\u200b']) {
    assert.throws(() => validateDisplayString(value, 'label'), /label/);
    assert.throws(() => validateGameCity(game({ productName: value })), /productName/);
  }
});

test('quiz city validation accepts valid metadata and clearly rejects spoofed display metadata', () => {
  assert.deepEqual(quizCity({ city: runtime({ productName: 'Malmödle' }) }), runtime({ productName: 'Malmödle' }));
  assert.throws(() => quizCity({ city: runtime({ productName: 'Malmö\u202e' }) }), /invalid quiz city: productName/);
});

test('selected quiz city comparison is exact and reports the mismatched field', () => {
  const expected = runtime({ id: 'lund', productName: 'Lundödle', cityName: 'Lund', seedNamespace: 'lund', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle' });
  assert.deepEqual(assertQuizCity({ city: structuredClone(expected) }, expected), expected);
  assert.throws(() => assertQuizCity({ city: { ...expected, id: 'malmo' } }, expected), /quiz city id: expected lund, got malmo/);
  assert.throws(() => assertQuizCity({ city: { ...expected, domain: 'wrong.example' } }, expected), /quiz city domain: expected lundodle.se, got wrong.example/);
  assert.throws(() => assertQuizCity({ city: { ...expected, dates: { ...expected.dates, launch: '2026-10-11' } } }, expected), /quiz city dates.launch/);
});

test('serve validates the selected quiz city before normal, fake or trickle startup', () => {
  const root = mkdtempSync(join(tmpdir(), 'serve-city-'));
  try {
    mkdirSync(join(root, 'src/app'), { recursive: true });
    mkdirSync(join(root, 'build/lund/data'), { recursive: true });
    mkdirSync(join(root, 'cities/lund'), { recursive: true });
    mkdirSync(join(root, 'src/worker'), { recursive: true });
    symlinkSync(resolve('src/app/index.template.html'), join(root, 'src/app/index.template.html'));
    symlinkSync(resolve('src/worker/migrations'), join(root, 'src/worker/migrations'));
    const lund = { ...valid, id: 'lund', productName: 'Lundödle', cityName: 'Lund', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle', seedNamespace: 'lund' };
    writeFileSync(join(root, 'cities/lund/city.json'), JSON.stringify(lund));
    writeFileSync(join(root, 'build/lund/data/quiz.json'), JSON.stringify({ city: runtimeCityConfig(cityContext('malmo').config), items: [] }));
    for (const extra of [[], ['--fake', '1'], ['--trickle', '1']]) {
      const run = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'lund', '--city-root', root, '--port', '1', ...extra], {
        cwd: root,
        encoding: 'utf8',
        timeout: 3000,
        killSignal: 'SIGKILL',
      });
      const label = extra[0] ?? 'normal';
      assert.equal(run.error, undefined, `${label} timed out`);
      assert.notEqual(run.status, 0, label);
      assert.match(run.stderr, /quiz city id: expected lund, got malmo/, label);
      assert.doesNotMatch(run.stderr, /EADDRINUSE|TypeError/, label);
    }
    const wrongDomain = { ...runtimeCityConfig(lund), domain: 'wrong.example' };
    writeFileSync(join(root, 'build/lund/data/quiz.json'), JSON.stringify({ city: wrongDomain, items: [] }));
    for (const extra of [[], ['--fake', '1'], ['--trickle', '1']]) {
      const run = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'lund', '--city-root', root, '--port', '1', ...extra], {
        cwd: root,
        encoding: 'utf8',
        timeout: 3000,
        killSignal: 'SIGKILL',
      });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /quiz city domain: expected lundodle.se, got wrong.example/);
      assert.doesNotMatch(run.stderr, /EADDRINUSE|TypeError/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('build-site validates quiz identity before touching an existing output', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-city-'));
  const out = join(root, 'site');
  try {
    mkdirSync(join(root, 'build/lund/data'), { recursive: true });
    mkdirSync(join(root, 'cities/lund'), { recursive: true });
    mkdirSync(out, { recursive: true });
    const lund = { ...valid, id: 'lund', productName: 'Lundödle', cityName: 'Lund', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle', seedNamespace: 'lund' };
    writeFileSync(join(root, 'cities/lund/city.json'), JSON.stringify(lund));
    writeFileSync(join(root, 'build/lund/data/quiz.json'), JSON.stringify({ city: runtimeCityConfig(cityContext('malmo').config), items: [] }));
    writeFileSync(join(out, 'marker'), 'keep');
    const run = spawnSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city', 'lund', '--city-root', root, '--out', out], { cwd: root, encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /quiz city id: expected lund, got malmo/);
    assert.equal(readFileSync(join(out, 'marker'), 'utf8'), 'keep');
    writeFileSync(join(root, 'build/lund/data/quiz.json'), JSON.stringify({ city: { ...runtimeCityConfig(lund), domain: 'wrong.example' }, items: [] }));
    const sameId = spawnSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city', 'lund', '--city-root', root, '--out', out], { cwd: root, encoding: 'utf8' });
    assert.notEqual(sameId.status, 0);
    assert.match(sameId.stderr, /quiz city domain: expected lundodle.se, got wrong.example/);
    assert.equal(readFileSync(join(out, 'marker'), 'utf8'), 'keep');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('runtime city validation returns a frozen defensive deep snapshot', () => {
  const source = game();
  const city = validateGameCity(source);
  assert.ok(Object.isFrozen(city));
  assert.ok(Object.isFrozen(city.dates));
  source.id = 'changed';
  source.dates.epoch = '2025-01-01';
  assert.equal(city.id, 'test');
  assert.equal(city.dates.epoch, '2026-01-01');
  assert.throws(() => { city.dates.epoch = '2025-01-01'; }, TypeError);
});

test('runtime city validation bounds deterministic schedule iteration', () => {
  const far = game({ dates: { epoch: '2000-01-01', launch: '2000-01-02', spaced: '2099-01-01' } });
  assert.throws(() => validateGameCity(far), new RegExp(`${MAX_SCHEDULE_DAYS} days`));
  const city = validateGameCity(game());
  assert.equal(validateScheduleDay(city, '2027-01-01'), '2027-01-01');
  assert.throws(() => validateScheduleDay(city, '2099-01-01'), new RegExp(`${MAX_SCHEDULE_DAYS} days`));
  assert.throws(() => validateScheduleDay(city, '2027-02-30'), /valid YYYY-MM-DD/);
});

test('Malmö bounding box belongs to its profile', () => {
  assert.match(readFileSync('cities/malmo/bbox.json', 'utf8'), /"bbox"/);
});

test('city ids reject unknown profiles and unsafe paths', () => {
  for (const id of ['../lund', 'malmo/lund', 'malmo\\lund', '', '.']) {
    assert.throws(() => cityContext(id), /invalid city id/);
  }
  assert.throws(() => cityContext('uppsala'), /unknown city: uppsala/);
});

test('city paths stay within their intended roots', () => {
  const city = cityContext('malmo');
  for (const relative of ['../secret', 'learn/../../secret', '/tmp/secret', 'C:\\secret']) {
    assert.throws(() => city.path(relative), /unsafe path/);
    assert.throws(() => city.cityPath(relative), /unsafe path/);
  }
  assert.equal(city.cityPath('bbox.json'), resolve('cities/malmo/bbox.json'));
  assert.equal(city.buildPath('data/quiz.json'), resolve('build/malmo/data/quiz.json'));
  assert.equal(city.cachePath('map.pmtiles'), resolve('.cache/malmo/map.pmtiles'));
});

test('city paths reject symlink escapes and allow new outputs', () => {
  const city = configured(valid);
  const outside = mkdtempSync(join(tmpdir(), 'city-outside-'));
  try {
    const context = city.load();
    symlinkSync(outside, join(context.root, 'link'));
    assert.throws(() => context.path('link/secret'), /unsafe path/);
    mkdirSync(join(context.cityRoot, 'learn'), { recursive: true });
    mkdirSync(join(context.cityRoot, 'learn/deeper'), { recursive: true });
    symlinkSync(outside, join(context.cityRoot, 'learn/outside'));
    symlinkSync(context.root, join(context.cityRoot, 'learn/repo'));
    symlinkSync(outside, join(context.cityRoot, 'learn/deeper/outside'));
    assert.throws(() => context.cityPath('learn/outside/secret'), /unsafe path/);
    assert.throws(() => context.cityPath('learn/repo/secret'), /unsafe path/);
    assert.throws(() => context.cityPath('learn/deeper/outside/secret'), /unsafe path/);
    assert.equal(context.cityPath('learn/new/deeper/file'), join(context.cityRoot, 'learn/new/deeper/file'));
    mkdirSync(join(context.root, 'build'), { recursive: true });
    symlinkSync(outside, join(context.root, 'build/test'));
    assert.throws(() => context.buildPath('secret'), /unsafe path|city build root was replaced or removed/);
    mkdirSync(join(context.root, '.cache'), { recursive: true });
    symlinkSync(outside, join(context.root, '.cache/test'));
    assert.throws(() => context.cachePath('secret'), /unsafe path|city cache root was replaced or removed/);
    assert.equal(context.path('new/deeper/file'), join(context.root, 'new/deeper/file'));
  } finally {
    city.remove();
    rmSync(outside, { recursive: true });
  }
});

test('city data paths reject city-root and intermediate symlinks even inside the repository', () => {
  const root = mkdtempSync(join(tmpdir(), 'city-paths-'));
  try {
    mkdirSync(join(root, 'cities/alpha/learn'), { recursive: true });
    mkdirSync(join(root, 'cities/beta/learn'), { recursive: true });
    writeFileSync(join(root, 'cities/alpha/city.json'), JSON.stringify({ ...valid, id: 'alpha' }));
    writeFileSync(join(root, 'cities/beta/city.json'), JSON.stringify({ ...valid, id: 'beta' }));
    mkdirSync(join(root, 'cities/alpha/elsewhere'), { recursive: true });
    writeFileSync(join(root, 'cities/alpha/elsewhere/final.json'), '{}');
    symlinkSync(join(root, 'cities/alpha/elsewhere/final.json'), join(root, 'cities/alpha/learn/final.json'));
    symlinkSync(join(root, 'cities/alpha/elsewhere'), join(root, 'cities/alpha/learn/local'));
    symlinkSync(join(root, 'cities/beta/learn'), join(root, 'cities/alpha/learn/other'));
    const alpha = cityContext('alpha', root);
    assert.throws(() => alpha.cityPath('learn/final.json'), /symlink|unsafe path/);
    assert.throws(() => alpha.cityPath('learn/local/final.json'), /symlink|unsafe path/);
    assert.throws(() => alpha.cityPath('learn/other/file.json'), /unsafe path/);

    rmSync(join(root, 'cities/alpha'), { recursive: true });
    symlinkSync(join(root, 'cities/beta'), join(root, 'cities/alpha'));
    assert.throws(() => cityContext('alpha', root), /unsafe path/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('city profiles reject symlinked directories and files outside the repository', () => {
  for (const target of ['directory', 'file']) {
    const root = mkdtempSync(join(tmpdir(), 'city-config-'));
    const outside = mkdtempSync(join(tmpdir(), 'city-outside-'));
    try {
      mkdirSync(join(root, 'cities'), { recursive: true });
      writeFileSync(join(outside, 'city.json'), JSON.stringify(valid));
      if (target === 'directory') symlinkSync(outside, join(root, 'cities/test'));
      else {
        mkdirSync(join(root, 'cities/test'));
        symlinkSync(join(outside, 'city.json'), join(root, 'cities/test/city.json'));
      }
      assert.throws(() => cityContext('test', root), /unsafe path/);
    } finally {
      rmSync(root, { recursive: true });
      rmSync(outside, { recursive: true });
    }
  }
});

test('city profiles require exactly the documented fields', () => {
  const cases = [
    [{ ...valid, productName: undefined }, /productName/],
    [{ ...valid, ogImageAlt: undefined }, /ogImageAlt/],
    [{ ...valid, surprise: true }, /unknown field: surprise/],
    [{ ...valid, dates: { ...valid.dates, surprise: 'later' } }, /dates.*surprise/],
    [{ ...valid, map: { ...valid.map, surprise: 12 } }, /map.*surprise/],
    [{ ...valid, features: { ...valid.features, surprise: true } }, /features.*surprise/],
  ];
  for (const [config, message] of cases) {
    const city = configured(config);
    try { assert.throws(city.load, message); } finally { city.remove(); }
  }
});

test('city profiles reject unsafe display metadata', () => {
  for (const field of ['cityName', 'ogImageAlt']) {
    for (const value of ['', ' \t', ` ${valid[field]}`, `${valid[field]} `, `${valid[field]}\0`, `${valid[field]}\u202e`, `${valid[field]}\u200b`]) {
      const city = configured({ ...valid, [field]: value });
      try { assert.throws(city.load, new RegExp(field)); } finally { city.remove(); }
    }
  }
});

test('city profiles reject invalid locales, domains and repositories', () => {
  const cases = [
    [{ ...valid, locale: 'sv_SE' }, /locale/],
    [{ ...valid, locale: 'not a locale' }, /locale/],
    [{ ...valid, domain: 'https://test.example' }, /domain/],
    [{ ...valid, domain: 'test.example/path' }, /domain/],
    [{ ...valid, repository: 'owner' }, /repository/],
    [{ ...valid, repository: '../repo' }, /repository/],
    [{ ...valid, repository: 'owner/..' }, /repository/],
    [{ ...valid, repository: 'https://github.com/owner/repo' }, /repository/],
  ];
  for (const [config, message] of cases) {
    const city = configured(config);
    try { assert.throws(city.load, message); } finally { city.remove(); }
  }
});

test('city profiles reject malformed, impossible and unordered dates', () => {
  const cases = [
    [{ ...valid, dates: { ...valid.dates, launch: '2026-1-10' } }, /dates.launch/],
    [{ ...valid, dates: { ...valid.dates, launch: '2026-02-30' } }, /dates.launch/],
    [{ ...valid, dates: { ...valid.dates, launch: '2026-13-01' } }, /dates.launch/],
    [{ ...valid, dates: { epoch: '2026-10-11', launch: '2026-10-10', spaced: '2026-10-21' } }, /date order/],
    [{ ...valid, dates: { epoch: '2026-01-01', launch: '2026-10-21', spaced: '2026-10-10' } }, /date order/],
  ];
  for (const [config, message] of cases) {
    const city = configured(config);
    try { assert.throws(city.load, message); } finally { city.remove(); }
  }
});

test('city profiles reject invalid map zoom ranges', () => {
  const cases = [
    { minZoom: -1, maxZoom: 16 },
    { minZoom: 6.5, maxZoom: 16 },
    { minZoom: 17, maxZoom: 16 },
    { minZoom: 6, maxZoom: 25 },
  ];
  for (const map of cases) {
    const city = configured({ ...valid, map: { ...valid.map, ...map } });
    try { assert.throws(city.load, /map zoom/); } finally { city.remove(); }
  }
});

test('city profiles require a finite in-range builder center pair', () => {
  const cases = [
    [undefined, /map.builderCenter/],
    [null, /longitude-latitude pair/],
    [[13], /longitude-latitude pair/],
    [[13, 55.6, 1], /longitude-latitude pair/],
    [['13', 55.6], /longitude.*finite number/],
    [[13, Number.NaN], /latitude.*finite number/],
    [[-180.01, 55.6], /longitude.*between -180 and 180/],
    [[180.01, 55.6], /longitude.*between -180 and 180/],
    [[13, -90.01], /latitude.*between -90 and 90/],
    [[13, 90.01], /latitude.*between -90 and 90/],
  ];
  for (const [builderCenter, message] of cases) {
    const city = configured({ ...valid, map: { ...valid.map, builderCenter } });
    try { assert.throws(city.load, message); } finally { city.remove(); }
  }
});

test('city arguments default once with a warning and reject explicit bad values', () => {
  const warnings = [];
  assert.equal(cityArg(['--city', 'malmo'], (message) => warnings.push(message)), 'malmo');
  assert.deepEqual(warnings, []);
  assert.equal(cityArg([], (message) => warnings.push(message)), 'malmo');
  assert.equal(cityArg([], (message) => warnings.push(message)), 'malmo');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /deprecated.*--city malmo/i);
  for (const argv of [['--city'], ['--city', '--other'], ['--city', '../lund'], ['--city', 'malmo/lund']]) {
    assert.throws(() => cityArg(argv), /--city/);
  }
});

test('city profile identifiers cannot escape their namespaces and obsolete map filenames are rejected', () => {
  const cases = [
    [{ ...valid, id: 'other' }, /does not match/],
    [{ ...valid, seedNamespace: '../test' }, /seedNamespace/],
    [{ ...valid, map: { ...valid.map, file: 'test.pmtiles' } }, /unknown field: map.file/],
  ];
  for (const [config, message] of cases) {
    const city = configured(config);
    try { assert.throws(city.load, message); } finally { city.remove(); }
  }
});
