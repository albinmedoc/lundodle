import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext } from '../scripts/lib/city.mts';
import { mapAssets } from '../scripts/lib/map-assets.mts';
import { mountsFor } from '../scripts/lib/site.mts';

const profile = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));

function rootWith({ map = { minZoom: 7, maxZoom: 17, builderCenter: [13.2, 55.71] }, bbox = {
  name: 'fixture',
  description: 'Map configuration fixture.',
  bbox: { west: 12.8, south: 55.49, east: 13.16, north: 55.66 },
} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'map-config-'));
  mkdirSync(join(root, 'cities/fixture'), { recursive: true });
  mkdirSync(join(root, '.cache/fixture'), { recursive: true });
  writeFileSync(join(root, 'cities/fixture/city.json'), JSON.stringify({
    ...profile,
    id: 'fixture',
    cityName: 'Fixture',
    domain: 'fixture.example',
    repository: 'owner/fixture',
    storageNamespace: 'fixturedle',
    seedNamespace: 'fixture',
    map,
  }));
  writeFileSync(join(root, 'cities/fixture/bbox.json'), JSON.stringify(bbox));
  cpSync(resolve('test/fixtures/city/generated/osm-liberty.json'), join(root, '.cache/fixture/osm-liberty.json'));
  return root;
}

test('city map configuration rejects the obsolete filename and keeps fixed map paths', () => {
  const root = rootWith();
  try {
    const context = cityContext('fixture', root);
    assert.deepEqual(context.config.map, { minZoom: 7, maxZoom: 17, builderCenter: [13.2, 55.71] });
    assert.equal(context.cachePath('map.pmtiles'), join(root, '.cache/fixture/map.pmtiles'));
    assert.equal(mapAssets(context).map, '.cache/fixture/map.pmtiles');
    assert.deepEqual(mountsFor(context).find(({ url }) => url === '/map.pmtiles'), {
      url: '/map.pmtiles',
      file: join(root, '.cache/fixture/map.pmtiles'),
    });

    const stale = JSON.parse(readFileSync(join(root, 'cities/fixture/city.json'), 'utf8'));
    stale.map.file = 'disagrees-with-the-real-path.pmtiles';
    writeFileSync(join(root, 'cities/fixture/city.json'), JSON.stringify(stale));
    assert.throws(() => cityContext('fixture', root), /unknown field: map\.file/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('city profiles preserve the exact Malmö builder center and own the Lund center', () => {
  assert.deepEqual(cityContext('malmo').config.map.builderCenter, [13.0, 55.59]);
  assert.deepEqual(cityContext('lund').config.map.builderCenter, [13.2, 55.71]);
});

test('city map configuration rejects missing or malformed builder centers', () => {
  const cases = [
    [undefined, /missing field: map\.builderCenter/],
    [null, /map\.builderCenter must be a longitude-latitude pair/],
    [[13.2], /map\.builderCenter must be a longitude-latitude pair/],
    [[13.2, 55.71, 12], /map\.builderCenter must be a longitude-latitude pair/],
    [['13.2', 55.71], /map\.builderCenter longitude must be a finite number/],
    [[13.2, Number.POSITIVE_INFINITY], /map\.builderCenter latitude must be a finite number/],
    [[-180.0001, 55.71], /map\.builderCenter longitude must be between -180 and 180/],
    [[13.2, 90.0001], /map\.builderCenter latitude must be between -90 and 90/],
  ];
  for (const [builderCenter, problem] of cases) {
    const root = rootWith();
    try {
      const file = join(root, 'cities/fixture/city.json');
      const city = JSON.parse(readFileSync(file, 'utf8'));
      if (builderCenter === undefined) delete city.map.builderCenter;
      else city.map.builderCenter = builderCenter;
      writeFileSync(file, JSON.stringify(city));
      assert.throws(() => cityContext('fixture', root), problem);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('bbox configuration rejects obsolete zoom fields', () => {
  const root = rootWith({ bbox: {
    name: 'fixture',
    description: 'Map configuration fixture.',
    bbox: { west: 12.8, south: 55.49, east: 13.16, north: 55.66 },
    minzoom: 5,
    maxzoom: 18,
  } });
  try {
    assert.throws(() => mapAssets(cityContext('fixture', root)), /unknown field: bbox\.minzoom/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bbox configuration rejects coordinates outside geographic ranges', () => {
  const cases = [
    ['west', -180.0001, /bbox\.bbox\.west must be between -180 and 180/],
    ['west', 180.0001, /bbox\.bbox\.west must be between -180 and 180/],
    ['east', -180.0001, /bbox\.bbox\.east must be between -180 and 180/],
    ['east', 180.0001, /bbox\.bbox\.east must be between -180 and 180/],
    ['south', -90.0001, /bbox\.bbox\.south must be between -90 and 90/],
    ['south', 90.0001, /bbox\.bbox\.south must be between -90 and 90/],
    ['north', -90.0001, /bbox\.bbox\.north must be between -90 and 90/],
    ['north', 90.0001, /bbox\.bbox\.north must be between -90 and 90/],
  ];
  for (const [field, coordinate, problem] of cases) {
    const bounds = { west: -10, south: -10, east: 10, north: 10, [field]: coordinate };
    const root = rootWith({ bbox: { name: 'fixture', description: 'Map configuration fixture.', bbox: bounds } });
    try {
      assert.throws(() => mapAssets(cityContext('fixture', root)), problem, `${field}=${coordinate}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('bbox configuration accepts exact geographic boundaries when ordered', () => {
  const bbox = { west: -180, south: -90, east: 180, north: 90 };
  const root = rootWith({ bbox: { name: 'fixture', description: 'Map configuration fixture.', bbox } });
  try {
    assert.deepEqual(mapAssets(cityContext('fixture', root)).bbox, bbox);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bbox configuration rejects non-finite coordinates with source paths', () => {
  for (const field of ['west', 'south', 'east', 'north']) {
    const root = rootWith();
    try {
      const file = join(root, 'cities/fixture/bbox.json');
      const document = readFileSync(file, 'utf8').replace(`\"${field}\":12.8`, `\"${field}\":1e400`)
        .replace(`\"${field}\":55.49`, `\"${field}\":1e400`)
        .replace(`\"${field}\":13.16`, `\"${field}\":1e400`)
        .replace(`\"${field}\":55.66`, `\"${field}\":1e400`);
      writeFileSync(file, document);
      assert.throws(
        () => mapAssets(cityContext('fixture', root)),
        new RegExp(`bbox\\.bbox\\.${field} must be a finite number`),
        field,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('bbox configuration rejects unordered longitude and latitude pairs with source paths', () => {
  const cases = [
    [{ west: 10, south: -10, east: 10, north: 10 }, /bbox\.bbox\.west must be less than bbox\.bbox\.east/],
    [{ west: 11, south: -10, east: 10, north: 10 }, /bbox\.bbox\.west must be less than bbox\.bbox\.east/],
    [{ west: -10, south: 10, east: 10, north: 10 }, /bbox\.bbox\.south must be less than bbox\.bbox\.north/],
    [{ west: -10, south: 11, east: 10, north: 10 }, /bbox\.bbox\.south must be less than bbox\.bbox\.north/],
  ];
  for (const [bbox, problem] of cases) {
    const root = rootWith({ bbox: { name: 'fixture', description: 'Map configuration fixture.', bbox } });
    try {
      assert.throws(() => mapAssets(cityContext('fixture', root)), problem);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('style source uses city zooms and the fixed public PMTiles URL', () => {
  const root = rootWith();
  try {
    const out = join(root, 'style');
    const run = spawnSync(process.execPath, [resolve('scripts/build-style.mjs'), '--city', 'fixture', '--city-root', root, '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const style = JSON.parse(readFileSync(join(out, 'style.json'), 'utf8'));
    const source = style.sources.openmaptiles;
    assert.equal(source.minzoom, 7);
    assert.equal(source.maxzoom, 17);
    assert.equal(source.url, 'pmtiles://map.pmtiles');
    assert.deepEqual(style.metadata['lundodle:builder-center'], [13.2, 55.71]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});