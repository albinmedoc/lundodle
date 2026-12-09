import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import type { CityContext } from './city.mts';
import { explicitPath, readCityText } from './city.mts';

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

const CITY_INPUTS = ['bbox.json', 'learn/bridges.json', 'places/places.json', 'landmarks/landmarks.json'];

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
  if (!file.endsWith('.json')) return text;
  return JSON.stringify(JSON.parse(text), (key, value) => (PROSE.includes(key) ? undefined : value));
}

export function devAssetsTag(context: CityContext): string {
  const hash = createHash('sha256');
  const { id, locale, map } = context.config;
  hash.update(JSON.stringify({ id, locale, minZoom: map.minZoom, maxZoom: map.maxZoom })).update('\0');
  const cityPrefix = `cities/${context.config.id}/`;
  for (const file of sources(context)) {
    const text = file.startsWith(cityPrefix) ? readCityText(context, file.slice(cityPrefix.length)) : readFileSync(explicitPath(context, context.path(file)), 'utf8');
    hash.update(`${file}\0`).update(read(file, text)).update('\0');
  }
  return `dev-assets-${context.config.id}-${hash.digest('hex').slice(0, 12)}`;
}
