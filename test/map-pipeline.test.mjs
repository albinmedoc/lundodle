import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext } from '../scripts/lib/city.mts';
import { mapAssets } from '../scripts/lib/map-assets.mts';

const fixture = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'map-pipeline-'));
  for (const id of ['alpha', 'beta']) {
    mkdirSync(join(root, 'cities', id, 'learn'), { recursive: true });
    mkdirSync(join(root, 'cities', id, 'places'), { recursive: true });
    writeFileSync(join(root, 'cities', id, 'city.json'), JSON.stringify({
      ...fixture,
      id,
      cityName: id === 'alpha' ? 'Alpha' : 'Beta',
      domain: `${id}.example`,
      repository: `owner/${id}`,
      storageNamespace: `${id}dle`,
      seedNamespace: id,
      map: { ...fixture.map, file: `${id}.pmtiles` },
    }));
    writeFileSync(join(root, 'cities', id, 'bbox.json'), JSON.stringify({ bbox: { west: 1, south: 2, east: 3, north: 4 } }));
    writeFileSync(join(root, 'cities', id, 'learn/bridges.json'), JSON.stringify({ bridges: [] }));
    writeFileSync(join(root, 'cities', id, 'places/places.json'), JSON.stringify({ places: [] }));
  }
  return root;
}

test('map pipeline defaults are neutral and isolated per city context', () => {
  const root = fixtureRoot();
  try {
    const alpha = mapAssets(cityContext('alpha', root));
    const beta = mapAssets(cityContext('beta', root));
    assert.equal(cityContext('malmo').config.map.file, 'map.pmtiles');
    assert.deepEqual(alpha, {
      cityId: 'alpha',
      cityName: 'Alpha',
      bbox: { west: 1, south: 2, east: 3, north: 4 },
      source: '.cache/alpha/sweden-latest.osm.pbf',
      clip: '.cache/alpha/map.osm.pbf',
      planetiler: '.cache/alpha/planetiler.jar',
      map: '.cache/alpha/map.pmtiles',
      districts: 'build/alpha/data/districts.geojson',
      streets: '.cache/alpha/streets.json',
      shapes: '.cache/alpha/shapes.json',
      cache: '.cache/alpha',
      build: 'build/alpha',
    });
    assert.notEqual(alpha.map, beta.map);
    assert.notEqual(alpha.districts, beta.districts);
    assert.ok(Object.values(alpha).every((value) => typeof value !== 'string' || !value.includes('/beta/')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('retained map metadata is relative and revalidated after generated namespace replacement', () => {
  const root = fixtureRoot();
  try {
    const alpha = cityContext('alpha', root);
    const beta = cityContext('beta', root);
    const retained = mapAssets(alpha).map;
    assert.equal(retained, '.cache/alpha/map.pmtiles');
    mkdirSync(alpha.cache, { recursive: true });
    mkdirSync(beta.cache, { recursive: true });
    writeFileSync(beta.cachePath('map.pmtiles'), 'beta');
    rmSync(alpha.cache, { recursive: true });
    symlinkSync(beta.cache, alpha.cache);

    assert.throws(() => alpha.generatedPath(retained), /symlink|unsafe path|replaced or removed/);
    assert.equal(readFileSync(join(root, '.cache/beta/map.pmtiles'), 'utf8'), 'beta');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('generic map production scripts contain no Malmö or legacy generated path defaults', () => {
  for (const file of [
    'scripts/build-basemap.sh',
    'scripts/build-districts.mjs',
    'scripts/build-streets.mjs',
    'scripts/build-shapes.mjs',
    'scripts/fetch-dev-assets.mjs',
    'scripts/lib/dev-assets.mts',
  ]) {
    const text = readFileSync(resolve(file), 'utf8');
    assert.doesNotMatch(text, /cities\/malmo|malmo\.pmtiles|malmo\.osm|data\/cache|build\/data|outside Malmö/, file);
  }
});

test('district publication rejects a generated root replaced after build work', () => {
  const root = fixtureRoot();
  const hostile = mkdtempSync(join(tmpdir(), 'map-builder-hostile-'));
  try {
    const alpha = cityContext('alpha', root);
    mkdirSync(alpha.cache, { recursive: true });
    writeFileSync(alpha.cachePath('map.osm.pbf'), 'pbf');
    mkdirSync(join(hostile, 'bin'));
    const osmium = join(hostile, 'bin/osmium');
    writeFileSync(osmium, `#!/bin/sh\nset -eu\nmode=$1\nout=''\nwhile [ "$#" -gt 0 ]; do if [ "$1" = -o ]; then shift; out=$1; fi; shift; done\n[ -n "$out" ]\nif [ "$mode" = export ]; then\n  printf '%s' '{"features":[]}' > "$out"\n  mkdir -p "$CITY_ROOT/build/beta/data"\n  printf beta > "$CITY_ROOT/build/beta/data/districts.geojson"\n  rm -rf "$CITY_ROOT/build/alpha"\n  ln -s beta "$CITY_ROOT/build/alpha"\nelse\n  printf filtered > "$out"\nfi\n`);
    chmodSync(osmium, 0o755);
    const result = spawnSync(process.execPath, [resolve('scripts/build-districts.mjs'), '--city', 'alpha', '--city-root', root], {
      cwd: hostile,
      env: { ...process.env, PATH: `${join(hostile, 'bin')}:${process.env.PATH}`, CITY_ROOT: root },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /symlink|unsafe path/);
    assert.equal(readFileSync(join(root, 'build/beta/data/districts.geojson'), 'utf8'), 'beta');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
  }
});

function run(command, args, options) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, options);
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolvePromise() : reject(new Error(`${command} exited ${code}: ${stderr}`)));
  });
}

test('parallel basemap builds use only each selected city root from a hostile cwd', async () => {
  const root = fixtureRoot();
  const hostile = mkdtempSync(join(tmpdir(), 'map-hostile-'));
  try {
    const bin = join(hostile, 'bin');
    mkdirSync(bin);
    const tool = (name, body) => {
      const file = join(bin, name);
      writeFileSync(file, `#!/bin/sh\nset -eu\nprintf '%s|%s\\n' "$PWD" "$*" >> "$MAP_LOG"\n${body}\n`);
      chmodSync(file, 0o755);
    };
    tool('curl', `while [ "$#" -gt 0 ]; do if [ "$1" = -o ]; then shift; printf '%s' "$MAP_PAYLOAD" > "$1"; exit 0; fi; shift; done; exit 2`);
    tool('osmium', `out=''; while [ "$#" -gt 0 ]; do if [ "$1" = -o ]; then shift; out=$1; fi; shift; done; [ -n "$out" ]; printf '%s' "$MAP_PAYLOAD" > "$out"`);
    tool('java', `for value in "$@"; do case "$value" in --output=*) out=\${value#--output=} ;; esac; done; [ -n "\${out:-}" ]; printf '%s' "$MAP_PAYLOAD" > "$out"`);
    for (const sentinel of ['data/cache/map.pmtiles', '.cache/gamma/map.pmtiles', 'build/gamma/data/districts.geojson']) {
      mkdirSync(join(hostile, sentinel, '..'), { recursive: true });
      writeFileSync(join(hostile, sentinel), 'hostile');
    }
    const script = resolve('scripts/build-basemap.sh');
    const baseEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, MAP_LOG: join(hostile, 'commands.log') };
    await Promise.all(['alpha', 'beta'].map((id) => run(script, ['--city', id, '--city-root', root], {
      cwd: hostile,
      env: { ...baseEnv, MAP_PAYLOAD: id },
      stdio: ['ignore', 'ignore', 'pipe'],
    })));
    for (const id of ['alpha', 'beta']) {
      const context = cityContext(id, root);
      assert.equal(readFileSync(context.cachePath('map.pmtiles'), 'utf8'), id);
      assert.equal(readFileSync(context.cachePath('map.osm.pbf'), 'utf8'), id);
      assert.equal(readFileSync(context.cachePath('sweden-latest.osm.pbf'), 'utf8'), id);
      assert.equal(readFileSync(context.cachePath('planetiler.jar'), 'utf8'), id);
    }
    for (const line of readFileSync(join(hostile, 'commands.log'), 'utf8').trim().split('\n')) assert.ok(line.startsWith(`${root}|`), line);
    for (const sentinel of ['data/cache/map.pmtiles', '.cache/gamma/map.pmtiles', 'build/gamma/data/districts.geojson']) {
      assert.equal(readFileSync(join(hostile, sentinel), 'utf8'), 'hostile');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
  }
});
