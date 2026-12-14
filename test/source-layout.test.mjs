import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cityContext } from '../scripts/lib/city.mts';
import { mountsFor } from '../scripts/lib/site.mts';
import { resolve as resolveImport } from '../scripts/lib/resolve.mts';

const BASE = '36f95536799446e3e9c272bef13b0aad6b9efba5';
const moves = new Map([
  ['app', 'src/app'],
  ['bygg', 'src/day-builder'],
  ['worker', 'src/worker'],
  ['types', 'src/types'],
]);
const lines = (text) => text.trim().split('\n').filter(Boolean);
const git = (...args) => lines(execFileSync('git', args, { encoding: 'utf8' }));

const mappedPath = (file) => {
  const [root, target] = [...moves].find(([old]) => file === old || file.startsWith(`${old}/`)) ?? [];
  assert.ok(root && target, `unmapped historical source: ${file}`);
  return `${target}${file.slice(root.length)}`;
};

test('production source lives only under the four src roots', () => {
  for (const [old, current] of moves) {
    assert.equal(existsSync(current), true, current);
    assert.equal(existsSync(old), false, old);
  }
});

test('the source move preserves every exact tracked base mapping', () => {
  const historical = git('ls-tree', '-r', '--name-only', BASE, '--', ...moves.keys());
  const expectedCounts = { app: 28, bygg: 19, worker: 10, types: 6 };
  for (const [root, count] of Object.entries(expectedCounts)) {
    assert.equal(historical.filter((file) => file.startsWith(`${root}/`)).length, count, root);
  }
  assert.equal(historical.length, 63);
  const current = new Set(git('ls-files', '--', ...moves.values()));
  for (const file of historical) {
    const mapped = mappedPath(file);
    assert.equal(current.has(mapped), true, mapped);
    const before = execFileSync('git', ['show', `${BASE}:${file}`]);
    const expected = file === 'types/builder.ts'
      ? Buffer.from(before.toString().replace('../bygg/handmade.mts', '../day-builder/handmade.mts'))
      : file === 'bygg/layers.ts'
        ? Buffer.from(before.toString()
          .replace("import { BROKEN, COLOR, FAINT, INK, PAPER, POINTED, POOL_COLOR, WHITE } from '/bygg/names.ts';", "import { BROKEN, COLOR, FAINT, INK, PAPER, POINTED, POOL_COLOR, WHITE } from '/bygg/names.ts';\nimport { builderCenter } from '/bygg/style-metadata.ts';")
          .replace('center: [13.0, 55.59],', 'center: builderCenter(style),'))
        : file === 'types/city.ts'
          ? Buffer.from(before.toString().replace('    maxZoom: number;\n', '    maxZoom: number;\n    builderCenter: [number, number];\n'))
          : file === 'types/data.ts'
            ? Buffer.from(before.toString().replace('  branches?: Spot[],\n', '  branches?: Spot[],\n  outlineOnly?: boolean,\n'))
            : before;
    assert.deepEqual(readFileSync(mapped), expected, mapped);
  }
});

test('source mounts preserve the public game and bygg URLs', () => {
  const mounts = mountsFor(cityContext('malmo'));
  const root = mounts.find((mount) => mount.url === '/');
  const builder = mounts.find((mount) => mount.url === '/bygg/');
  assert.equal(root?.dir, resolvePath('src/app'));
  assert.equal(builder?.dir, resolvePath('src/day-builder'));
  assert.equal(mounts.find((mount) => mount.url === '/bygg/data/all.json')?.file, resolvePath('build/malmo/data/quiz-all.json'));
  assert.equal(mounts.find((mount) => mount.url === '/bygg/data/longlist.json')?.cityFile, 'places/longlist.json');
  assert.equal(mounts.some((mount) => mount.url.startsWith('/src/') || mount.url.startsWith('/day-builder/')), false);
});

test('absolute source imports resolve through the unchanged public mounts', async () => {
  const next = (specifier) => specifier;
  const parentURL = pathToFileURL(resolvePath('src/app/app.ts')).href;
  assert.equal(await resolveImport('/daily.mjs', { parentURL }, next), pathToFileURL(resolvePath('src/app/daily.mjs')).href);
  assert.equal(await resolveImport('/bygg/builder.ts', { parentURL }, next), pathToFileURL(resolvePath('src/day-builder/builder.ts')).href);
});

test('production files do not leak internal src or day-builder URLs', () => {
  const files = git('ls-files', '--', 'src/app', 'src/day-builder', 'src/worker', 'src/types', 'scripts');
  const leaks = [];
  for (const file of files.filter((name) => /\.(?:html|css|js|mjs|ts|mts)$/.test(name))) {
    const source = readFileSync(file, 'utf8');
    if (/['"`]\/src\//.test(source) || /['"`]\/day-builder\//.test(source)) leaks.push(file);
  }
  assert.deepEqual(leaks, []);
});

test('source scanners cover every new production root and reject old roots', () => {
  const tsconfig = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
  const knip = JSON.parse(readFileSync('knip.json', 'utf8'));
  const architecture = readFileSync('test/multi-city-conventions.test.mjs', 'utf8');
  const conventions = readFileSync('test/conventions.test.mjs', 'utf8');
  for (const root of ['src/app', 'src/day-builder', 'src/worker', 'src/types', 'scripts']) {
    assert.ok(tsconfig.include.some((pattern) => pattern.startsWith(`${root}/`)), `tsconfig: ${root}`);
    assert.ok(knip.project.some((pattern) => pattern.startsWith(`${root}/`)), `knip: ${root}`);
    assert.ok(architecture.includes(`'${root}'`), `architecture scanner: ${root}`);
  }
  assert.ok(conventions.includes('/^src\\/(?:app|day-builder|worker)\\//'));
  for (const root of moves.keys()) {
    assert.equal(tsconfig.include.some((pattern) => pattern.startsWith(`${root}/`)), false, `tsconfig old root: ${root}`);
    assert.equal(knip.project.some((pattern) => pattern.startsWith(`${root}/`)), false, `knip old root: ${root}`);
  }
});
