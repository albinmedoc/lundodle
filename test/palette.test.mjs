import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { PALETTE, paintFor } from '../src/app/palette.mts';
import { readJson } from '../scripts/lib/args.mts';

const STYLE = 'build/malmo/style.json';
test('every coloured basemap layer is recoloured by the palette', { skip: existsSync(STYLE) ? false : `${STYLE} is missing` }, () => {
  const { layers } = readJson(STYLE);
  for (const layer of layers) {
    if (!['fill', 'line', 'background', 'symbol'].includes(layer.type)) continue;
    assert.ok(Object.keys(paintFor(layer, PALETTE.map)).length, `the palette leaves ${layer.id} alone`);
  }
});
