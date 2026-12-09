import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cityContext, readCityText, writeCityFiles, writeCityText } from '../scripts/lib/city.mts';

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
