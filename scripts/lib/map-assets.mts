import type { CityContext } from './city.mts';
import { readCityBbox } from './bbox.mts';

export function mapAssets(context: CityContext) {
  const cache = `.cache/${context.config.id}`;
  const build = `build/${context.config.id}`;
  return {
    cityId: context.config.id,
    cityName: context.config.cityName,
    bbox: readCityBbox(context).bbox,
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
