import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cityContext } from '../scripts/lib/city.mts';
import { gitCityText, gitDataChanges } from '../scripts/lib/git-city.mts';

const BASE = 'c42c4f9b533c8c8e121eddd5aeb87fa702dfb430';
const EDITORIAL_OWNERSHIP_BASE = '84b1a3d342e35f7d11f72618bd7b8e61728b064e';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

function repoFixture() {
  const root = mkdtempSync(join(tmpdir(), 'git-city-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.test'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
  const profile = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));
  for (const id of ['malmo', 'lund']) {
    mkdirSync(join(root, `cities/${id}/learn`), { recursive: true });
    mkdirSync(join(root, `cities/${id}/places`), { recursive: true });
    writeFileSync(join(root, `cities/${id}/city.json`), JSON.stringify({ ...profile, id, seedNamespace: id, storageNamespace: `${id}dle`, domain: `${id}.example`, repository: `owner/${id}` }));
    writeFileSync(join(root, `cities/${id}/bbox.json`), `${id}-bbox`);
    writeFileSync(join(root, `cities/${id}/learn/core.json`), `${id}-core`);
  }
  execFileSync('git', ['add', '--all'], { cwd: root });
  execFileSync('git', ['commit', '-qm', 'fixture'], { cwd: root });
  return root;
}

test('Git history reads Malmö data before and after the city-profile relocation', () => {
  const context = cityContext('malmo');
  assert.equal(gitCityText(context, BASE, 'learn/core.json'), readFileSync(context.cityPath('learn/core.json'), 'utf8'));
  assert.equal(gitCityText(context, 'HEAD', 'learn/core.json'), readFileSync(context.cityPath('learn/core.json'), 'utf8'));
  assert.deepEqual(gitDataChanges(context, BASE), ['cities/malmo/bbox.json', 'cities/malmo/city.json']);
});

test('Git history reads a moved discovery source without a runtime fallback', () => {
  const context = cityContext('malmo');
  assert.equal(
    gitCityText(context, EDITORIAL_OWNERSHIP_BASE, 'places/discovery-landmarks.json'),
    readFileSync(context.cityPath('places/discovery-landmarks.json'), 'utf8'),
  );
  assert.equal(gitDataChanges(context, EDITORIAL_OWNERSHIP_BASE).includes('cities/malmo/places/discovery-landmarks.json'), false);
});

test('Git history fallback is isolated to Malmö legacy source paths', () => {
  const context = { ...cityContext('malmo'), config: { ...cityContext('malmo').config, id: 'lund' }, cityRoot: cityContext('malmo').cityRoot.replace(/malmo$/, 'lund') };
  assert.equal(gitCityText(context, BASE, 'learn/core.json'), null);
  assert.equal(git('show', `${BASE}:learn/core.json`).length > 0, true);
});

test('Git data changes include selected-city deletions and exclude other paths', () => {
  const root = repoFixture();
  try {
    rmSync(join(root, 'cities/malmo/learn/core.json'));
    writeFileSync(join(root, 'cities/lund/learn/core.json'), 'changed-lund');
    writeFileSync(join(root, 'unrelated.txt'), 'changed');
    assert.deepEqual(gitDataChanges(cityContext('malmo', root), 'HEAD'), ['cities/malmo/learn/core.json']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Git data changes exclude only the reviewed Markdown artifacts', () => {
  const root = repoFixture();
  try {
    for (const relative of ['places/game.md', 'places/longlist.md', 'places/core.md']) {
      writeFileSync(join(root, 'cities/malmo', relative), `before:${relative}`);
    }
    execFileSync('git', ['add', '--all'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'markdown fixtures'], { cwd: root });
    for (const relative of ['places/game.md', 'places/longlist.md', 'places/core.md']) {
      writeFileSync(join(root, 'cities/malmo', relative), `after:${relative}`);
    }
    assert.deepEqual(gitDataChanges(cityContext('malmo', root), 'HEAD'), ['cities/malmo/places/game.md']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Git city lookup rejects an invalid base revision instead of treating paths as absent', () => {
  assert.throws(() => gitDataChanges(cityContext('malmo'), 'not-a-real-revision'), /commit|revision/i);
  assert.throws(() => gitCityText(cityContext('malmo'), 'not-a-real-revision', 'learn/core.json'), /commit|revision/i);
});

test('Malmö legacy fallback does not expose legacy files to another city', () => {
  const root = repoFixture();
  try {
    mkdirSync(join(root, 'learn'), { recursive: true });
    writeFileSync(join(root, 'learn/core.json'), 'legacy-malmo');
    rmSync(join(root, 'cities/malmo/learn/core.json'));
    rmSync(join(root, 'cities/lund/learn/core.json'));
    execFileSync('git', ['add', '--all'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'legacy'], { cwd: root });
    assert.equal(gitCityText(cityContext('malmo', root), 'HEAD', 'learn/core.json'), 'legacy-malmo');
    assert.deepEqual(gitDataChanges(cityContext('lund', root), 'HEAD'), []);
    assert.equal(gitCityText(cityContext('lund', root), 'HEAD', 'learn/core.json'), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('city history ignores only the exact builder-center schema addition', () => {
  const root = mkdtempSync(join(tmpdir(), 'git-city-builder-center-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@example.test'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
    mkdirSync(join(root, 'cities/fixture'), { recursive: true });
    const current = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));
    const profile = { ...current, id: 'fixture', seedNamespace: 'fixture', storageNamespace: 'fixturedle', domain: 'fixture.example', repository: 'owner/fixture' };
    const file = join(root, 'cities/fixture/city.json');
    const write = (value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    const commit = (message) => {
      execFileSync('git', ['add', 'cities/fixture/city.json'], { cwd: root });
      execFileSync('git', ['commit', '-qm', message], { cwd: root });
      return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    };
    const { builderCenter, ...legacyMap } = profile.map;
    write({ ...profile, map: legacyMap });
    const legacy = commit('legacy map schema');
    write(profile);
    const context = cityContext('fixture', root);
    assert.deepEqual(gitDataChanges(context, legacy), []);

    write({ ...profile, map: { ...profile.map, builderCenter: ['13.2', 55.71] } });
    assert.deepEqual(gitDataChanges(context, legacy), ['cities/fixture/city.json']);
    write({ ...profile, productName: 'Changed product' });
    assert.deepEqual(gitDataChanges(context, legacy), ['cities/fixture/city.json']);
    write(profile);
    const migrated = commit('builder center migration');

    write({ ...profile, map: { ...profile.map, builderCenter: [13.21, 55.72] } });
    assert.deepEqual(gitDataChanges(context, migrated), ['cities/fixture/city.json']);

    write({ ...profile, map: { ...legacyMap, unexpected: true } });
    const extraMap = commit('extra map shape');
    write(profile);
    assert.deepEqual(gitDataChanges(context, extraMap), ['cities/fixture/city.json']);

    write({ ...profile, map: null });
    assert.deepEqual(gitDataChanges(context, migrated), ['cities/fixture/city.json']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
