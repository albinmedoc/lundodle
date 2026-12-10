import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDisplayString, validateDomain, validateGameCity, validateRepository, validateRuntimeCity, validateSafeIdentifier } from '../../app/city.mts';
import type { CityConfig, GameCityConfig, RuntimeCityConfig } from '../../types/city.ts';
import { acquireBuildLock } from './build-lock.mts';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export const PLACE_LABEL: Record<string, string> = {
  torg: 'Torg', park: 'Park', bad: 'Bad', scen: 'Scen', museum: 'Museum', kyrka: 'Kyrka', byggnad: 'Byggnad',
  konst: 'Konstverk', idrott: 'Idrott', handel: 'Handel', krog: 'Krog', kafe: 'Kafé', vatten: 'Vatten', omrade: 'Område', skola: 'Skola',
};

type DirectoryIdentity = { dev: bigint, ino: bigint };

function directoryIdentity(path: string): DirectoryIdentity {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink()) throw new Error(`unsafe path (symlink root): ${path}`);
  if (!stat.isDirectory()) throw new Error(`unsafe path (not a stable directory): ${path}`);
  return { dev: stat.dev, ino: stat.ino };
}

function sameDirectory(a: DirectoryIdentity, b: DirectoryIdentity): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function stableDirectory(path: string, label: string, required: boolean): () => void {
  let expected: DirectoryIdentity | undefined;
  try { expected = directoryIdentity(path); } catch (error) {
    if (required || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return () => {
    let current: DirectoryIdentity;
    try { current = directoryIdentity(path); } catch (error) {
      if (!expected && !required && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`${label} was replaced or removed`, { cause: error });
    }
    if (!expected) expected = current;
    else if (!sameDirectory(expected, current)) throw new Error(`${label} identity was replaced`);
  };
}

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

function symlinkFreeAbsolutePath(path: string): string {
  const out = resolve(path);
  let current = parse(out).root;
  for (const part of relative(current, out).split(/[\\/]/).filter(Boolean)) {
    current = resolve(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) throw new Error(`unsafe explicit path (symlink): ${path}`);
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
  generatedPath: (relative: string) => string;
  cityPath: (relative: string) => string;
  buildPath: (relative: string) => string;
  cachePath: (relative: string) => string;
};

type ScopedWrite = { relative: string, data: string | Buffer };

type PublicationOptions = {
  path: (relative: string) => string;
  label: string;
  failAfter: string;
  failRestore: string;
};

function writeScopedFiles(writes: ScopedWrite[], options: PublicationOptions): void {
  const unique = new Set<string>();
  const staged: Array<{ relative: string, target: string, temp: string, backup: string | null, published: boolean }> = [];
  let publicationComplete = false;
  try {
    const selected = writes.map(({ relative, data }) => {
      if (unique.has(relative)) throw new Error(`duplicate ${options.label} write: ${relative}`);
      unique.add(relative);
      const target = options.path(relative);
      const parent = options.path(dirname(relative));
      return { relative, data, target, parent };
    });
    for (const { relative, data, target, parent } of selected) {
      mkdirSync(parent, { recursive: true });
      options.path(relative);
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
      const target = options.path(entry.relative);
      if (target !== entry.target || dirname(realpathSync(entry.temp)) !== realpathSync(dirname(target))) throw new Error(`unsafe path: ${entry.relative}`);
      if (existsSync(target)) {
        entry.backup = resolve(dirname(target), `.${basename(target)}.${process.pid}.${randomUUID()}.bak`);
        renameSync(target, entry.backup);
      }
      options.path(entry.relative);
      renameSync(entry.temp, target);
      entry.published = true;
      published++;
      const failAfter = Number(process.env[options.failAfter] ?? 0);
      if (failAfter && published >= failAfter) throw new Error(`injected ${options.label} publication failure`);
    }
    publicationComplete = true;
    for (const entry of staged) if (entry.backup) rmSync(entry.backup, { force: true });
  } catch (error) {
    if (publicationComplete) throw error;
    const rollback: Error[] = [];
    const recoverable: string[] = [];
    for (const entry of staged.toReversed()) {
      try {
        options.path(entry.relative);
        if (entry.published) rmSync(entry.target, { force: true });
        if (entry.backup && existsSync(entry.backup)) {
          if (process.env[options.failRestore] === entry.relative) throw new Error(`injected ${options.label} rollback restoration failure: ${entry.relative}`);
          renameSync(entry.backup, entry.target);
        }
      } catch (rollbackError) {
        rollback.push(rollbackError as Error);
        if (entry.backup && existsSync(entry.backup)) recoverable.push(entry.backup);
      }
    }
    if (rollback.length) {
      throw new AggregateError([error, ...rollback], `${options.label} publication failure; rollback failed for ${staged.filter((entry) => recoverable.includes(entry.backup ?? '')).map((entry) => entry.relative).join(', ')}; recoverable backups preserved: ${recoverable.join(', ')}`);
    }
    throw error;
  } finally {
    for (const entry of staged) {
      try {
        if (dirname(entry.temp) === options.path(dirname(entry.relative))) rmSync(entry.temp, { force: true });
      } catch {}
    }
  }
}

function checkedCityPath(context: CityContext, relative: string): string {
  return context.cityPath(relative);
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

function sourceError(context: CityContext, relative: string, problem: string): never {
  throw new Error(`prepare: city ${context.config.id} ${relative} ${problem}`);
}

function sourceDocument(context: CityContext, relative: string): unknown {
  try {
    return readCityJson(context, relative);
  } catch {
    sourceError(context, relative, 'must be readable JSON');
  }
}

function sourceObject(context: CityContext, relative: string): Record<string, unknown> {
  const value = sourceDocument(context, relative);
  if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, 'must be an object');
  return value as Record<string, unknown>;
}

function sourceMap(context: CityContext, relative: string, document: Record<string, unknown>, field: string): Record<string, unknown> {
  const value = document[field];
  if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, `${field} must be an object`);
  return value as Record<string, unknown>;
}

function sourceArray(context: CityContext, relative: string, document: Record<string, unknown>, field: string): unknown[] {
  const value = document[field];
  if (!Array.isArray(value)) sourceError(context, relative, `${field} must be an array`);
  return value;
}

function sourceStrings(context: CityContext, relative: string, field: string, values: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (typeof value !== 'string' || !value) sourceError(context, relative, `${field}[${index}] must be a non-empty string`);
    if (seen.has(value)) sourceError(context, relative, `${field} has duplicate name ${value}`);
    seen.add(value);
    out.push(value);
  }
  return out;
}

function sourceNamed(context: CityContext, relative: string, field: string, values: unknown[], unique = true): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, `${field}[${index}] must be an object`);
    const entry = value as Record<string, unknown>;
    if (typeof entry.name !== 'string' || !entry.name) sourceError(context, relative, `${field}[${index}].name must be a non-empty string`);
    if (unique && seen.has(entry.name)) sourceError(context, relative, `${field} has duplicate name ${entry.name}`);
    seen.add(entry.name);
    out.push(entry);
  }
  return out;
}

function sourceCategories(context: CityContext, relative: string, field: string, entries: Record<string, unknown>[]): void {
  for (let index = 0; index < entries.length; index++) {
    const category = entries[index].category;
    if (typeof category !== 'string' || !Object.hasOwn(PLACE_LABEL, category)) {
      sourceError(context, relative, `${field}[${index}] category ${typeof category === 'string' ? category : 'must be a supported string'} is not supported`);
    }
  }
}

function sourceObjectValues(context: CityContext, relative: string, field: string, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, `${field}.${name} must be an object`);
  }
}

function sourceStringValues(context: CityContext, relative: string, field: string, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (typeof value !== 'string') sourceError(context, relative, `${field}.${name} must be a string`);
  }
}

function sourceArrayValues(context: CityContext, relative: string, field: string, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!Array.isArray(value)) sourceError(context, relative, `${field}.${name} must be an array`);
    sourceStrings(context, relative, `${field}.${name}`, value);
  }
}

function sourceDays(context: CityContext, values: Record<string, unknown>): void {
  sourceObjectValues(context, 'learn/days.json', 'days', values);
  for (const [day, value] of Object.entries(values)) {
    const slots = (value as Record<string, unknown>).slots;
    if (!Array.isArray(slots)) sourceError(context, 'learn/days.json', `days.${day}.slots must be an array`);
    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index];
      if (!slot || typeof slot !== 'object' || Array.isArray(slot)) sourceError(context, 'learn/days.json', `days.${day}.slots[${index}] must be an object`);
      const entry = slot as Record<string, unknown>;
      for (const field of ['target', 'type']) if (typeof entry[field] !== 'string' || !entry[field]) sourceError(context, 'learn/days.json', `days.${day}.slots[${index}].${field} must be a non-empty string`);
      if (!Number.isSafeInteger(entry.seed)) sourceError(context, 'learn/days.json', `days.${day}.slots[${index}].seed must be a safe integer`);
    }
  }
}

function sourceLonglist(context: CityContext, categories: Record<string, unknown>): void {
  for (const [category, value] of Object.entries(categories)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, 'places/longlist.json', `categories.${category} must be an object`);
    const entry = value as Record<string, unknown>;
    if (typeof entry.label !== 'string' || !entry.label) sourceError(context, 'places/longlist.json', `categories.${category}.label must be a non-empty string`);
    const places = sourceNamed(context, 'places/longlist.json', `categories.${category}.places`, sourceArray(context, 'places/longlist.json', entry, 'places'), false);
    for (let index = 0; index < places.length; index++) {
      if (typeof places[index].kind !== 'string' || !places[index].kind) sourceError(context, 'places/longlist.json', `categories.${category}.places[${index}].kind must be a non-empty string`);
    }
  }
}

export function assertCitySourceContent(context: CityContext): void {
  const core = sourceObject(context, 'learn/core.json');
  const coreSections = sourceMap(context, 'learn/core.json', core, 'core');
  const coreNames: Record<string, string[]> = {};
  for (const field of ['areas', 'streets', 'bridges', 'landmarks']) {
    coreNames[field] = sourceStrings(context, 'learn/core.json', `core.${field}`, sourceArray(context, 'learn/core.json', coreSections, field));
  }
  if (core.since !== undefined) {
    const since = sourceMap(context, 'learn/core.json', core, 'since');
    sourceArrayValues(context, 'learn/core.json', 'since', since);
    const allCore = new Set(Object.values(coreNames).flat());
    const dated = new Set<string>();
    for (const [day, names] of Object.entries(since) as [string, string[]][]) {
      for (const name of names) {
        if (!allCore.has(name)) sourceError(context, 'learn/core.json', `since.${day} references ${name}, which is not in core`);
        if (dated.has(name)) sourceError(context, 'learn/core.json', `since lists ${name} more than once`);
        dated.add(name);
      }
    }
  }
  const pending = sourceObject(context, 'learn/pending.json');
  const pendingNames: Record<string, string[]> = {};
  for (const field of ['areas', 'streets', 'bridges']) {
    pendingNames[field] = sourceStrings(context, 'learn/pending.json', field, sourceArray(context, 'learn/pending.json', pending, field));
  }
  const pendingLandmarks = sourceNamed(context, 'learn/pending.json', 'landmarks', sourceArray(context, 'learn/pending.json', pending, 'landmarks'));
  pendingNames.landmarks = pendingLandmarks.map((entry) => entry.name as string);
  sourceCategories(context, 'learn/pending.json', 'landmarks', pendingLandmarks);
  const aboutAreas = sourceMap(context, 'learn/about.json', sourceObject(context, 'learn/about.json'), 'areas');
  sourceObjectValues(context, 'learn/about.json', 'areas', aboutAreas);
  const streets = sourceNamed(context, 'learn/streets.json', 'streets', sourceArray(context, 'learn/streets.json', sourceObject(context, 'learn/streets.json'), 'streets'));
  const bridges = sourceNamed(context, 'learn/bridges.json', 'bridges', sourceArray(context, 'learn/bridges.json', sourceObject(context, 'learn/bridges.json'), 'bridges'));
  const regions = sourceMap(context, 'learn/regions.json', sourceObject(context, 'learn/regions.json'), 'regions');
  sourceArrayValues(context, 'learn/regions.json', 'regions', regions);
  const sources = sourceObject(context, 'learn/sources.json');
  sourceStringValues(context, 'learn/sources.json', 'sources', sourceMap(context, 'learn/sources.json', sources, 'sources'));
  sourceStrings(context, 'learn/sources.json', 'unlinked', sourceArray(context, 'learn/sources.json', sources, 'unlinked'));
  sourceDays(context, sourceMap(context, 'learn/days.json', sourceObject(context, 'learn/days.json'), 'days'));
  sourceStringValues(context, 'learn/played.json', 'days', sourceMap(context, 'learn/played.json', sourceObject(context, 'learn/played.json'), 'days'));
  const declined = sourceArray(context, 'learn/declined.json', sourceObject(context, 'learn/declined.json'), 'declined');
  for (let index = 0; index < declined.length; index++) if (!Number.isSafeInteger(declined[index]) || (declined[index] as number) <= 0) sourceError(context, 'learn/declined.json', `declined[${index}] must be a positive safe integer`);
  const places = sourceNamed(context, 'places/places.json', 'places', sourceArray(context, 'places/places.json', sourceObject(context, 'places/places.json'), 'places'));
  sourceCategories(context, 'places/places.json', 'places', places);
  sourceLonglist(context, sourceMap(context, 'places/longlist.json', sourceObject(context, 'places/longlist.json'), 'categories'));
  sourceNamed(context, 'landmarks/landmarks.json', 'landmarks', sourceArray(context, 'landmarks/landmarks.json', sourceObject(context, 'landmarks/landmarks.json'), 'landmarks'));
  const references: Record<string, Set<string>> = {
    areas: new Set(Object.keys(aboutAreas)),
    streets: new Set(streets.map((entry) => entry.name as string)),
    bridges: new Set(bridges.map((entry) => entry.name as string)),
    landmarks: new Set([...places, ...pendingLandmarks].map((entry) => entry.name as string)),
  };
  const placeNames = new Set(places.map((entry) => entry.name as string));
  for (const section of ['areas', 'streets', 'bridges', 'landmarks']) {
    const inCore = new Set(coreNames[section]);
    for (const name of pendingNames[section]) {
      if (inCore.has(name)) sourceError(context, 'learn/pending.json', `${section} includes ${name}, which is already in core`);
    }
    for (const name of coreNames[section]) {
      if (!references[section].has(name)) sourceError(context, 'learn/core.json', `core.${section} references ${name}, which is not in the corresponding source collection`);
    }
  }
  for (const name of pendingNames.landmarks) {
    if (placeNames.has(name)) sourceError(context, 'learn/pending.json', `landmarks includes ${name}, which is already in places/places.json`);
  }
}

export function assertCityCoreContent(context: CityContext): void {
  assertCitySourceContent(context);
  const document = readCityJson(context, 'learn/core.json');
  if (!document?.core || typeof document.core !== 'object' || Array.isArray(document.core)) {
    throw new Error(`prepare: city ${context.config.id} learn/core.json core must be an object`);
  }
  let count = 0;
  for (const field of ['areas', 'streets', 'bridges', 'landmarks']) {
    if (!Array.isArray(document.core[field])) throw new Error(`prepare: city ${context.config.id} core.${field} must be an array`);
    count += document.core[field].length;
  }
  if (count === 0) throw new Error(`prepare: city ${context.config.id} has no core content; add editorial data before building`);
}

export function cityFileExists(context: CityContext, relative: string): boolean {
  return existsSync(checkedCityPath(context, relative));
}

export function readCityDir(context: CityContext, relative: string): string[] {
  return readdirSync(checkedCityPath(context, relative));
}

export function writeCityFiles(context: CityContext, writes: ScopedWrite[]): void {
  writeScopedFiles(writes, {
    path: (relative) => checkedCityPath(context, relative),
    label: 'city',
    failAfter: 'CITY_IO_FAIL_AFTER_PUBLICATIONS',
    failRestore: 'CITY_IO_FAIL_RESTORE',
  });
}

export function writeCityText(context: CityContext, relative: string, data: string | Buffer): void {
  writeCityFiles(context, [{ relative, data }]);
}

export function readGeneratedFile(context: CityContext, relative: string): Buffer {
  return readFileSync(context.generatedPath(relative));
}

export function readGeneratedText(context: CityContext, relative: string): string {
  return readGeneratedFile(context, relative).toString('utf8');
}

export function readGeneratedJson(context: CityContext, relative: string): any {
  return JSON.parse(readGeneratedText(context, relative));
}

export function explicitPath(context: CityContext, path: string): string {
  return isAbsolute(path) ? symlinkFreeAbsolutePath(path) : generatedPath(context.root, path);
}

export function generatedOrExplicitPath(context: CityContext, override: string | undefined, generated: string): string {
  return override === undefined ? context.generatedPath(generated) : explicitPath(context, override);
}

export function generatedFileExists(context: CityContext, relative: string): boolean {
  return existsSync(context.generatedPath(relative));
}

export function withGeneratedPublicationLock<T>(context: CityContext, action: () => T): T {
  const lock = context.cachePath('.generated-publication.lock');
  mkdirSync(context.cache, { recursive: true });
  const timeout = Number(process.env.LUNDODLE_GENERATED_LOCK_TIMEOUT_MS ?? 30000);
  const held = acquireBuildLock(lock, { timeout });
  try {
    context.cachePath('.generated-publication.lock');
    return action();
  } finally {
    held.release();
  }
}

export function writeGeneratedFiles(context: CityContext, writes: ScopedWrite[]): void {
  withGeneratedPublicationLock(context, () => {
    for (const { relative } of writes) context.generatedPath(relative);
    writeScopedFiles(writes, {
      path: (relative) => context.generatedPath(relative),
      label: 'generated',
      failAfter: 'GENERATED_IO_FAIL_AFTER_PUBLICATIONS',
      failRestore: 'GENERATED_IO_FAIL_RESTORE',
    });
  });
}

export function gameCityConfig(city: CityConfig): GameCityConfig {
  const { id, productName, seedNamespace, dates } = city;
  return validateGameCity({ id, productName, seedNamespace, dates });
}

export function runtimeCityConfig(city: CityConfig): RuntimeCityConfig {
  const { id, productName, cityName, seedNamespace, dates, domain, repository, storageNamespace } = city;
  return validateRuntimeCity({ id, productName, cityName, seedNamespace, dates, domain, repository, storageNamespace });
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
  const checkRoot = stableDirectory(root, 'repository root', true);
  const checkCityRoot = stableDirectory(cityRoot, 'city source root', true);
  const buildRoot = resolve(root, `build/${id}`);
  const cacheRoot = resolve(root, `.cache/${id}`);
  const checkBuildRoot = stableDirectory(buildRoot, 'city build root', false);
  const checkCacheRoot = stableDirectory(cacheRoot, 'city cache root', false);
  const checkedRootPath = (relative: string): string => {
    checkRoot();
    return safePath(root, relative);
  };
  const checkedCityRootPath = (relative: string): string => {
    checkRoot();
    checkCityRoot();
    return generatedPath(cityRoot, relative);
  };
  const checkedGeneratedPath = (relative: string): string => {
    checkRoot();
    const build = `build/${id}`;
    const cache = `.cache/${id}`;
    if (relative === build || relative.startsWith(`${build}/`)) checkBuildRoot();
    else if (relative === cache || relative.startsWith(`${cache}/`)) checkCacheRoot();
    else throw new Error(`unsafe generated path: ${relative}`);
    return generatedPath(root, relative);
  };
  return {
    config,
    root,
    cityRoot,
    build: checkedGeneratedPath(`build/${id}`),
    cache: checkedGeneratedPath(`.cache/${id}`),
    path: checkedRootPath,
    generatedPath: checkedGeneratedPath,
    cityPath: checkedCityRootPath,
    buildPath: (relative) => checkedGeneratedPath(`build/${id}/${relative}`),
    cachePath: (relative) => checkedGeneratedPath(`.cache/${id}/${relative}`),
  };
}
