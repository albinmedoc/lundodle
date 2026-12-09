import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDisplayString, validateDomain, validateGameCity, validateRepository, validateRuntimeCity, validateSafeIdentifier } from '../../app/city.mts';
import type { CityConfig, GameCityConfig, RuntimeCityConfig } from '../../types/city.ts';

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

function generatedPath(root: string, relative: string): string {
  try {
    if (lstatSync(root).isSymbolicLink()) throw new Error(`unsafe path (symlink root): ${relative}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`unsafe path: ${relative}`);
    throw error;
  }
  const out = safePath(root, relative);
  let current = root;
  for (const part of relative.split(/[\\/]/)) {
    current = resolve(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) throw new Error(`unsafe path (symlink): ${relative}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
  }
  return out;
}

const TOP = ['id', 'productName', 'cityName', 'domain', 'repository', 'storageNamespace', 'locale', 'seedNamespace', 'ogImageAlt', 'dates', 'map', 'features'];
const MAP = ['file', 'minZoom', 'maxZoom'];
const FEATURES = ['handmadeDays'];

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function exact(value: unknown, field: string, fields: string[]): Record<string, unknown> {
  const found = object(value, field);
  for (const key of Object.keys(found)) if (!fields.includes(key)) throw new Error(`unknown field: ${field === 'city' ? '' : `${field}.`}${key}`);
  for (const key of fields) if (!Object.hasOwn(found, key)) throw new Error(`missing field: ${field === 'city' ? '' : `${field}.`}${key}`);
  return found;
}

function validLocale(value: string): boolean {
  try { return new Intl.Locale(value).toString() === value; } catch { return false; }
}

function validateCity(value: unknown): CityConfig {
  const city = exact(value, 'city', TOP);
  const game = validateGameCity({ id: city.id, productName: city.productName, seedNamespace: city.seedNamespace, dates: city.dates });
  const map = exact(city.map, 'map', MAP);
  const features = exact(city.features, 'features', FEATURES);
  for (const field of ['domain', 'repository', 'storageNamespace', 'locale']) {
    if (typeof city[field] !== 'string' || !city[field]) throw new Error(`${field} must be a non-empty string`);
  }
  const cityName = validateDisplayString(city.cityName, 'cityName');
  const ogImageAlt = validateDisplayString(city.ogImageAlt, 'ogImageAlt');
  if (!validLocale(city.locale as string)) throw new Error('locale must be a canonical language tag');
  const domain = validateDomain(city.domain);
  const repository = validateRepository(city.repository);
  const storageNamespace = validateSafeIdentifier(city.storageNamespace, 'storageNamespace');
  if (typeof map.file !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.pmtiles$/.test(map.file)) throw new Error('map.file must be a safe PMTiles filename');
  const minZoom = map.minZoom;
  const maxZoom = map.maxZoom;
  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || (minZoom as number) < 0 || (maxZoom as number) > 24 || (minZoom as number) > (maxZoom as number)) {
    throw new Error('map zoom must be ordered integers from 0 to 24');
  }
  if (typeof features.handmadeDays !== 'boolean') throw new Error('features.handmadeDays must be a boolean');
  return { ...(value as CityConfig), ...game, domain, repository, storageNamespace, cityName, ogImageAlt, dates: game.dates };
}

export type CityContext = {
  config: CityConfig;
  root: string;
  cityRoot: string;
  build: string;
  cache: string;
  path: (relative: string) => string;
  cityPath: (relative: string) => string;
  buildPath: (relative: string) => string;
  cachePath: (relative: string) => string;
};

type CityWrite = { relative: string, data: string | Buffer };

function checkedCityPath(context: CityContext, relative: string): string {
  return generatedPath(context.cityRoot, relative);
}

export function readCityFile(context: CityContext, relative: string): Buffer {
  return readFileSync(checkedCityPath(context, relative));
}

export function readCityText(context: CityContext, relative: string): string {
  return readCityFile(context, relative).toString('utf8');
}

export function readCityJson(context: CityContext, relative: string): any {
  return JSON.parse(readCityText(context, relative));
}

export function cityFileExists(context: CityContext, relative: string): boolean {
  return existsSync(checkedCityPath(context, relative));
}

export function readCityDir(context: CityContext, relative: string): string[] {
  return readdirSync(checkedCityPath(context, relative));
}

export function writeCityFiles(context: CityContext, writes: CityWrite[]): void {
  const unique = new Set<string>();
  const staged: Array<{ relative: string, target: string, temp: string, backup: string | null, published: boolean }> = [];
  let publicationComplete = false;
  try {
    for (const { relative, data } of writes) {
      if (unique.has(relative)) throw new Error(`duplicate city write: ${relative}`);
      unique.add(relative);
      const target = checkedCityPath(context, relative);
      const parent = checkedCityPath(context, dirname(relative));
      mkdirSync(parent, { recursive: true });
      checkedCityPath(context, relative);
      const temp = resolve(parent, `.${basename(relative)}.${process.pid}.${randomUUID()}.tmp`);
      const entry = { relative, target, temp, backup: null, published: false };
      staged.push(entry);
      let fd: number | undefined;
      try {
        fd = openSync(temp, 'wx', 0o600);
        writeFileSync(fd, data);
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
    let published = 0;
    for (const entry of staged) {
      const target = checkedCityPath(context, entry.relative);
      if (target !== entry.target || dirname(realpathSync(entry.temp)) !== realpathSync(dirname(target))) throw new Error(`unsafe path: ${entry.relative}`);
      if (existsSync(target)) {
        entry.backup = resolve(dirname(target), `.${basename(target)}.${process.pid}.${randomUUID()}.bak`);
        renameSync(target, entry.backup);
      }
      checkedCityPath(context, entry.relative);
      renameSync(entry.temp, target);
      entry.published = true;
      published++;
      const failAfter = Number(process.env.CITY_IO_FAIL_AFTER_PUBLICATIONS ?? 0);
      if (failAfter && published >= failAfter) throw new Error('injected city publication failure');
    }
    publicationComplete = true;
    for (const entry of staged) if (entry.backup) rmSync(entry.backup, { force: true });
  } catch (error) {
    if (publicationComplete) throw error;
    const rollback: Error[] = [];
    const recoverable: string[] = [];
    for (const entry of staged.toReversed()) {
      try {
        checkedCityPath(context, entry.relative);
        if (entry.published) rmSync(entry.target, { force: true });
        if (entry.backup && existsSync(entry.backup)) {
          if (process.env.CITY_IO_FAIL_RESTORE === entry.relative) throw new Error(`injected city rollback restoration failure: ${entry.relative}`);
          renameSync(entry.backup, entry.target);
        }
      } catch (rollbackError) {
        rollback.push(rollbackError as Error);
        if (entry.backup && existsSync(entry.backup)) recoverable.push(entry.backup);
      }
    }
    if (rollback.length) {
      throw new AggregateError([error, ...rollback], `city publication failure; rollback failed for ${staged.filter((entry) => recoverable.includes(entry.backup ?? '')).map((entry) => entry.relative).join(', ')}; recoverable backups preserved: ${recoverable.join(', ')}`);
    }
    throw error;
  } finally {
    for (const entry of staged) {
      rmSync(entry.temp, { force: true });
    }
  }
}

export function writeCityText(context: CityContext, relative: string, data: string | Buffer): void {
  writeCityFiles(context, [{ relative, data }]);
}

export function gameCityConfig(city: CityConfig): GameCityConfig {
  const { id, productName, seedNamespace, dates } = city;
  return validateGameCity({ id, productName, seedNamespace, dates });
}

export function runtimeCityConfig(city: CityConfig): RuntimeCityConfig {
  const { id, productName, seedNamespace, dates, domain, repository, storageNamespace } = city;
  return validateRuntimeCity({ id, productName, seedNamespace, dates, domain, repository, storageNamespace });
}

export function cityContext(id: string, root = ROOT): CityContext {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error(`invalid city id: ${id}`);
  root = realpathSync(resolve(root));
  const cityRoot = generatedPath(root, `cities/${id}`);
  const candidate = safePath(root, `cities/${id}/city.json`);
  if (!existsSync(candidate)) throw new Error(`unknown city: ${id}`);
  const file = generatedPath(cityRoot, 'city.json');
  const config = validateCity(JSON.parse(readFileSync(file, 'utf8')));
  if (config.id !== id) throw new Error(`city id ${config.id} does not match ${id}`);
  return {
    config,
    root,
    cityRoot,
    build: generatedPath(root, `build/${id}`),
    cache: generatedPath(root, `.cache/${id}`),
    path: (relative) => safePath(root, relative),
    cityPath: (relative) => generatedPath(cityRoot, relative),
    buildPath: (relative) => generatedPath(root, `build/${id}/${relative}`),
    cachePath: (relative) => generatedPath(root, `.cache/${id}/${relative}`),
  };
}
