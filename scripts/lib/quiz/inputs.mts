import { readJson } from '../args.mts';
import { readCityJson } from '../city.mts';
import type { CityContext } from '../city.mts';
import type { Inputs } from '../../../types/data.ts';

export type Fail = (problem: string) => void;

type Overrides = { places?: string, core?: string, pending?: string, days?: string };

export function readInputs(context: CityContext, files: Overrides): Inputs {
  const selected = (override: string | undefined, relative: string) => override === undefined ? readCityJson(context, relative) : readJson(override);
  return {
    districts: readJson(context.path('build/data/districts.geojson')),
    places: selected(files.places, 'places/places.json'),
    bridges: readCityJson(context, 'learn/bridges.json'),
    streets: readCityJson(context, 'learn/streets.json'),
    about: readCityJson(context, 'learn/about.json'),
    streetIndex: readJson(context.path('data/cache/streets.json')),
    core: selected(files.core, 'learn/core.json'),
    pending: selected(files.pending, 'learn/pending.json'),
    sources: readCityJson(context, 'learn/sources.json'),
    shapes: readJson(context.path('data/cache/shapes.json')),
    longlist: readCityJson(context, 'places/longlist.json'),
    bbox: readCityJson(context, 'bbox.json'),
    regions: readCityJson(context, 'learn/regions.json'),
    days: selected(files.days, 'learn/days.json'),
  };
}
