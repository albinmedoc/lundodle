import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acquireBuildLock } from '../scripts/lib/build-lock.mts';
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

    assert.throws(() => readCityText(alpha, 'learn/played.json'), /symlink|unsafe path|replaced or removed/);
    assert.throws(() => writeCityText(alpha, 'learn/played.json', 'changed\n'), /symlink|unsafe path|replaced or removed/);
    assert.equal(readFileSync(join(beta.cityRoot, 'learn/played.json'), 'utf8'), 'beta\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('city-scoped reads and writes reject ordinary city-root replacement', () => {
  const { root, alpha } = fixture();
  try {
    renameSync(alpha.cityRoot, `${alpha.cityRoot}.old`);
    mkdirSync(join(alpha.cityRoot, 'learn'), { recursive: true });
    writeFileSync(join(alpha.cityRoot, 'learn/played.json'), 'replacement\n');

    assert.throws(() => readCityText(alpha, 'learn/played.json'), /replaced|identity|unsafe path/);
    assert.throws(() => writeCityText(alpha, 'learn/played.json', 'changed\n'), /replaced|identity|unsafe path/);
    assert.equal(readFileSync(join(alpha.cityRoot, 'learn/played.json'), 'utf8'), 'replacement\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('all retained paths reject ordinary repository-root replacement', () => {
  const { root, alpha } = fixture();
  const old = `${root}.old`;
  try {
    renameSync(root, old);
    mkdirSync(join(root, 'cities/alpha/learn'), { recursive: true });
    writeFileSync(join(root, 'cities/alpha/learn/played.json'), 'replacement\n');

    assert.throws(() => alpha.path('cities/alpha/learn/played.json'), /repository root.*replaced|identity/);
    assert.throws(() => readCityText(alpha, 'learn/played.json'), /repository root.*replaced|identity/);
    assert.throws(() => alpha.cachePath('value'), /repository root.*replaced|identity/);
    assert.equal(readFileSync(join(root, 'cities/alpha/learn/played.json'), 'utf8'), 'replacement\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(old, { recursive: true, force: true });
  }
});

test('generated writes reject repository-root replacement before creating any output residue', () => {
  const { root, alpha } = fixture();
  const old = `${root}.old`;
  const relative = 'build/alpha/data/value.json';
  try {
    renameSync(root, old);
    mkdirSync(root);

    assert.throws(() => writeGeneratedFiles(alpha, [{ relative, data: 'changed\n' }]), /repository root.*replaced|identity/);
    for (const residue of [
      '.cache',
      'build',
      'cities',
      '.cache/alpha',
      'build/alpha',
      'cities/alpha',
      relative,
      '.cache/alpha/.generated-publication.lock',
    ]) assert.equal(existsSync(join(root, residue)), false, residue);
    assert.equal(readdirSync(root, { recursive: true }).some((entry) => /\.(?:tmp|bak)$|\.generated-publication\.lock/.test(String(entry))), false);
    assert.deepEqual(readdirSync(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(old, { recursive: true, force: true });
  }
});

test('generated writes create initially missing roots while repository identity is unchanged', () => {
  const { root, alpha } = fixture();
  try {
    assert.equal(existsSync(alpha.build), false);
    assert.equal(existsSync(alpha.cache), false);

    writeGeneratedFiles(alpha, [
      { relative: 'build/alpha/data/value.json', data: 'build\n' },
      { relative: '.cache/alpha/value.json', data: 'cache\n' },
    ]);

    assert.equal(readFileSync(join(alpha.build, 'data/value.json'), 'utf8'), 'build\n');
    assert.equal(readFileSync(join(alpha.cache, 'value.json'), 'utf8'), 'cache\n');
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
      assert.throws(() => readCityText(alpha, relative), /symlink|unsafe path|replaced or removed/);
      assert.throws(() => writeCityText(alpha, relative, 'changed\n'), /symlink|unsafe path|replaced or removed/);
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

    symlinkSync(beta.cachePath('nested/value'), alpha.cachePath('final'));
    assert.throws(() => readGeneratedText(alpha, '.cache/alpha/final'), /symlink|unsafe path|replaced or removed/);
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative: '.cache/alpha/final', data: 'changed\n' }]), /symlink|unsafe path|replaced or removed/);
    rmSync(join(alpha.cache, 'final'));

    rmSync(alpha.cachePath('nested'), { recursive: true });
    symlinkSync(beta.cachePath('nested'), alpha.cachePath('nested'));
    assert.throws(() => readGeneratedText(alpha, '.cache/alpha/nested/value'), /symlink|unsafe path|replaced or removed/);
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative: '.cache/alpha/nested/value', data: 'changed\n' }]), /symlink|unsafe path|replaced or removed/);
    assert.equal(readFileSync(beta.cachePath('nested/value'), 'utf8'), 'beta\n');

    rmSync(alpha.cache, { recursive: true });
    symlinkSync(beta.cache, alpha.cache);
    assert.throws(() => readGeneratedText(alpha, '.cache/alpha/nested/value'), /symlink|unsafe path|replaced or removed/);
    assert.throws(() => writeGeneratedFiles(alpha, [{ relative: '.cache/alpha/new', data: 'changed\n' }]), /symlink|unsafe path|replaced or removed/);
    assert.equal(readFileSync(beta.cachePath('nested/value'), 'utf8'), 'beta\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('same-city generated publications serialize complete generations across processes', { timeout: 30000 }, async () => {
  const { root, alpha } = fixture();
  const workers = join(root, 'workers');
  const go = join(root, 'go');
  const worker = join(root, 'publish-worker.mjs');
  const count = 8;
  try {
    mkdirSync(workers);
    mkdirSync(alpha.build, { recursive: true });
    mkdirSync(alpha.cache, { recursive: true });
    writeFileSync(worker, `
import { existsSync, writeFileSync } from 'node:fs';
import { cityContext, writeGeneratedFiles } from ${JSON.stringify(pathToFileURL(resolve('scripts/lib/city.mts')).href)};
const [root, generation, ready, go] = process.argv.slice(2);
const context = cityContext('alpha', root);
writeFileSync(ready, generation);
while (!existsSync(go)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
const files = ['build/alpha/data/districts.geojson', '.cache/alpha/map.pmtiles', '.cache/alpha/streets.json', '.cache/alpha/shapes.json', '.cache/alpha/dev-assets.tag'];
for (let round = 0; round < 3; round++) writeGeneratedFiles(context, files.map((relative) => ({ relative, data: generation + '\\n' })));
`);
    const children = Array.from({ length: count }, (_, index) => {
      const generation = `generation-${index}`;
      const ready = join(workers, String(index));
      const child = spawn(process.execPath, [worker, root, generation, ready, go], { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      return { child, stderr: () => stderr };
    });
    const deadline = Date.now() + 10000;
    while (readdirSync(workers).length !== count) {
      if (Date.now() > deadline) assert.fail('workers did not reach the publication barrier');
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
    }
    writeFileSync(go, 'go');
    const results = await Promise.all(children.map(({ child, stderr }) => new Promise((resolvePromise) => {
      child.on('exit', (code) => resolvePromise({ code, stderr: stderr() }));
    })));
    assert.deepEqual(results.filter(({ code }) => code !== 0), []);
    const files = ['build/alpha/data/districts.geojson', '.cache/alpha/map.pmtiles', '.cache/alpha/streets.json', '.cache/alpha/shapes.json', '.cache/alpha/dev-assets.tag'];
    const generations = new Set(files.map((relative) => readFileSync(join(root, relative), 'utf8')));
    assert.equal(generations.size, 1, [...generations].join(', '));
    assert.equal(readdirSync(alpha.cache).some((name) => /\.(?:tmp|bak)$|\.generated-publication\.lock/.test(name)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('generated publication locks remain city-specific', () => {
  const { root, alpha, beta } = fixture();
  try {
    mkdirSync(alpha.cache, { recursive: true });
    mkdirSync(beta.cache, { recursive: true });
    const held = acquireBuildLock(alpha.cachePath('.generated-publication.lock'), { timeout: 1000 });
    try {
      writeGeneratedFiles(beta, [{ relative: '.cache/beta/value', data: 'beta\n' }]);
    } finally {
      held.release();
    }
    assert.equal(readGeneratedText(beta, '.cache/beta/value'), 'beta\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('generated reads and writes reject ordinary generated-root replacement after identity is established', () => {
  for (const kind of ['cache', 'build']) {
    const { root, alpha } = fixture();
    const generatedRoot = alpha[kind];
    const relative = kind === 'cache' ? '.cache/alpha/value' : 'build/alpha/value';
    try {
      mkdirSync(generatedRoot, { recursive: true });
      writeFileSync(alpha.generatedPath(relative), 'original\n');
      assert.equal(readGeneratedText(alpha, relative), 'original\n');

      renameSync(generatedRoot, `${generatedRoot}.old`);
      mkdirSync(generatedRoot, { recursive: true });
      writeFileSync(join(generatedRoot, 'value'), 'replacement\n');

      assert.throws(() => readGeneratedText(alpha, relative), /replaced|identity|unsafe path/);
      assert.throws(() => writeGeneratedFiles(alpha, [{ relative, data: 'changed\n' }]), /replaced|identity|unsafe path/);
      assert.equal(readFileSync(join(generatedRoot, 'value'), 'utf8'), 'replacement\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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

test('no-clobber publication preserves an exact-boundary concurrent target', () => {
  const { root, alpha } = fixture();
  try {
    const first = join(alpha.cityRoot, 'learn/played.json');
    const second = join(alpha.cityRoot, 'learn/second.json');
    writeFileSync(second, 'second-old\n');
    const before = [first, second].map((path) => ({ bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }));
    let fired = false;
    assert.throws(() => writeCityFiles(alpha, [
      { relative: 'learn/played.json', data: 'first-new\n' },
      { relative: 'learn/second.json', data: 'second-new\n' },
    ], {
      beforePublish: (relative) => {
        if (relative === 'learn/second.json') {
          fired = true;
          writeFileSync(second, 'attacker\n', { flag: 'wx' });
        }
      },
    }), (error) => {
      assert.match(String(error), /publication failure; rollback failed/);
      assert.match(String(error), /recoverable backups preserved/);
      return true;
    });
    assert.equal(fired, true);
    assert.deepEqual(readFileSync(first), before[0].bytes);
    assert.equal(statSync(first, { bigint: true }).mtimeNs, before[0].mtimeNs);
    assert.equal(readFileSync(second, 'utf8'), 'attacker\n');
    const residue = readdirSync(join(alpha.cityRoot, 'learn')).filter((name) => /\.(?:tmp|bak|displaced)$/.test(name));
    const backups = residue.filter((name) => name.endsWith('.bak'));
    assert.equal(backups.length, 1);
    assert.deepEqual(readFileSync(join(alpha.cityRoot, 'learn', backups[0])), before[1].bytes);
    assert.deepEqual(residue, backups);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('expected preimages reject target mutation during publication and restore originals', () => {
  const { root, alpha } = fixture();
  try {
    const first = join(alpha.cityRoot, 'learn/played.json');
    const second = join(alpha.cityRoot, 'learn/second.json');
    writeFileSync(second, 'second-old\n');
    const before = [first, second].map((path) => ({ bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }));
    let failure;
    assert.throws(() => writeCityFiles(alpha, [
      { relative: 'learn/played.json', data: 'first-new\n' },
      { relative: 'learn/second.json', data: 'second-new\n' },
    ], {
      expectedPreimages: { 'learn/played.json': before[0].bytes, 'learn/second.json': before[1].bytes },
      afterPublish: (_relative, published) => { if (published === 1) writeFileSync(second, 'attacker\n'); },
    }), (error) => {
      failure = error;
      assert.match(String(error), /publication failure; rollback failed/);
      assert.match(String(error), /recovery artifacts preserved/);
      return true;
    });
    assert.deepEqual(readFileSync(first), before[0].bytes);
    assert.equal(statSync(first, { bigint: true }).mtimeNs, before[0].mtimeNs);
    assert.equal(readFileSync(second, 'utf8'), 'attacker\n');
    const recoveries = String(failure).match(/recovery artifacts preserved: ([^\n]+)/)?.[1].split(', ');
    assert.equal(recoveries?.length, 2);
    assert.deepEqual(readFileSync(recoveries[1]), before[1].bytes);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('expected preimage staging preserves a target created after backup capture', () => {
  const { root, alpha } = fixture();
  try {
    const target = join(alpha.cityRoot, 'learn/played.json');
    const original = readFileSync(target);
    let fired = false;
    assert.throws(() => writeCityFiles(alpha, [{ relative: 'learn/played.json', data: 'new\n' }], {
      expectedPreimages: { 'learn/played.json': original },
      afterBackup: () => {
        fired = true;
        writeFileSync(target, 'concurrent\n', { flag: 'wx' });
      },
    }), (error) => {
      assert.match(String(error), /publication failure; rollback failed/);
      assert.match(String(error), /recoverable backups preserved/);
      return true;
    });
    assert.equal(fired, true);
    assert.equal(readFileSync(target, 'utf8'), 'concurrent\n');
    const backups = readdirSync(join(alpha.cityRoot, 'learn')).filter((name) => name.endsWith('.bak'));
    assert.equal(backups.length, 1);
    assert.deepEqual(readFileSync(join(alpha.cityRoot, 'learn', backups[0])), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('parent replacement after staging leaves the replacement untouched and reports durable recovery bytes', () => {
  const { root, alpha } = fixture();
  const originalParent = join(alpha.cityRoot, 'learn');
  const movedParent = join(alpha.cityRoot, 'learn.original');
  try {
    const target = join(originalParent, 'played.json');
    const original = readFileSync(target);
    let fired = false;
    let failure;
    assert.throws(() => writeCityFiles(alpha, [{ relative: 'learn/played.json', data: 'new\n' }], {
      beforePublish: () => {
        fired = true;
        renameSync(originalParent, movedParent);
        mkdirSync(originalParent);
        writeFileSync(join(originalParent, 'sentinel'), 'replacement\n');
      },
    }), (error) => {
      failure = error;
      assert.match(String(error), /parent.*identity|replaced/);
      assert.match(String(error), /recovery artifacts preserved/);
      return true;
    });
    assert.equal(fired, true);
    assert.deepEqual(readdirSync(originalParent), ['sentinel']);
    assert.equal(readFileSync(join(originalParent, 'sentinel'), 'utf8'), 'replacement\n');
    const recovery = String(failure).match(/recovery artifacts preserved: ([^\n]+)/)?.[1].split(', ')[0];
    assert.ok(recovery);
    assert.equal(recovery.startsWith(`${alpha.cityRoot}/`), true);
    assert.deepEqual(readFileSync(recovery), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('backup inode mutation never restores corrupted bytes and preserves durable recovery bytes', () => {
  const { root, alpha } = fixture();
  const target = join(alpha.cityRoot, 'learn/played.json');
  const original = readFileSync(target);
  const descriptor = openSync(target, 'r+');
  try {
    let failure;
    assert.throws(() => writeCityFiles(alpha, [{ relative: 'learn/played.json', data: 'new\n' }], {
      expectedPreimages: { 'learn/played.json': original },
      afterBackup: () => writeFileSync(descriptor, 'corrupted backup bytes\n'),
    }), (error) => {
      failure = error;
      assert.match(String(error), /backup.*changed|identity/);
      assert.match(String(error), /recovery artifacts preserved/);
      return true;
    });
    assert.deepEqual(readFileSync(target), original);
    const recovery = String(failure).match(/recovery artifacts preserved: ([^\n]+)/)?.[1].split(', ')[0];
    assert.ok(recovery);
    assert.equal(recovery.startsWith(`${alpha.cityRoot}/`), true);
    assert.deepEqual(readFileSync(recovery), original);
    assert.equal(readdirSync(join(alpha.cityRoot, 'learn')).some((name) => name.endsWith('.bak') && readFileSync(join(alpha.cityRoot, 'learn', name)).includes('corrupted backup bytes')), true);
  } finally {
    closeSync(descriptor);
    rmSync(root, { recursive: true, force: true });
  }
});

test('ordinary readback failures restore exact bytes and mtimeNs without transaction residue', () => {
  const { root, alpha } = fixture();
  try {
    const first = join(alpha.cityRoot, 'learn/played.json');
    const second = join(alpha.cityRoot, 'learn/second.json');
    writeFileSync(second, 'second-old\n');
    const before = [first, second].map((path) => ({ bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }));
    assert.throws(() => writeCityFiles(alpha, [
      { relative: 'learn/played.json', data: 'first-new\n' },
      { relative: 'learn/second.json', data: 'second-new\n' },
    ], { verify: () => {
      assert.equal(readFileSync(first, 'utf8'), 'first-new\n');
      assert.equal(readFileSync(second, 'utf8'), 'second-new\n');
      throw new Error('injected publication readback failure');
    } }), /injected publication readback failure/);
    [first, second].forEach((path, index) => {
      assert.deepEqual(readFileSync(path), before[index].bytes);
      assert.equal(statSync(path, { bigint: true }).mtimeNs, before[index].mtimeNs);
    });
    assert.equal(readdirSync(alpha.cityRoot, { recursive: true }).some((name) => /\.(?:tmp|bak|displaced|recovery)(?:$|\/)/.test(String(name))), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('commit validation rejects an overwritten earlier publication and preserves external bytes', () => {
  const { root, alpha } = fixture();
  try {
    const first = join(alpha.cityRoot, 'learn/played.json');
    const second = join(alpha.cityRoot, 'learn/second.json');
    writeFileSync(second, 'second-old\n');
    const original = readFileSync(first);
    let failure;
    assert.throws(() => writeCityFiles(alpha, [
      { relative: 'learn/played.json', data: 'first-new\n' },
      { relative: 'learn/second.json', data: 'second-new\n' },
    ], {
      afterPublish: (relative) => {
        if (relative === 'learn/played.json') writeFileSync(first, 'external\n');
      },
    }), (error) => {
      failure = error;
      assert.match(String(error), /published target learn\/played\.json bytes changed/);
      assert.match(String(error), /rollback failed for learn\/played\.json/);
      assert.match(String(error), /recovery artifacts preserved/);
      return true;
    });
    assert.equal(readFileSync(first, 'utf8'), 'external\n');
    assert.equal(readFileSync(second, 'utf8'), 'second-old\n');
    const recoveries = String(failure).match(/recovery artifacts preserved: ([^\n]+)/)?.[1].split(', ');
    assert.equal(recoveries?.length, 2);
    assert.deepEqual(readFileSync(recoveries[0]), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('backup validation precedes cleanup so rollback never loses an earlier original', () => {
  const { root, alpha } = fixture();
  try {
    const first = join(alpha.cityRoot, 'learn/played.json');
    const second = join(alpha.cityRoot, 'learn/second.json');
    writeFileSync(second, 'second-old\n');
    const before = [first, second].map((path) => ({ bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }));
    assert.throws(() => writeCityFiles(alpha, [
      { relative: 'learn/played.json', data: 'first-new\n' },
      { relative: 'learn/second.json', data: 'second-new\n' },
    ], {
      verify: () => {
        const backup = readdirSync(join(alpha.cityRoot, 'learn')).find((name) => name.startsWith('.second.json.') && name.endsWith('.bak'));
        assert.ok(backup);
        rmSync(join(alpha.cityRoot, 'learn', backup));
      },
    }));
    assert.deepEqual(readFileSync(first), before[0].bytes);
    assert.equal(statSync(first, { bigint: true }).mtimeNs, before[0].mtimeNs);
    assert.deepEqual(readFileSync(second), before[1].bytes);
  } finally { rmSync(root, { recursive: true, force: true }); }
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
