import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext, gameCityConfig } from '../scripts/lib/city.mts';
import { cityArg } from '../scripts/lib/args.mts';
import { MAX_SCHEDULE_DAYS, validateGameCity, validateScheduleDay } from '../app/city.mts';

const valid = {
  id: 'test', productName: 'Testdle', cityName: 'Teststad', domain: 'test.example', repository: 'owner/repo', locale: 'sv-SE', seedNamespace: 'test', ogImageAlt: 'Teststad från ovan',
  dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
  map: { file: 'test.pmtiles', minZoom: 6, maxZoom: 16 },
  features: { handmadeDays: true },
};
const game = ({ id = 'test', productName = 'Testdle', seedNamespace = 'test', dates = valid.dates } = {}) => ({ id, productName, seedNamespace, dates });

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
    domain: 'malmodle.se',
    repository: 'OskarDamkjaer/malmodle',
    locale: 'sv-SE',
    seedNamespace: 'malmo',
    ogImageAlt: 'Turning Torso, vitt mot blått',
    dates: { epoch: '2026-01-01', launch: '2026-10-10', spaced: '2026-10-21' },
    map: { file: 'malmo.pmtiles', minZoom: 6, maxZoom: 16 },
    features: { handmadeDays: true },
  });
  assert.equal(city.root, resolve('.'));
  assert.equal(city.build, resolve('build'));
  assert.equal(city.cache, resolve('data/cache'));
  assert.equal(city.path('learn/core.json'), resolve('learn/core.json'));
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

test('Malmö keeps the current bounding box alongside its profile', () => {
  assert.equal(readFileSync('cities/malmo/bbox.json', 'utf8'), readFileSync('config/bbox.json', 'utf8'));
});

test('city ids reject unknown profiles and unsafe paths', () => {
  for (const id of ['../lund', 'malmo/lund', 'malmo\\lund', '', '.']) {
    assert.throws(() => cityContext(id), /invalid city id/);
  }
  assert.throws(() => cityContext('lund'), /unknown city: lund/);
});

test('city paths stay within the repository root', () => {
  const city = cityContext('malmo');
  for (const relative of ['../secret', 'learn/../../secret', '/tmp/secret', 'C:\\secret']) {
    assert.throws(() => city.path(relative), /unsafe path/);
  }
  assert.equal(city.path('cities/malmo/bbox.json'), resolve('cities/malmo/bbox.json'));
});

test('city paths reject symlink escapes and allow new outputs', () => {
  const city = configured(valid);
  const outside = mkdtempSync(join(tmpdir(), 'city-outside-'));
  try {
    const context = city.load();
    symlinkSync(outside, join(context.root, 'link'));
    assert.throws(() => context.path('link/secret'), /unsafe path/);
    assert.equal(context.path('new/deeper/file'), join(context.root, 'new/deeper/file'));
  } finally {
    city.remove();
    rmSync(outside, { recursive: true });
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

test('city profile identifiers and map files cannot escape their namespaces', () => {
  const cases = [
    [{ ...valid, id: 'other' }, /does not match/],
    [{ ...valid, seedNamespace: '../test' }, /seedNamespace/],
    [{ ...valid, map: { ...valid.map, file: '../test.pmtiles' } }, /map.file/],
    [{ ...valid, map: { ...valid.map, file: 'maps/test.pmtiles' } }, /map.file/],
  ];
  for (const [config, message] of cases) {
    const city = configured(config);
    try { assert.throws(city.load, message); } finally { city.remove(); }
  }
});
