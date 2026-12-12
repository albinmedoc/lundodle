import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'description-atomic-'));
  cpSync('cities/malmo', join(root, 'cities/malmo'), { recursive: true });
  const dir = join(root, 'cities/malmo/places/descriptions');
  mkdirSync(dir, { recursive: true });
  const placeFile = join(root, 'cities/malmo/places/places.json');
  const place = JSON.parse(readFileSync(placeFile, 'utf8')).places[0];
  writeFileSync(join(dir, 'fixture.json'), JSON.stringify([{ name: place.name, text: 'Atomisk beskrivning.', source: 'https://example.test' }]));
  writeFileSync(join(dir, 'fixture.check.json'), JSON.stringify([{ name: place.name, ok: true }]));
  writeFileSync(join(dir, 'fixture.verdict.json'), JSON.stringify([{ name: place.name, verdict: 'supported' }]));
  return { root, placeFile, streetsFile: join(root, 'cities/malmo/learn/streets.json') };
}

const snapshot = (file) => ({ bytes: readFileSync(file), mtimeMs: statSync(file).mtimeMs });

function run(root, env = {}, script = 'scripts/descriptions-merge.mjs') {
  return execFileSync(process.execPath, [resolve(script), '--city', 'malmo', '--city-root', root], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: 'pipe',
  });
}

test('descriptions merge validates every selected output before the first write', () => {
  const { root, placeFile, streetsFile } = fixture();
  try {
    const before = snapshot(placeFile);
    writeFileSync(streetsFile, '{ malformed later input');
    assert.throws(() => run(root));
    const after = snapshot(placeFile);
    assert.deepEqual(after.bytes, before.bytes);
    assert.equal(after.mtimeMs, before.mtimeMs);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('descriptions factcheck validates every selected output before the first write', () => {
  const { root, placeFile, streetsFile } = fixture();
  try {
    const descriptions = join(root, 'cities/malmo/places/descriptions');
    const factcheck = join(root, 'cities/malmo/places/factcheck');
    mkdirSync(factcheck, { recursive: true });
    const entry = JSON.parse(readFileSync(join(descriptions, 'fixture.json'), 'utf8'))[0];
    writeFileSync(join(factcheck, 'batch-1.json'), JSON.stringify([{ name: entry.name, kind: 'landmark', text: 'Old.', source: null }]));
    writeFileSync(join(factcheck, 'out-1.json'), JSON.stringify([{ name: entry.name, verdict: 'fix', text: 'Factchecked.', source: 'https://example.test' }]));
    const before = snapshot(placeFile);
    writeFileSync(streetsFile, '{ malformed later input');
    assert.throws(() => run(root, {}, 'scripts/descriptions-factcheck.mjs'));
    const after = snapshot(placeFile);
    assert.deepEqual(after.bytes, before.bytes);
    assert.equal(after.mtimeMs, before.mtimeMs);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('descriptions factcheck resets pending landmark promotion verification', () => {
  const { root } = fixture();
  try {
    const pendingFile = join(root, 'cities/malmo/learn/pending.json');
    const pending = JSON.parse(readFileSync(pendingFile, 'utf8'));
    pending.landmarks.push({ name: 'Kontrollplatsen', category: 'torg', description: 'Gammal.', source: null, verified: true });
    writeFileSync(pendingFile, `${JSON.stringify(pending, null, 2)}\n`);
    const factcheck = join(root, 'cities/malmo/places/factcheck');
    mkdirSync(factcheck, { recursive: true });
    writeFileSync(join(factcheck, 'batch-1.json'), JSON.stringify([{ name: 'Kontrollplatsen', kind: 'landmark', text: 'Gammal.', source: null }]));
    writeFileSync(join(factcheck, 'out-1.json'), JSON.stringify([{ name: 'Kontrollplatsen', verdict: 'fix', text: 'Faktagranskad.', source: 'https://example.test' }]));
    run(root, {}, 'scripts/descriptions-factcheck.mjs');
    const updated = JSON.parse(readFileSync(pendingFile, 'utf8')).landmarks.find((entry) => entry.name === 'Kontrollplatsen');
    assert.deepEqual(updated, { name: 'Kontrollplatsen', category: 'torg', description: 'Faktagranskad.', source: 'https://example.test', verified: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('descriptions merge rolls back all outputs when publication fails', () => {
  const { root, placeFile } = fixture();
  try {
    const pendingFile = join(root, 'cities/malmo/learn/pending.json');
    const before = new Map([placeFile, pendingFile].map((file) => [file, snapshot(file)]));
    assert.throws(() => run(root, { CITY_IO_FAIL_AFTER_PUBLICATIONS: '1' }));
    for (const [file, old] of before) {
      const after = snapshot(file);
      assert.deepEqual(after.bytes, old.bytes);
      assert.equal(after.mtimeMs, old.mtimeMs);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
