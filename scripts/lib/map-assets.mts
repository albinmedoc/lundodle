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
  return {
    cityId: context.config.id,
    cityName: context.config.cityName,
    bbox: bboxFor(context),
    source: context.cachePath('sweden-latest.osm.pbf'),
    clip: context.cachePath('map.osm.pbf'),
    planetiler: context.cachePath('planetiler.jar'),
    map: context.cachePath('map.pmtiles'),
    districts: context.buildPath('data/districts.geojson'),
    streets: context.cachePath('streets.json'),
    shapes: context.cachePath('shapes.json'),
    cache: context.cache,
    build: context.build,
  };
}
