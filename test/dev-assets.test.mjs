import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { PIPELINE, PROSE, devAssetPaths, devAssetsArchiveName, devAssetsTag, read, sources } from '../scripts/lib/dev-assets.mts';
import { cityContext } from '../scripts/lib/city.mts';

const VALID_FILES = ['build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json'];

function validDevAsset(relative, generation = 'valid') {
  if (relative.endsWith('districts.geojson')) return JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { name: generation }, geometry: { type: 'Polygon', coordinates: [[[13, 55], [13.1, 55], [13.1, 55.1], [13, 55]]] } }],
  });
  if (relative.endsWith('streets.json')) return JSON.stringify([{ name: generation, point: [13, 55], rank: 1 }]);
  if (relative.endsWith('shapes.json')) return JSON.stringify({ shapes: { [`place:${generation}`]: { type: 'Point', coordinates: [13, 55] } }, streets: { [`place:${generation}`]: generation } });
  const header = Buffer.alloc(128);
  header.write('PMTiles', 0);
  header[7] = 3;
  header.writeBigUInt64LE(127n, 8);
  header.writeBigUInt64LE(1n, 16);
  for (const offset of [24, 40, 56]) header.writeBigUInt64LE(128n, offset);
  header[96] = 1;
  header[97] = 1;
  header[98] = 1;
  header[99] = 1;
  return header;
}

test('the map data release covers every step of the workflow that builds it', () => {
  const workflow = readFileSync('.github/workflows/map-data.yml', 'utf8');
  const steps = workflow.slice(workflow.indexOf('Build the map data'), workflow.indexOf('Publish the map data'));
  const run = [...steps.matchAll(/scripts\/[\w-]+\.(?:mjs|sh)/g)].map(([path]) => path).filter((p) => p !== 'scripts/build-quiz.mjs');
  assert.deepEqual([...new Set(run)].sort(), [...PIPELINE].sort());
  assert.match(steps, /scripts\/build-quiz\.mjs --city "\$city"/);
  assert.doesNotMatch(steps, /data\/cache|malmo\.pmtiles|--pmtiles/);
});

test('the map data release is named after what the pipeline reads', () => {
  const context = cityContext('malmo');
  const read = sources(context);
  for (const file of [...PIPELINE, 'scripts/map-context.mjs', 'scripts/lib/map-assets.mts', 'cities/malmo/places/places.json', 'cities/malmo/learn/bridges.json', 'cities/malmo/landmarks/landmarks.json', 'cities/malmo/bbox.json', 'app/geo.mjs', 'scripts/lib/geo.mjs']) {
    assert.ok(read.includes(file), file);
  }
  assert.ok(!read.some((file) => /^(data|build)\//.test(file)));
  assert.match(devAssetsTag(context), /^dev-assets-malmo-[0-9a-f]{12}$/);
  assert.equal(devAssetsArchiveName(context), 'dev-assets-malmo.tar.gz');
  assert.deepEqual(devAssetPaths(context), [
    'build/malmo/data/districts.geojson',
    '.cache/malmo/map.pmtiles',
    '.cache/malmo/streets.json',
    '.cache/malmo/shapes.json',
  ]);
});

test('a new description or link leaves the map data release as it is, and a new shape does not', () => {
  const place = { name: 'Kaféet', osm: ['node/1'], lat: 55.6, lon: 13, description: 'Ett kafé.', source: 'https://example.org', verified: true, why: 'Known.' };
  const doc = (p) => JSON.stringify({ places: [p] }, null, 1);
  assert.equal(read('places.json', doc({ ...place, description: 'Ett annat kafé.', source: null, verified: false, why: '' })), read('places.json', doc(place)));
  assert.notEqual(read('places.json', doc({ ...place, osm: ['node/2'] })), read('places.json', doc(place)));
  assert.notEqual(read('places.json', doc({ ...place, lat: 55.7 })), read('places.json', doc(place)));
  assert.equal(read('build.mjs', 'const description = 1;'), 'const description = 1;');
  for (const script of PIPELINE.filter((p) => p.endsWith('.mjs'))) {
    const text = readFileSync(script, 'utf8');
    for (const field of PROSE) assert.doesNotMatch(text, new RegExp(`\\b${field}\\b`), `${script} reads ${field}`);
  }
});

test('the fetch and the workflow use the same release name', () => {
  assert.match(readFileSync('scripts/fetch-dev-assets.mjs', 'utf8'), /const TAG = devAssetsTag\(context\);/);
  const workflow = readFileSync('.github/workflows/map-data.yml', 'utf8');
  assert.match(workflow, /city:\s*\n\s*description:/);
  assert.match(workflow, /required: true/);
  assert.match(workflow, /devAssetsTag\(c\.cityContext\(process\.env\.CITY\)\)/);
  assert.match(workflow, /group: map-data-\$\{\{ inputs\.city \}\}/);
  assert.doesNotMatch(workflow, /cityContext\('malmo'\)|--city malmo|data\/cache\/malmo/);
});

test('archive creation rejects a symlinked generated asset', () => {
  const external = mkdtempSync(join(tmpdir(), 'dev-assets-archive-'));
  const output = join(external, 'archive.tar.gz');
  const files = ['build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json'];
  try {
    for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
    for (const file of files) {
      mkdirSync(join(external, file, '..'), { recursive: true });
      writeFileSync(join(external, file), file);
    }
    mkdirSync(join(external, '.cache/other'), { recursive: true });
    writeFileSync(join(external, '.cache/other/map.pmtiles'), 'other');
    rmSync(join(external, '.cache/malmo/map.pmtiles'));
    symlinkSync(join(external, '.cache/other/map.pmtiles'), join(external, '.cache/malmo/map.pmtiles'));
    const result = spawnSync(process.execPath, [join(process.cwd(), 'scripts/archive-dev-assets.mjs'), '--city', 'malmo', '--city-root', external, '--out', output], { encoding: 'utf8' });
    assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /symlink|unsafe path/);
    assert.equal(existsSync(output), false);
    assert.equal(readFileSync(join(external, '.cache/other/map.pmtiles'), 'utf8'), 'other');
  } finally {
    rmSync(external, { recursive: true, force: true });
  }
});

test('an unquoted path in a pipeline script counts as an input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-assets-'));
  mkdirSync(join(dir, 'scripts/lib'), { recursive: true });
  mkdirSync(join(dir, 'config'));
  mkdirSync(join(dir, 'cities/malmo/learn'), { recursive: true });
  mkdirSync(join(dir, 'cities/malmo/places'), { recursive: true });
  mkdirSync(join(dir, 'cities/malmo/landmarks'), { recursive: true });
  for (const file of ['scripts/build-districts.mjs', 'scripts/build-streets.mjs', 'scripts/build-shapes.mjs', 'scripts/map-context.mjs']) writeFileSync(join(dir, file), '');
  writeFileSync(join(dir, 'scripts/build-basemap.sh'), 'STYLE=config/layers.yml\n');
  writeFileSync(join(dir, 'config/layers.yml'), 'x');
  writeFileSync(join(dir, 'cities/malmo/learn/bridges.json'), '{}');
  writeFileSync(join(dir, 'cities/malmo/city.json'), readFileSync('cities/malmo/city.json'));
  writeFileSync(join(dir, 'cities/malmo/bbox.json'), '{}');
  writeFileSync(join(dir, 'cities/malmo/places/places.json'), '{}');
  writeFileSync(join(dir, 'cities/malmo/landmarks/landmarks.json'), '{}');
  const script = `Promise.all([import('${join(process.cwd(), 'scripts/lib/dev-assets.mts')}'), import('${join(process.cwd(), 'scripts/lib/city.mts')}')]).then(([d, c]) => console.log(JSON.stringify(d.sources(c.cityContext('malmo', ${JSON.stringify(dir)})))))`;
  const found = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: dir, encoding: 'utf8' }));
  assert.ok(found.includes('config/layers.yml'), found.join(', '));
});

test('the city-qualified tag hashes only the selected city inputs', () => {
  const root = mkdtempSync(join(tmpdir(), 'dev-assets-cities-'));
  try {
    cpSync('scripts', join(root, 'scripts'), { recursive: true });
    cpSync('app', join(root, 'app'), { recursive: true });
    cpSync('types', join(root, 'types'), { recursive: true });
    const base = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));
    for (const id of ['alpha', 'beta']) {
      const city = join(root, 'cities', id);
      mkdirSync(join(city, 'learn'), { recursive: true });
      mkdirSync(join(city, 'places'), { recursive: true });
      mkdirSync(join(city, 'landmarks'), { recursive: true });
      writeFileSync(join(city, 'city.json'), JSON.stringify({ ...base, id, seedNamespace: id, storageNamespace: `${id}dle`, domain: `${id}.example`, repository: `owner/${id}`, map: { ...base.map, file: `${id}.pmtiles` } }));
      writeFileSync(join(city, 'bbox.json'), JSON.stringify({ sentinel: id }));
      writeFileSync(join(city, 'learn/bridges.json'), JSON.stringify({ sentinel: id }));
      writeFileSync(join(city, 'places/places.json'), JSON.stringify({ sentinel: id }));
      writeFileSync(join(city, 'landmarks/landmarks.json'), JSON.stringify({ sentinel: id }));
    }
    const alpha = cityContext('alpha', root);
    const before = devAssetsTag(alpha);
    assert.match(before, /^dev-assets-alpha-[0-9a-f]{12}$/);
    assert.match(devAssetsTag(cityContext('beta', root)), /^dev-assets-beta-[0-9a-f]{12}$/);
    assert.equal(devAssetsArchiveName(alpha), 'dev-assets-alpha.tar.gz');
    assert.equal(devAssetsArchiveName(cityContext('beta', root)), 'dev-assets-beta.tar.gz');
    assert.notDeepEqual(devAssetPaths(alpha), devAssetPaths(cityContext('beta', root)));
    writeFileSync(cityContext('beta', root).cityPath('bbox.json'), JSON.stringify({ sentinel: 'changed-beta' }));
    assert.equal(devAssetsTag(alpha), before);
    const alphaConfig = JSON.parse(readFileSync(alpha.cityPath('city.json'), 'utf8'));
    writeFileSync(alpha.cityPath('city.json'), JSON.stringify({ ...alphaConfig, locale: 'en-US' }));
    assert.notEqual(devAssetsTag(cityContext('alpha', root)), before);
    writeFileSync(alpha.cityPath('city.json'), JSON.stringify(alphaConfig));
    writeFileSync(alpha.cityPath('bbox.json'), JSON.stringify({ sentinel: 'changed-alpha' }));
    assert.notEqual(devAssetsTag(alpha), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fetch-dev-assets ignores matching assets and stamp in a hostile cwd for an external city root', () => {
  const external = mkdtempSync(join(tmpdir(), 'dev-assets-external-'));
  const hostile = mkdtempSync(join(tmpdir(), 'dev-assets-hostile-'));
  try {
    for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
    const context = cityContext('malmo', external);
    const tag = devAssetsTag(context);
    for (const file of ['build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json']) {
      mkdirSync(join(hostile, file, '..'), { recursive: true });
      writeFileSync(join(hostile, file), 'hostile');
    }
    writeFileSync(join(hostile, '.cache/malmo/dev-assets.tag'), `${tag}\n`);
    mkdirSync(join(hostile, 'bin'));
    const gh = join(hostile, 'bin/gh');
    writeFileSync(gh, '#!/bin/sh\nexit 1\n');
    chmodSync(gh, 0o755);
    assert.throws(() => execFileSync(process.execPath, [join(process.cwd(), 'scripts/fetch-dev-assets.mjs'), '--city', 'malmo', '--city-root', external], {
      cwd: hostile,
      env: { ...process.env, CI: '1', GITHUB_REPOSITORY: 'owner/repo', PATH: `${join(hostile, 'bin')}:${process.env.PATH}` },
      encoding: 'utf8',
      stdio: 'pipe',
    }), (error) => {
      assert.doesNotMatch(`${error.stdout ?? ''}${error.stderr ?? ''}`, /present, nothing to do/);
      return true;
    });
    assert.equal(readFileSync(join(hostile, '.cache/malmo/dev-assets.tag'), 'utf8'), `${tag}\n`);
  } finally {
    rmSync(external, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
  }
});

test('fetch-dev-assets revalidates the generated root after download before writing the archive', () => {
  const external = mkdtempSync(join(tmpdir(), 'dev-assets-symlink-'));
  const harness = mkdtempSync(join(tmpdir(), 'dev-assets-harness-'));
  const payload = mkdtempSync(join(tmpdir(), 'dev-assets-payload-'));
  const files = ['build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json'];
  try {
    for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
    for (const file of files) {
      mkdirSync(join(payload, file, '..'), { recursive: true });
      writeFileSync(join(payload, file), validDevAsset(file, 'hostile-wrapper'));
    }
    const archive = join(harness, 'dev-assets-malmo.tar.gz');
    execFileSync('tar', ['czf', archive, '-C', payload, ...files]);
    const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
    mkdirSync(join(harness, 'bin'));
    const gh = join(harness, 'bin/gh');
    writeFileSync(gh, `#!/bin/sh\ncase "$*" in\n  *--silent*) exit 0 ;;\n  *dev-assets-malmo.tar.gz.sha256*) printf 'sha-id\\n' ;;\n  *dev-assets-malmo.tar.gz*) printf 'archive-id\\n' ;;\n  *releases/assets/sha-id*) printf '%s\\n' "$GH_SHA" ;;\n  *releases/assets/archive-id*) rm -rf "$CITY_ROOT/.cache/malmo"; mkdir -p "$CITY_ROOT/.cache/other"; ln -s other "$CITY_ROOT/.cache/malmo"; cat "$GH_ARCHIVE" ;;\n  *) exit 2 ;;\nesac\n`);
    chmodSync(gh, 0o755);
    const result = spawnSync(process.execPath, [join(process.cwd(), 'scripts/fetch-dev-assets.mjs'), '--city', 'malmo', '--city-root', external], {
      cwd: harness,
      env: { ...process.env, PATH: `${join(harness, 'bin')}:${process.env.PATH}`, GH_SHA: checksum, GH_ARCHIVE: archive, CITY_ROOT: external, GITHUB_REPOSITORY: 'owner/repo' },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /symlink|unsafe path|replaced or removed/);
    assert.deepEqual(readdirSync(join(external, '.cache/other')), []);
    for (const file of files) assert.equal(existsSync(join(external, file)), false);
  } finally {
    rmSync(external, { recursive: true, force: true });
    rmSync(harness, { recursive: true, force: true });
    rmSync(payload, { recursive: true, force: true });
  }
});

test('fetch-dev-assets never lets tar follow a replaced extraction directory', () => {
  const external = mkdtempSync(join(tmpdir(), 'dev-assets-extract-race-'));
  const harness = mkdtempSync(join(tmpdir(), 'dev-assets-extract-harness-'));
  const payload = mkdtempSync(join(tmpdir(), 'dev-assets-extract-payload-'));
  const outside = mkdtempSync(join(tmpdir(), 'dev-assets-extract-outside-'));
  const files = ['build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json'];
  try {
    for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
    for (const file of files) {
      mkdirSync(join(payload, file, '..'), { recursive: true });
      writeFileSync(join(payload, file), validDevAsset(file, 'hostile-wrapper'));
    }
    const archive = join(harness, 'dev-assets-malmo.tar.gz');
    execFileSync('/usr/bin/tar', ['czf', archive, '-C', payload, ...files]);
    const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
    mkdirSync(join(harness, 'bin'));
    writeFileSync(join(harness, 'bin/gh'), `#!/bin/sh\ncase "$*" in\n  *--silent*) exit 0 ;;\n  *dev-assets-malmo.tar.gz.sha256*) printf 'sha-id\\n' ;;\n  *dev-assets-malmo.tar.gz*) printf 'archive-id\\n' ;;\n  *releases/assets/sha-id*) printf '%s\\n' "$GH_SHA" ;;\n  *releases/assets/archive-id*) cat "$GH_ARCHIVE" ;;\n  *) exit 2 ;;\nesac\n`);
    writeFileSync(join(harness, 'bin/tar'), `#!/bin/sh\nset -eu\ncase "$1" in\n  x*)\n    previous=''\n    for value in "$@"; do\n      if [ "$previous" = -C ]; then\n        rm -rf "$value"\n        ln -s "$OUTSIDE" "$value"\n        break\n      fi\n      previous=$value\n    done\n    ;;\nesac\nexec /usr/bin/tar "$@"\n`);
    chmodSync(join(harness, 'bin/gh'), 0o755);
    chmodSync(join(harness, 'bin/tar'), 0o755);
    const result = spawnSync(process.execPath, [join(process.cwd(), 'scripts/fetch-dev-assets.mjs'), '--city', 'malmo', '--city-root', external], {
      cwd: harness,
      env: { ...process.env, PATH: `${join(harness, 'bin')}:${process.env.PATH}`, GH_SHA: checksum, GH_ARCHIVE: archive, OUTSIDE: outside, GITHUB_REPOSITORY: 'owner/repo' },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.deepEqual(readdirSync(outside), [], `${result.stdout}\n${result.stderr}`);
    for (const file of files) assert.equal(existsSync(join(outside, file)), false);
  } finally {
    rmSync(external, { recursive: true, force: true });
    rmSync(harness, { recursive: true, force: true });
    rmSync(payload, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('fetch-dev-assets rejects each semantically invalid artifact without advancing the stamp', () => {
  for (const invalid of VALID_FILES) {
    const external = mkdtempSync(join(tmpdir(), 'dev-assets-invalid-'));
    const harness = mkdtempSync(join(tmpdir(), 'dev-assets-invalid-harness-'));
    const payload = mkdtempSync(join(tmpdir(), 'dev-assets-invalid-payload-'));
    try {
      for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
      for (const file of VALID_FILES) {
        mkdirSync(join(payload, file, '..'), { recursive: true });
        writeFileSync(join(payload, file), file === invalid ? 'not-valid-content' : validDevAsset(file));
        mkdirSync(join(external, file, '..'), { recursive: true });
        writeFileSync(join(external, file), `old:${file}`);
      }
      writeFileSync(join(external, '.cache/malmo/dev-assets.tag'), 'old-tag\n');
      const archive = join(harness, 'dev-assets-malmo.tar.gz');
      execFileSync('/usr/bin/tar', ['czf', archive, '-C', payload, ...VALID_FILES]);
      const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
      mkdirSync(join(harness, 'bin'));
      const gh = join(harness, 'bin/gh');
      writeFileSync(gh, `#!/bin/sh\ncase "$*" in\n  *--silent*) exit 0 ;;\n  *dev-assets-malmo.tar.gz.sha256*) printf 'sha-id\\n' ;;\n  *dev-assets-malmo.tar.gz*) printf 'archive-id\\n' ;;\n  *releases/assets/sha-id*) printf '%s\\n' "$GH_SHA" ;;\n  *releases/assets/archive-id*) cat "$GH_ARCHIVE" ;;\n  *) exit 2 ;;\nesac\n`);
      chmodSync(gh, 0o755);
      const result = spawnSync(process.execPath, [join(process.cwd(), 'scripts/fetch-dev-assets.mjs'), '--city', 'malmo', '--city-root', external], {
        cwd: harness,
        env: { ...process.env, PATH: `${join(harness, 'bin')}:${process.env.PATH}`, GH_SHA: checksum, GH_ARCHIVE: archive, GITHUB_REPOSITORY: 'owner/repo' },
        encoding: 'utf8',
      });
      assert.notEqual(result.status, 0, `${invalid}\n${result.stdout}\n${result.stderr}`);
      assert.match(result.stderr, /invalid|PMTiles|GeoJSON|streets|shapes/i, invalid);
      for (const file of VALID_FILES) assert.equal(readFileSync(join(external, file), 'utf8'), `old:${file}`, `${invalid}: ${file}`);
      assert.equal(readFileSync(join(external, '.cache/malmo/dev-assets.tag'), 'utf8'), 'old-tag\n', invalid);
    } finally {
      rmSync(external, { recursive: true, force: true });
      rmSync(harness, { recursive: true, force: true });
      rmSync(payload, { recursive: true, force: true });
    }
  }
});

test('fetch-dev-assets rolls back the complete generation after a later publication fails', () => {
  const external = mkdtempSync(join(tmpdir(), 'dev-assets-transaction-'));
  const harness = mkdtempSync(join(tmpdir(), 'dev-assets-harness-'));
  const payload = mkdtempSync(join(tmpdir(), 'dev-assets-payload-'));
  const files = ['build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json'];
  try {
    for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
    for (const file of files) {
      mkdirSync(join(payload, file, '..'), { recursive: true });
      writeFileSync(join(payload, file), validDevAsset(file, 'transaction'));
      mkdirSync(join(external, file, '..'), { recursive: true });
      writeFileSync(join(external, file), `old:${file}`);
    }
    writeFileSync(join(external, '.cache/malmo/dev-assets.tag'), 'old-tag\n');
    const archive = join(harness, 'dev-assets-malmo.tar.gz');
    execFileSync('tar', ['czf', archive, '-C', payload, ...files]);
    const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
    mkdirSync(join(harness, 'bin'));
    const gh = join(harness, 'bin/gh');
    writeFileSync(gh, `#!/bin/sh\ncase "$*" in\n  *--silent*) exit 0 ;;\n  *dev-assets-malmo.tar.gz.sha256*) printf 'sha-id\\n' ;;\n  *dev-assets-malmo.tar.gz*) printf 'archive-id\\n' ;;\n  *releases/assets/sha-id*) printf '%s\\n' "$GH_SHA" ;;\n  *releases/assets/archive-id*) cat "$GH_ARCHIVE" ;;\n  *) exit 2 ;;\nesac\n`);
    chmodSync(gh, 0o755);
    const result = spawnSync(process.execPath, [join(process.cwd(), 'scripts/fetch-dev-assets.mjs'), '--city', 'malmo', '--city-root', external], {
      cwd: harness,
      env: { ...process.env, PATH: `${join(harness, 'bin')}:${process.env.PATH}`, GH_SHA: checksum, GH_ARCHIVE: archive, GITHUB_REPOSITORY: 'owner/repo', GENERATED_IO_FAIL_AFTER_PUBLICATIONS: '1' },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /publication failure/);
    for (const file of files) assert.equal(readFileSync(join(external, file), 'utf8'), `old:${file}`);
    assert.equal(readFileSync(join(external, '.cache/malmo/dev-assets.tag'), 'utf8'), 'old-tag\n');
    const residue = [];
    const visit = (dir) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, name.name);
        if (name.isDirectory()) visit(path);
        else if (/\.(?:tmp|bak)$/.test(name.name)) residue.push(path);
      }
    };
    visit(join(external, 'build'));
    visit(join(external, '.cache'));
    assert.deepEqual(residue, []);
  } finally {
    rmSync(external, { recursive: true, force: true });
    rmSync(harness, { recursive: true, force: true });
    rmSync(payload, { recursive: true, force: true });
  }
});

test('fetch-dev-assets discovers an external root origin from a hostile non-repository cwd', () => {
  const external = mkdtempSync(join(tmpdir(), 'dev-assets-origin-'));
  const hostile = mkdtempSync(join(tmpdir(), 'dev-assets-hostile-'));
  const payload = mkdtempSync(join(tmpdir(), 'dev-assets-payload-'));
  try {
    for (const dir of ['scripts', 'app', 'types', 'cities']) cpSync(dir, join(external, dir), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: external });
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:owner/external.git'], { cwd: external });
    for (const file of VALID_FILES) {
      mkdirSync(join(payload, file, '..'), { recursive: true });
      writeFileSync(join(payload, file), validDevAsset(file, 'smoke'));
    }
    for (const sentinel of ['data/cache/map.pmtiles', '.cache/other/map.pmtiles', 'build/other/data/districts.geojson']) {
      mkdirSync(join(external, sentinel, '..'), { recursive: true });
      writeFileSync(join(external, sentinel), 'untouched');
    }
    const archive = join(hostile, 'dev-assets-malmo.tar.gz');
    execFileSync('tar', ['czf', archive, '-C', payload, 'build/malmo/data/districts.geojson', '.cache/malmo/map.pmtiles', '.cache/malmo/streets.json', '.cache/malmo/shapes.json']);
    const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex');
    mkdirSync(join(hostile, 'bin'));
    const log = join(hostile, 'gh.log');
    const gh = join(hostile, 'bin/gh');
    writeFileSync(gh, `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> "$GH_LOG"\ncase "$*" in\n  *--silent*) exit 0 ;;\n  *dev-assets-malmo.tar.gz.sha256*) printf 'sha-id\\n' ;;\n  *dev-assets-malmo.tar.gz*) printf 'archive-id\\n' ;;\n  *releases/assets/sha-id*) printf '%s\\n' "$GH_SHA" ;;\n  *releases/assets/archive-id*) cat "$GH_ARCHIVE" ;;\n  *) exit 2 ;;\nesac\n`);
    chmodSync(gh, 0o755);
    execFileSync(process.execPath, [join(process.cwd(), 'scripts/fetch-dev-assets.mjs'), '--city', 'malmo', '--city-root', external], {
      cwd: hostile,
      env: { ...process.env, PATH: `${join(hostile, 'bin')}:${process.env.PATH}`, GH_LOG: log, GH_SHA: checksum, GH_ARCHIVE: archive, GITHUB_REPOSITORY: '' },
      stdio: 'pipe',
    });
    assert.match(readFileSync(log, 'utf8'), /repos\/owner\/external/);
    for (const file of VALID_FILES) {
      assert.deepEqual(readFileSync(join(external, file)), Buffer.from(validDevAsset(file, 'smoke')));
      assert.equal(existsSync(join(hostile, file)), false);
    }
    assert.equal(existsSync(join(external, '.cache/malmo/dev-assets.tag')), true);
    assert.equal(existsSync(join(hostile, '.cache/malmo/dev-assets.tag')), false);
    for (const sentinel of ['data/cache/map.pmtiles', '.cache/other/map.pmtiles', 'build/other/data/districts.geojson']) {
      assert.equal(readFileSync(join(external, sentinel), 'utf8'), 'untouched');
    }
  } finally {
    rmSync(external, { recursive: true, force: true });
    rmSync(hostile, { recursive: true, force: true });
    rmSync(payload, { recursive: true, force: true });
  }
});
