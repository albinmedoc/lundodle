import { roundCoords, shapeOr } from './shapes.mts';
import type { Item } from '../../../src/types/game.ts';
import type { Inputs, Shapes } from '../../../src/types/data.ts';
import type { Fail } from './inputs.mts';

export function bridgeItems(bridgesDoc: Inputs['bridges'], shapes: Shapes['shapes'], fail: Fail): Item[] {
  return bridgesDoc.bridges.map((b) => {
    if (b.lat == null || b.lon == null) fail(`${b.name}: bridge without coordinates`);
    return {
      name: b.name,
      kind: 'bridge',
      label: 'Bro',
      point: roundCoords([b.lon, b.lat]),
      geometry: shapeOr(shapes, 'bridge', b.name, [b.lon, b.lat]),
      about: b.description ?? null,
      source: b.source ?? null,
    };
  });
}
