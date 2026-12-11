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

function rootWith({ map = { minZoom: 7, maxZoom: 17 }, bbox = {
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
    assert.deepEqual(context.config.map, { minZoom: 7, maxZoom: 17 });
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

test('style source uses city zooms and the fixed public PMTiles URL', () => {
  const root = rootWith();
  try {
    const out = join(root, 'style');
    const run = spawnSync(process.execPath, [resolve('scripts/build-style.mjs'), '--city', 'fixture', '--city-root', root, '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const source = JSON.parse(readFileSync(join(out, 'style.json'), 'utf8')).sources.openmaptiles;
    assert.equal(source.minzoom, 7);
    assert.equal(source.maxzoom, 17);
    assert.equal(source.url, 'pmtiles://map.pmtiles');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});