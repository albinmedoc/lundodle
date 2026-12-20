import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dataPaths, differs, proofOf } from '../scripts/lib/proof.mts';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';

const skip = !existsSync('build/malmo/data/quiz.json') || !existsSync('build/malmo/data/quiz-all.json') ? 'build/malmo/data is missing' : false;
const selected = runtimeCityConfig(cityContext('malmo').config);

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'proof-city-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  symlinkSync(resolve('src/app'), join(root, 'src/app'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
  mkdirSync(join(root, 'build/malmo/data'), { recursive: true });
  for (const name of ['quiz.json', 'quiz-all.json']) {
    const quiz = JSON.parse(readFileSync(resolve(`build/malmo/data/${name}`), 'utf8'));
    writeFileSync(join(root, `build/malmo/data/${name}`), JSON.stringify({ ...quiz, city: selected }));
  }
  return root;
}

test('proof data detection is scoped to the selected city profile', () => {
  const context = cityContext('malmo');
  assert.deepEqual(dataPaths(context), [
    'cities/malmo/city.json',
    'cities/malmo/bbox.json',
    'cities/malmo/learn',
    'cities/malmo/places',
  ]);
  assert.equal(dataPaths(context).some((path) => path.includes('cities/lund/')), false);
});

test('a build is the same game as itself, and a month that differs is named', { skip }, async () => {
  const root = fixtureRoot();
  try {
    const a = await proofOf(root, '2026-11-25', selected);
    const b = await proofOf(root, '2026-11-25', selected);
    assert.deepEqual(differs(a, b), []);
    assert.ok(Object.keys(a.days).includes('2027-11'));
    const other = { ...b, quiz: 'x', days: { ...b.days, '2027-01': 'x' } };
    assert.deepEqual(differs(a, other), ['build/malmo/data/quiz.json', 'what is asked, shown or scored in 2027-01']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('proof validates both quiz artifacts against every selected runtime city field before hashing', { skip }, async () => {
  const root = fixtureRoot();
  try {
    const originals = Object.fromEntries(['quiz.json', 'quiz-all.json'].map((name) => [name, readFileSync(join(root, `build/malmo/data/${name}`), 'utf8')]));
    for (const name of ['quiz.json', 'quiz-all.json']) {
      const file = join(root, `build/malmo/data/${name}`);
      writeFileSync(file, JSON.stringify({ city: { ...selected, domain: 'wrong.example' }, items: [] }));
      await assert.rejects(proofOf(root, '2026-11-25', selected), /quiz city domain: expected malmodle\.albinmedoc\.se, got wrong\.example/);
      writeFileSync(file, JSON.stringify({ city: { ...selected, id: 'lund' }, items: [] }));
      await assert.rejects(proofOf(root, '2026-11-25', selected), /quiz city id: expected malmo, got lund/);
      writeFileSync(file, JSON.stringify({ city: null, items: [] }));
      await assert.rejects(proofOf(root, '2026-11-25', selected), /invalid quiz city/);
      writeFileSync(file, originals[name]);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('proof adapts only the exact legacy runtime city shape and hashes its normalized artifacts', { skip }, async () => {
  const root = fixtureRoot();
  try {
    const current = await proofOf(root, '2026-11-25', selected);
    for (const name of ['quiz.json', 'quiz-all.json']) {
      const file = join(root, `build/malmo/data/${name}`);
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      const { cityName, ...legacyCity } = parsed.city;
      writeFileSync(file, JSON.stringify({ ...parsed, city: legacyCity }));
    }

    await assert.rejects(proofOf(root, '2026-11-25', selected), /invalid quiz city: missing field: cityName/);
    const legacy = await proofOf(root, '2026-11-25', selected, { allowLegacyMissingCityName: true });
    assert.deepEqual(differs(legacy, current), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('legacy proof mode still rejects malformed and mismatched runtime city metadata', { skip }, async () => {
  const root = fixtureRoot();
  try {
    const file = join(root, 'build/malmo/data/quiz.json');
    const original = JSON.parse(readFileSync(file, 'utf8'));
    const { cityName, ...legacyCity } = original.city;

    writeFileSync(file, JSON.stringify({ ...original, city: { ...legacyCity, unexpected: true } }));
    await assert.rejects(proofOf(root, '2026-11-25', selected, { allowLegacyMissingCityName: true }), /invalid quiz city: unknown field: unexpected/);

    writeFileSync(file, JSON.stringify({ ...original, city: { ...legacyCity, domain: 'wrong.example' } }));
    await assert.rejects(proofOf(root, '2026-11-25', selected, { allowLegacyMissingCityName: true }), /quiz city domain: expected malmodle\.albinmedoc\.se, got wrong\.example/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('proof fails closed for an invalid base revision before treating city paths as migration absences', () => {
  const run = spawnSync(process.execPath, [resolve('scripts/proof.mjs'), '--city', 'malmo', '--base', 'not-a-real-revision'], { encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /commit|revision|fetch it first/i);
  assert.doesNotMatch(run.stdout, /data differs/);
});

test('proof recognizes the verified old app layout before reporting intentional city data changes', { skip }, () => {
  const base = '36f95536799446e3e9c272bef13b0aad6b9efba5';
  for (const file of ['app/daily.mts', 'app/questions.mts']) {
    const exists = spawnSync('git', ['cat-file', '-e', `${base}:${file}`], { encoding: 'utf8' });
    assert.equal(exists.status, 0, `${base}:${file}`);
  }
  const run = spawnSync(process.execPath, [resolve('scripts/proof.mjs'), '--city', 'malmo', '--base', base], { encoding: 'utf8', timeout: 120000 });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, new RegExp(`proof: the data differs from ${base} \\(cities/malmo/city\\.json\\), so the game is meant to`));
});

test('check-dates fails closed for an invalid base revision', () => {
  const run = spawnSync(process.execPath, [resolve('scripts/check-dates.mjs'), '--city', 'malmo', '--base', 'not-a-real-revision'], { encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /not a commit|revision|fetch it first/i);
});
