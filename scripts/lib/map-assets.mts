import type { CityContext } from './city.mts';
import { readCityJson } from './city.mts';

type Bbox = { west: number, south: number, east: number, north: number };

function bboxFor(context: CityContext): Bbox {
  const value = readCityJson(context, 'bbox.json')?.bbox;
  if (!value || typeof value !== 'object') throw new Error('bbox.json bbox must be an object');
  const bbox = value as Record<string, unknown>;
  for (const field of ['west', 'south', 'east', 'north']) {
    if (typeof bbox[field] !== 'number' || !Number.isFinite(bbox[field])) throw new Error(`bbox.${field} must be a finite number`);
  }
  if ((bbox.west as number) >= (bbox.east as number) || (bbox.south as number) >= (bbox.north as number)) throw new Error('bbox coordinates must be ordered');
  return bbox as Bbox;
}

export function mapAssets(context: CityContext) {
  const cache = `.cache/${context.config.id}`;
  const build = `build/${context.config.id}`;
  return {
    cityId: context.config.id,
    cityName: context.config.cityName,
    bbox: bboxFor(context),
    source: `${cache}/sweden-latest.osm.pbf`,
    clip: `${cache}/map.osm.pbf`,
    planetiler: `${cache}/planetiler.jar`,
    map: `${cache}/map.pmtiles`,
    districts: `${build}/data/districts.geojson`,
    streets: `${cache}/streets.json`,
    shapes: `${cache}/shapes.json`,
    cache,
    build,
  };
}
