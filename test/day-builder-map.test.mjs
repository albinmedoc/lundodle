import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const metadata = (center) => ({ metadata: { 'lundodle:builder-center': center } });

test('day-builder style metadata supplies exact Malmö and Lund centers', async () => {
  const { builderCenter } = await import('../src/day-builder/style-metadata.ts');
  assert.deepEqual(builderCenter(metadata([13.0, 55.59])), [13.0, 55.59]);
  assert.deepEqual(builderCenter(metadata([13.2, 55.71])), [13.2, 55.71]);
});

test('day-builder rejects missing or malformed generated centers', async () => {
  const { builderCenter } = await import('../src/day-builder/style-metadata.ts');
  const cases = [
    [{}, /style metadata must be an object/],
    [{ metadata: null }, /style metadata must be an object/],
    [{ metadata: {} }, /style metadata lundodle:builder-center must be a longitude-latitude pair/],
    [metadata(null), /style metadata lundodle:builder-center must be a longitude-latitude pair/],
    [metadata([13.2]), /style metadata lundodle:builder-center must be a longitude-latitude pair/],
    [metadata([13.2, 55.71, 12]), /style metadata lundodle:builder-center must be a longitude-latitude pair/],
    [metadata(['13.2', 55.71]), /style metadata lundodle:builder-center longitude must be a finite number/],
    [metadata([13.2, Number.NaN]), /style metadata lundodle:builder-center latitude must be a finite number/],
    [metadata([180.0001, 55.71]), /style metadata lundodle:builder-center longitude must be between -180 and 180/],
    [metadata([13.2, -90.0001]), /style metadata lundodle:builder-center latitude must be between -90 and 90/],
  ];
  for (const [style, problem] of cases) assert.throws(() => builderCenter(style), problem);
});

test('day-builder map consumes generated metadata without a city runtime dependency or hardcoded Malmö center', () => {
  const source = readFileSync('src/day-builder/layers.ts', 'utf8');
  assert.match(source, /builderCenter\(style\)/);
  assert.doesNotMatch(source, /center:\s*\[13(?:\.0)?,\s*55\.59\]/);
  assert.doesNotMatch(source, /city\.json|cityId|city\.id/);
});
