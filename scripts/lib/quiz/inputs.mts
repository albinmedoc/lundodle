import { readJson } from '../args.mts';
import type { CityContext } from '../city.mts';
import type { Inputs } from '../../../types/data.ts';

export type Fail = (problem: string) => void;

export function readInputs(context: CityContext, files: { places: string, core: string, pending: string, days: string }): Inputs {
  return {
    districts: readJson(context.path('build/data/districts.geojson')),
    places: readJson(files.places),
    bridges: readJson(context.cityPath('learn/bridges.json')),
    streets: readJson(context.cityPath('learn/streets.json')),
    about: readJson(context.cityPath('learn/about.json')),
    streetIndex: readJson(context.path('data/cache/streets.json')),
    core: readJson(files.core),
    pending: readJson(files.pending),
    sources: readJson(context.cityPath('learn/sources.json')),
    shapes: readJson(context.path('data/cache/shapes.json')),
    longlist: readJson(context.cityPath('places/longlist.json')),
    bbox: readJson(context.cityPath('bbox.json')),
    regions: readJson(context.cityPath('learn/regions.json')),
    days: readJson(files.days),
  };
}
