import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import type { CityContext } from './city.mts';
import { explicitPath, readCityText } from './city.mts';
import { projectMapGeometry } from './map-geometry.mts';

export const PIPELINE = [
  'scripts/build-basemap.sh',
  'scripts/build-districts.mjs',
  'scripts/build-streets.mjs',
  'scripts/build-shapes.mjs',
];
const PIPELINE_SUPPORT = ['scripts/map-context.mjs'];

const MADE = /^(data|build|tools)\//;
const IMPORT = /from '(\.{1,2}\/[^']+)'/g;
const PATH = /(?:^|[\s'"`(=:,])(?:\.\/)?([a-z][\w-]*\/[\w./-]+\.\w+)/gm;

const CITY_INPUTS = ['bbox.json', 'learn/bridges.json', 'places/places.json'];
const DISCOVERY_PATH = 'places/discovery-landmarks.json';
const HISTORICAL_DISCOVERY_PATH = 'landmarks/landmarks.json';
const DISCOVERY_VALIDATOR_FRAGMENT = `  sourceLonglist(context, sourceMap(context, 'places/longlist.json', sourceObject(context, 'places/longlist.json'), 'categories'));
  sourceNamed(context, '${DISCOVERY_PATH}', 'landmarks', sourceArray(context, '${DISCOVERY_PATH}', sourceObject(context, '${DISCOVERY_PATH}'), 'landmarks'));
  const references: Record<string, Set<string>> = {`;
const HISTORICAL_DISCOVERY_VALIDATOR_FRAGMENT = DISCOVERY_VALIDATOR_FRAGMENT.replaceAll(DISCOVERY_PATH, HISTORICAL_DISCOVERY_PATH);

export function sources(context: CityContext): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    file = relative(context.root, resolve(context.root, file));
    if (seen.has(file)) return;
    seen.add(file);
    const cityPrefix = `cities/${context.config.id}/`;
    const text = file.startsWith(cityPrefix) ? readCityText(context, file.slice(cityPrefix.length)) : readFileSync(explicitPath(context, context.path(file)), 'utf8');
    for (const [, rel] of text.matchAll(IMPORT)) visit(normalize(join(dirname(file), rel)));
    for (const [, path] of text.matchAll(PATH)) if (!MADE.test(path) && existsSync(explicitPath(context, context.path(path)))) visit(path);
  };
  [...PIPELINE, ...PIPELINE_SUPPORT].forEach(visit);
  CITY_INPUTS.forEach((file) => visit(relative(context.root, context.cityPath(file))));
  return [...seen].sort();
}

export const PROSE = ['description', 'source', 'verified', 'why'];
const BOUNDS = ['west', 'south', 'east', 'north'];

function selected(value: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((field) => Object.hasOwn(value, field)).map((field) => [field, value[field]]));
}

export function devAssetPaths(context: CityContext): string[] {
  const id = context.config.id;
  return [
    `build/${id}/data/districts.geojson`,
    `.cache/${id}/map.pmtiles`,
    `.cache/${id}/streets.json`,
    `.cache/${id}/shapes.json`,
  ];
}

export function devAssetsArchiveName(context: CityContext): string {
  return `dev-assets-${context.config.id}.tar.gz`;
}

export function read(file: string, text = readFileSync(file, 'utf8')): string {
  if (file === 'scripts/lib/city-source-content.mts') {
    const fragments = text.split(DISCOVERY_VALIDATOR_FRAGMENT);
    if (fragments.length !== 2) throw new Error('dev-assets: expected discovery validator fragment exactly once');
    return fragments.join(HISTORICAL_DISCOVERY_VALIDATOR_FRAGMENT);
  }
  if (!file.endsWith('.json')) return text;
  const value = JSON.parse(text);
  if (file === 'bbox.json') return JSON.stringify({ bbox: selected(value.bbox, BOUNDS) });
  if (file === 'places/places.json') return JSON.stringify({ places: projectMapGeometry({ places: value.places, bridges: [] }).places });
  if (file === 'learn/bridges.json') return JSON.stringify({ bridges: projectMapGeometry({ places: [], bridges: value.bridges }).bridges });
  return text;
}

export function devAssetsTag(context: CityContext): string {
  const hash = createHash('sha256');
  const { id, locale, map } = context.config;
  hash.update(JSON.stringify({ id, locale, minZoom: map.minZoom, maxZoom: map.maxZoom })).update('\0');
  const cityPrefix = `cities/${context.config.id}/`;
  for (const file of sources(context)) {
    const cityFile = file.startsWith(cityPrefix) ? file.slice(cityPrefix.length) : undefined;
    const text = cityFile === undefined ? readFileSync(explicitPath(context, context.path(file)), 'utf8') : readCityText(context, cityFile);
    hash.update(`${file}\0`).update(read(cityFile ?? file, text)).update('\0');
  }
  return `dev-assets-${context.config.id}-${hash.digest('hex').slice(0, 12)}`;
}
