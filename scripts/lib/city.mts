import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CityConfig, GameCityConfig } from '../../types/city.ts';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

function existingAncestor(path: string): string {
  while (true) {
    try {
      lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(path);
      if (parent === path) throw error;
      path = parent;
      continue;
    }
    return realpathSync(path);
  }
}

function safePath(root: string, relative: string): string {
  const out = resolve(root, relative);
  const unsafe = () => { throw new Error(`unsafe path: ${relative}`); };
  if (/^(?:[A-Za-z]:[\\/]|[\\/])/.test(relative) || relative.split(/[\\/]/).includes('..') || !out.startsWith(`${root}${sep}`)) unsafe();
  let realRoot: string;
  let ancestor: string;
  try {
    realRoot = realpathSync(root);
    ancestor = existingAncestor(out);
  } catch {
    return unsafe();
  }
  if (ancestor !== realRoot && !ancestor.startsWith(`${realRoot}${sep}`)) unsafe();
  return out;
}

const TOP = ['id', 'productName', 'cityName', 'domain', 'repository', 'locale', 'seedNamespace', 'ogImageAlt', 'dates', 'map', 'features'];
const DATES = ['epoch', 'launch', 'spaced'];
const MAP = ['file', 'minZoom', 'maxZoom'];
const FEATURES = ['handmadeDays'];

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function exact(value: unknown, field: string, fields: string[]): Record<string, unknown> {
  const found = object(value, field);
  for (const key of Object.keys(found)) if (!fields.includes(key)) throw new Error(`unknown field: ${field === 'city' ? '' : `${field}.`}${key}`);
  for (const key of fields) if (!(key in found)) throw new Error(`missing field: ${field === 'city' ? '' : `${field}.`}${key}`);
  return found;
}

function validLocale(value: string): boolean {
  try { return new Intl.Locale(value).toString() === value; } catch { return false; }
}

function validDomain(value: string): boolean {
  return value.length <= 253 && value.includes('.') && value.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}

function validRepository(value: string): boolean {
  const parts = value.split('/');
  return parts.length === 2 && parts.every((part) => /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(part));
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validateCity(value: unknown): CityConfig {
  const city = exact(value, 'city', TOP);
  const dates = exact(city.dates, 'dates', DATES);
  const map = exact(city.map, 'map', MAP);
  const features = exact(city.features, 'features', FEATURES);
  for (const field of ['id', 'productName', 'cityName', 'domain', 'repository', 'locale', 'seedNamespace', 'ogImageAlt']) {
    if (typeof city[field] !== 'string' || !city[field]) throw new Error(`${field} must be a non-empty string`);
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(city.id as string)) throw new Error('id must be a safe city id');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(city.seedNamespace as string)) throw new Error('seedNamespace must be a safe identifier');
  if (!validLocale(city.locale as string)) throw new Error('locale must be a canonical language tag');
  if (!validDomain(city.domain as string)) throw new Error('domain must be a hostname');
  if (!validRepository(city.repository as string)) throw new Error('repository must be owner/name');
  for (const field of DATES) {
    if (typeof dates[field] !== 'string' || !validDate(dates[field] as string)) throw new Error(`dates.${field} must be a valid YYYY-MM-DD date`);
  }
  const [epoch, launch, spaced] = DATES.map((field) => dates[field] as string);
  if (!(epoch < launch && launch < spaced)) throw new Error('date order must be epoch, launch, spaced');
  if (typeof map.file !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.pmtiles$/.test(map.file)) throw new Error('map.file must be a safe PMTiles filename');
  const minZoom = map.minZoom;
  const maxZoom = map.maxZoom;
  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || (minZoom as number) < 0 || (maxZoom as number) > 24 || (minZoom as number) > (maxZoom as number)) {
    throw new Error('map zoom must be ordered integers from 0 to 24');
  }
  if (typeof features.handmadeDays !== 'boolean') throw new Error('features.handmadeDays must be a boolean');
  return value as CityConfig;
}

export type CityContext = {
  config: CityConfig;
  root: string;
  build: string;
  cache: string;
  path: (relative: string) => string;
};

export function gameCityConfig(city: CityConfig): GameCityConfig {
  const { id, productName, seedNamespace, dates } = city;
  return { id, productName, seedNamespace, dates: { ...dates } };
}

export function cityContext(id: string, root = ROOT): CityContext {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error(`invalid city id: ${id}`);
  root = realpathSync(resolve(root));
  const cityRoot = safePath(root, `cities/${id}`);
  const candidate = safePath(root, `cities/${id}/city.json`);
  if (!existsSync(candidate)) throw new Error(`unknown city: ${id}`);
  const file = safePath(cityRoot, 'city.json');
  const config = validateCity(JSON.parse(readFileSync(file, 'utf8')));
  if (config.id !== id) throw new Error(`city id ${config.id} does not match ${id}`);
  return {
    config,
    root,
    build: safePath(root, 'build'),
    cache: safePath(root, 'data/cache'),
    path: (relative) => safePath(root, relative),
  };
}
