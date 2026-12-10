import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../scripts/released-cities.mjs', import.meta.url);

function run(root) {
  return spawnSync(process.execPath, [SCRIPT.pathname, '--root', root], { encoding: 'utf8' });
}

test('released-city discovery accepts pretty JSON and emits compact JSON', () => {
  const root = mkdtempSync(join(tmpdir(), 'released-cities-'));
  try {
    mkdirSync(join(root, 'cities'), { recursive: true });
    cpSync(new URL('../cities/malmo', import.meta.url), join(root, 'cities', 'malmo'), { recursive: true });
    writeFileSync(join(root, 'cities', 'released.json'), '[\n  "malmo"\n]\n');
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '["malmo"]\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('released-city discovery fails closed for invalid sources', () => {
  const cases = [
    ['malformed JSON', '{'],
    ['non-array JSON', '{}'],
    ['empty array', '[]'],
    ['duplicate IDs', '["malmo","malmo"]'],
    ['unsafe IDs', '["malmo; echo owned"]'],
    ['missing profiles', '["lund"]'],
    ['too many cities', JSON.stringify(Array.from({ length: 101 }, (_, index) => `city-${index}`))],
  ];
  for (const [name, source] of cases) {
    const root = mkdtempSync(join(tmpdir(), 'released-cities-'));
    try {
      mkdirSync(join(root, 'cities'), { recursive: true });
      cpSync(new URL('../cities/malmo', import.meta.url), join(root, 'cities', 'malmo'), { recursive: true });
      writeFileSync(join(root, 'cities', 'released.json'), source);
      const result = run(root);
      assert.notEqual(result.status, 0, `${name} unexpectedly passed`);
      assert.equal(result.stdout, '', `${name} emitted an unsafe partial result`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
