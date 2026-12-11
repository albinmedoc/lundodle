import { dissolve, interiorPoint } from '../geo.mjs';
import { roundCoords, simplifyPolygonal } from './shapes.mts';
import type { Item, Region } from '../../../src/types/game.ts';
import type { District, Inputs, Polygonal, Text } from '../../../src/types/data.ts';
import type { Fail } from './inputs.mts';

const REGION_SIMPLIFY_M = 20;

const text = (entry?: Text) => ({ about: entry?.text ?? null, source: entry?.source ?? null });

export const districtsByName = (districts: Inputs['districts']): Map<string, District> => new Map(districts.features.map((f) => [f.properties.name, f]));

export function areaItems(districts: Inputs['districts'], about: Inputs['about']): Item[] {
  return districts.features.map((f) => {
    const { name } = f.properties;
    return {
      name,
      kind: 'area',
      label: 'Delområde',
      point: roundCoords(interiorPoint(f.geometry)),
      geometry: simplifyPolygonal(f.geometry),
      ...text(about.areas[name]),
    };
  });
}

export function regionsOf(regionsDoc: Inputs['regions'], districtByName: Map<string, District>, fail: Fail): Region[] {
  return Object.entries(regionsDoc.regions).map(([name, members]) => {
    const parts = members.map((m) => districtByName.get(m)?.geometry);
    members.filter((m, i) => !parts[i]).forEach((m) => fail(`regions.json: ${name} has no delområde ${m}`));
    const outline = dissolve(parts.filter(Boolean) as Polygonal[]);
    return { name, point: roundCoords(interiorPoint(outline)), geometry: simplifyPolygonal(outline, REGION_SIMPLIFY_M) };
  });
}
