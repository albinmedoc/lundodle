import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cityContext, readCityText, writeCityText } from '../scripts/lib/city.mts';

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
