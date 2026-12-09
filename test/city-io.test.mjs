import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cityContext, explicitPath, readCityText, readGeneratedText, writeCityFiles, writeCityText, writeGeneratedFiles } from '../scripts/lib/city.mts';

const profile = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'city-io-'));
  for (const id of ['alpha', 'beta']) {
    const city = join(root, 'cities', id);
    mkdirSync(join(city, 'learn'), { recursive: true });
    writeFileSync(join(city, 'city.json'), JSON.stringify({
      ...profile,
      id,
      productName: `${id}dle`,
      cityName: id,
      domain: `${id}.example`,
      repository: `owner/${id}`,
      storageNamespace: `${id}dle`,
      seedNamespace: id,
      map: { ...profile.map, file: `${id}.pmtiles` },
    }));
    writeFileSync(join(city, 'learn/played.json'), `${id}\n`);
  }
  return { root, alpha: cityContext('alpha', root), beta: cityContext('beta', root) };
}

test('city-scoped reads and writes revalidate after an intermediate directory is replaced', () => {
  const { root, alpha, beta } = fixture();
  try {
    const retained = alpha.cityPath('learn/played.json');
    assert.equal(readFileSync(retained, 'utf8'), 'alpha\n');
    rmSync(join(alpha.cityRoot, 'learn'), { recursive: true });
    symlinkSync(join(beta.cityRoot, 'learn'), join(alpha.cityRoot, 'learn'));

    assert.throws(() => readCityText(alpha, 'learn/played.json'), /unsafe path/);
    assert.throws(() => writeCityText(alpha, 'learn/played.json', 'attacker won\n'), /unsafe path/);
    assert.equal(readFileSync(beta.cityPath('learn/played.json'), 'utf8'), 'beta\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('city-scoped reads and writes revalidate after the city root is replaced', () => {
  const { root, alpha, beta } = fixture();
  try {
    rmSync(alpha.cityRoot, { recursive: true });
    symlinkSync(beta.cityRoot, alpha.cityRoot);

    assert.throws(() => readCityText(alpha, 'learn/played.json'), /symlink|unsafe path/);
    assert.throws(() => writeCityText(alpha, 'learn/played.json', 'changed\n'), /symlink|unsafe path/);
    assert.equal(readFileSync(join(beta.cityRoot, 'learn/played.json'), 'utf8'), 'beta\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('city-scoped reads and writes reject final-file and in-city directory symlinks', () => {
  const { root, alpha } = fixture();
  try {
    mkdirSync(join(alpha.cityRoot, 'elsewhere'), { recursive: true });
    writeFileSync(join(alpha.cityRoot, 'elsewhere/target.json'), 'target\n');
    symlinkSync(join(alpha.cityRoot, 'elsewhere/target.json'), join(alpha.cityRoot, 'learn/final.json'));
    symlinkSync(join(alpha.cityRoot, 'elsewhere'), join(alpha.cityRoot, 'learn/local'));
    for (const relative of ['learn/final.json', 'learn/local/target.json']) {
      assert.throws(() => readCityText(alpha, relative), /symlink|unsafe path/);
      assert.throws(() => writeCityText(alpha, relative, 'changed\n'), /symlink|unsafe path/);
    }
    assert.equal(readFileSync(join(alpha.cityRoot, 'elsewhere/target.json'), 'utf8'), 'target\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('generated reads and transactional writes revalidate root, intermediate and final symlinks', () => {
  const { root, alpha, beta } = fixture();
  try {
    mkdirSync(alpha.cachePath('nested'), { recursive: true });
    mkdirSync(beta.cachePath('nested'), { recursive: true });
    writeFileSync(alpha.cachePath('nested/value'), 'alpha\n');
    writeFileSync(beta.cachePath('nested/value'), 'beta\n');
    assert.equal(readGeneratedText(alpha, '.cache/alpha/nested/value'), 'alpha\n');

    rmSync(alpha.cachePath('nested'), { recursive: true });
    symlinkSync(beta.cachePath('nested'), alpha.cachePath('nested'));
    assert.throws(() => readGeneratedText(alpha, '.cache/alpha/nested/value'), /symlink|unsafe path/);
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative: '.cache/alpha/nested/value', data: 'changed\n' }]), /symlink|unsafe path/);
    assert.equal(readFileSync(beta.cachePath('nested/value'), 'utf8'), 'beta\n');

    rmSync(alpha.cache, { recursive: true });
    symlinkSync(beta.cache, alpha.cache);
    assert.throws(() => readGeneratedText(alpha, '.cache/alpha/nested/value'), /symlink|unsafe path/);
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative: '.cache/alpha/new', data: 'changed\n' }]), /symlink|unsafe path/);

    rmSync(alpha.cache);
    mkdirSync(alpha.cache, { recursive: true });
    symlinkSync(beta.cachePath('nested/value'), alpha.cachePath('final'));
    assert.throws(() => readGeneratedText(alpha, '.cache/alpha/final'), /symlink|unsafe path/);
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative: '.cache/alpha/final', data: 'changed\n' }]), /symlink|unsafe path/);
    assert.equal(readFileSync(beta.cachePath('nested/value'), 'utf8'), 'beta\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('explicit overrides reject final and intermediate symlinks while allowing external paths', () => {
  const { root, alpha } = fixture();
  const external = mkdtempSync(join(tmpdir(), 'city-override-'));
  try {
    mkdirSync(join(external, 'real'));
    writeFileSync(join(external, 'real/value'), 'value');
    assert.equal(explicitPath(alpha, join(external, 'new/output')), join(external, 'new/output'));
    symlinkSync(join(external, 'real'), join(external, 'linked'));
    symlinkSync(join(external, 'real/value'), join(external, 'final'));
    assert.throws(() => explicitPath(alpha, join(external, 'linked/value')), /symlink|unsafe explicit path/);
    assert.throws(() => explicitPath(alpha, join(external, 'final')), /symlink|unsafe explicit path/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(external, { recursive: true, force: true });
  }
});

test('a failed generated rollback preserves the recoverable backup', () => {
  const { root, alpha } = fixture();
  const failAfter = process.env.GENERATED_IO_FAIL_AFTER_PUBLICATIONS;
  const failRestore = process.env.GENERATED_IO_FAIL_RESTORE;
  const relative = '.cache/alpha/value';
  try {
    mkdirSync(alpha.cache, { recursive: true });
    writeFileSync(alpha.cachePath('value'), 'old\n');
    process.env.GENERATED_IO_FAIL_AFTER_PUBLICATIONS = '1';
    process.env.GENERATED_IO_FAIL_RESTORE = relative;
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative, data: 'new\n' }]), (error) => {
      assert.match(String(error), /generated publication failure/);
      assert.match(String(error), /rollback failed/);
      assert.match(String(error), /recoverable backups preserved/);
      return true;
    });
    const backups = readdirSync(alpha.cache).filter((name) => name.endsWith('.bak'));
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(alpha.cache, backups[0]), 'utf8'), 'old\n');
  } finally {
    if (failAfter === undefined) delete process.env.GENERATED_IO_FAIL_AFTER_PUBLICATIONS; else process.env.GENERATED_IO_FAIL_AFTER_PUBLICATIONS = failAfter;
    if (failRestore === undefined) delete process.env.GENERATED_IO_FAIL_RESTORE; else process.env.GENERATED_IO_FAIL_RESTORE = failRestore;
    rmSync(root, { recursive: true, force: true });
  }
});

test('a staging type failure leaves no city temporary file behind', () => {
  const { root, alpha } = fixture();
  try {
    assert.throws(() => writeCityFiles(alpha, [{ relative: 'learn/new.json', data: { invalid: true } }]));
    assert.deepEqual(readdirSync(join(alpha.cityRoot, 'learn')).filter((name) => name.endsWith('.tmp')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a failed rollback reports the restoration error and preserves the recoverable backup', () => {
  const { root, alpha } = fixture();
  const oldFail = process.env.CITY_IO_FAIL_AFTER_PUBLICATIONS;
  const oldRestore = process.env.CITY_IO_FAIL_RESTORE;
  try {
    process.env.CITY_IO_FAIL_AFTER_PUBLICATIONS = '1';
    process.env.CITY_IO_FAIL_RESTORE = 'learn/played.json';
    assert.throws(() => writeCityText(alpha, 'learn/played.json', 'new\n'), (error) => {
      assert.match(String(error), /publication failure/);
      assert.match(String(error), /rollback failed/);
      assert.match(String(error), /learn\/played\.json/);
      return true;
    });
    const backups = readdirSync(join(alpha.cityRoot, 'learn')).filter((name) => name.endsWith('.bak'));
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(alpha.cityRoot, 'learn', backups[0]), 'utf8'), 'alpha\n');
  } finally {
    if (oldFail === undefined) delete process.env.CITY_IO_FAIL_AFTER_PUBLICATIONS; else process.env.CITY_IO_FAIL_AFTER_PUBLICATIONS = oldFail;
    if (oldRestore === undefined) delete process.env.CITY_IO_FAIL_RESTORE; else process.env.CITY_IO_FAIL_RESTORE = oldRestore;
    rmSync(root, { recursive: true, force: true });
  }
});
