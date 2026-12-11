import { readJson } from '../args.mts';
import { explicitPath, readCityJson, readGeneratedJson } from '../city.mts';
import type { CityContext } from '../city.mts';
import { readCityBbox } from '../bbox.mts';
import type { Inputs } from '../../../src/types/data.ts';

export type Fail = (problem: string) => void;

type Overrides = { places?: string, core?: string, pending?: string, days?: string };

export function readInputs(context: CityContext, files: Overrides): Inputs {
  const selected = (override: string | undefined, relative: string) => override === undefined ? readCityJson(context, relative) : readJson(explicitPath(context, override));
  return {
    districts: readGeneratedJson(context, `build/${context.config.id}/data/districts.geojson`),
    places: selected(files.places, 'places/places.json'),
    bridges: readCityJson(context, 'learn/bridges.json'),
    streets: readCityJson(context, 'learn/streets.json'),
    about: readCityJson(context, 'learn/about.json'),
    streetIndex: readGeneratedJson(context, `.cache/${context.config.id}/streets.json`),
    core: selected(files.core, 'learn/core.json'),
    pending: selected(files.pending, 'learn/pending.json'),
    sources: readCityJson(context, 'learn/sources.json'),
    shapes: readGeneratedJson(context, `.cache/${context.config.id}/shapes.json`),
    longlist: readCityJson(context, 'places/longlist.json'),
    bbox: readCityBbox(context),
    regions: readCityJson(context, 'learn/regions.json'),
    days: selected(files.days, 'learn/days.json'),
  };
}
