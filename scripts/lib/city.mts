import { closeSync, constants as fsConstants, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDisplayString, validateDomain, validateGameCity, validateRepository, validateRuntimeCity, validateSafeIdentifier } from '../../src/app/city.mts';
import type { CityConfig, GameCityConfig, RuntimeCityConfig } from '../../src/types/city.ts';
import { acquireBuildLock } from './build-lock.mts';
import { assertCitySourceContent as assertSourceContent } from './city-source-content.mts';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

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
const MAP = ['minZoom', 'maxZoom', 'builderCenter'];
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

function validateBuilderCenter(value: unknown): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) throw new Error('map.builderCenter must be a longitude-latitude pair');
  const [longitude, latitude] = value;
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) throw new Error('map.builderCenter longitude must be a finite number');
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) throw new Error('map.builderCenter latitude must be a finite number');
  if (longitude < -180 || longitude > 180) throw new Error('map.builderCenter longitude must be between -180 and 180');
  if (latitude < -90 || latitude > 90) throw new Error('map.builderCenter latitude must be between -90 and 90');
  return [longitude, latitude];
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
  const minZoom = map.minZoom;
  const maxZoom = map.maxZoom;
  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || (minZoom as number) < 0 || (maxZoom as number) > 24 || (minZoom as number) > (maxZoom as number)) {
    throw new Error('map zoom must be ordered integers from 0 to 24');
  }
  const builderCenter = validateBuilderCenter(map.builderCenter);
  if (typeof features.handmadeDays !== 'boolean') throw new Error('features.handmadeDays must be a boolean');
  return {
    ...(value as CityConfig), ...game, domain, repository, storageNamespace, cityName, ogImageAlt, dates: game.dates,
    map: { minZoom: minZoom as number, maxZoom: maxZoom as number, builderCenter },
  };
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

type PublicationOptions = { path: (relative: string) => string, scopeRoot: () => string, label: string, failAfter: string, failRestore: string };
type PublicationHooks = { verify?: () => void, afterBackup?: (relative: string) => void, beforePublish?: (relative: string, published: number) => void, afterPublish?: (relative: string, published: number) => void, expectedPreimages?: Readonly<Record<string, Buffer>> };

type FileIdentity = { dev: bigint, ino: bigint };
type DirectoryPin = { path: string, identity: DirectoryIdentity, label: string };
type OriginalFile = { bytes: Buffer, identity: FileIdentity };
type StagedWrite = { relative: string, target: string, parent: DirectoryPin, temp: string, tempIdentity?: FileIdentity, backup: string | null, backupIdentity?: FileIdentity, recovery: string | null, recoveryIdentity?: FileIdentity, original?: OriginalFile, published: boolean, stagedBytes?: Buffer };

function fileIdentity(path: string): FileIdentity {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile()) throw new Error(`unsafe transaction file: ${path}`);
  return { dev: stat.dev, ino: stat.ino };
}

function sameFile(a: FileIdentity, b: FileIdentity): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function pinDirectory(path: string, label: string): DirectoryPin {
  return { path, identity: directoryIdentity(path), label };
}

function assertPinnedDirectory(pin: DirectoryPin): void {
  let current: DirectoryIdentity;
  try { current = directoryIdentity(pin.path); } catch (error) {
    throw new Error(`${pin.label} was replaced or removed`, { cause: error });
  }
  if (!sameDirectory(pin.identity, current)) throw new Error(`${pin.label} identity was replaced`);
}

function pathStat(path: string): ReturnType<typeof lstatSync> | undefined {
  try { return lstatSync(path, { bigint: true }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function snapshotTarget(entry: Pick<StagedWrite, 'parent' | 'target' | 'relative'>): OriginalFile | undefined {
  assertPinnedDirectory(entry.parent);
  const before = pathStat(entry.target);
  if (!before) return undefined;
  if (!before.isFile()) throw new Error(`unsafe transaction target: ${entry.relative}`);
  assertPinnedDirectory(entry.parent);
  const bytes = readFileSync(entry.target);
  assertPinnedDirectory(entry.parent);
  const after = lstatSync(entry.target, { bigint: true });
  const identity: FileIdentity = { dev: BigInt(before.dev), ino: BigInt(before.ino) };
  if (!after.isFile() || !sameFile(identity, { dev: BigInt(after.dev), ino: BigInt(after.ino) })) throw new Error(`target identity changed: ${entry.relative}`);
  return { bytes, identity };
}

function assertFileBytes(path: string, identity: FileIdentity, bytes: Buffer, message: string, parent?: DirectoryPin): void {
  if (parent) assertPinnedDirectory(parent);
  const before = fileIdentity(path);
  if (!sameFile(before, identity)) throw new Error(`${message} identity changed`);
  if (parent) assertPinnedDirectory(parent);
  if (!readFileSync(path).equals(bytes)) throw new Error(`${message} bytes changed`);
  if (parent) assertPinnedDirectory(parent);
  if (!sameFile(fileIdentity(path), identity)) throw new Error(`${message} identity changed`);
}

function targetExists(entry: StagedWrite): boolean {
  assertPinnedDirectory(entry.parent);
  return pathStat(entry.target) !== undefined;
}

function cleanupRecovery(scope: DirectoryPin, recoveryRoot: DirectoryPin): void {
  assertPinnedDirectory(scope);
  assertPinnedDirectory(recoveryRoot);
  rmSync(recoveryRoot.path, { recursive: true });
}

function restoreRecovery(entry: StagedWrite, scope: DirectoryPin, recoveryRoot: DirectoryPin): void {
  const { original, recovery, recoveryIdentity } = entry;
  if (!original || !recovery || !recoveryIdentity) throw new Error(`missing recovery ownership: ${entry.relative}`);
  assertPinnedDirectory(scope); assertPinnedDirectory(recoveryRoot);
  assertFileBytes(recovery, recoveryIdentity, original.bytes, `recovery artifact ${entry.relative}`, recoveryRoot);
  assertPinnedDirectory(entry.parent); copyFileSync(recovery, entry.target, fsConstants.COPYFILE_EXCL);
  assertPinnedDirectory(entry.parent);
  if (!readFileSync(entry.target).equals(original.bytes)) throw new Error(`recovery restoration bytes changed: ${entry.relative}`);
}
function rollbackScopedFiles(staged: StagedWrite[], options: PublicationOptions, scope: DirectoryPin, recoveryRoot: DirectoryPin): { rollback: Error[], recoverable: string[], failed: string[] } {
  const rollback: Error[] = [];
  const recoverable: string[] = [];
  const failed: string[] = [];
  for (const entry of staged.toReversed()) {
    try {
      options.path(entry.relative);
      assertPinnedDirectory(entry.parent);
      if (entry.published && targetExists(entry)) {
        if (!entry.stagedBytes || !entry.tempIdentity) throw new Error(`missing ${options.label} publication ownership: ${entry.relative}`);
        assertFileBytes(entry.target, entry.tempIdentity, entry.stagedBytes, `transaction-owned target ${entry.relative}`, entry.parent);
        assertPinnedDirectory(entry.parent);
        rmSync(entry.target);
      }
      if (entry.backup && entry.original && entry.backupIdentity) {
        assertFileBytes(entry.backup, entry.backupIdentity, entry.original.bytes, `captured target backup ${entry.relative}`, entry.parent);
        if (process.env[options.failRestore] === entry.relative) throw new Error(`injected ${options.label} rollback restoration failure: ${entry.relative}`);
        if (targetExists(entry)) throw new Error(`concurrent target blocks ${options.label} rollback restoration: ${entry.relative}`);
        assertPinnedDirectory(entry.parent);
        linkSync(entry.backup, entry.target);
        assertFileBytes(entry.target, entry.backupIdentity, entry.original.bytes, `restored target ${entry.relative}`, entry.parent);
        assertPinnedDirectory(entry.parent);
        rmSync(entry.backup);
        entry.backup = null;
      } else if (entry.original && targetExists(entry)) {
        assertFileBytes(entry.target, entry.original.identity, entry.original.bytes, `original target ${entry.relative}`, entry.parent);
      } else if (entry.original) {
        restoreRecovery(entry, scope, recoveryRoot);
      }
    } catch (rollbackError) {
      rollback.push(rollbackError as Error);
      failed.push(entry.relative);
      try {
        assertPinnedDirectory(entry.parent);
        if (entry.backup && pathStat(entry.backup)) recoverable.push(entry.backup);
        if (entry.original && entry.recovery && !targetExists(entry)) {
          restoreRecovery(entry, scope, recoveryRoot);
        }
      } catch (recoveryError) {
        rollback.push(recoveryError as Error);
      }
    }
  }
  return { rollback, recoverable, failed };
}

function stageScopedFiles(staged: StagedWrite[], writes: ScopedWrite[], options: PublicationOptions, hooks: PublicationHooks, scope: DirectoryPin, recoveryRoot: DirectoryPin): void {
  const unique = new Set<string>();
  const selected = writes.map(({ relative, data }) => {
    if (unique.has(relative)) throw new Error(`duplicate ${options.label} write: ${relative}`);
    unique.add(relative);
    return { relative, data, target: options.path(relative), parent: options.path(dirname(relative)) };
  });
  if (hooks.expectedPreimages) for (const relative of Object.keys(hooks.expectedPreimages)) if (!unique.has(relative)) throw new Error(`unexpected ${options.label} preimage: ${relative}`);
  for (const [index, { relative, data, target, parent }] of selected.entries()) {
    mkdirSync(parent, { recursive: true });
    options.path(relative);
    const temp = resolve(parent, `.${basename(relative)}.${process.pid}.${randomUUID()}.tmp`);
    const entry: StagedWrite = { relative, target, parent: pinDirectory(parent, `${options.label} target parent for ${relative}`), temp, backup: null, recovery: null, published: false };
    staged.push(entry);
    entry.original = snapshotTarget(entry);
    if (hooks.expectedPreimages && Object.hasOwn(hooks.expectedPreimages, relative)) {
      const expected = hooks.expectedPreimages[relative];
      if (!Buffer.isBuffer(expected)) throw new Error(`invalid ${options.label} preimage: ${relative}`);
      if (!entry.original || !entry.original.bytes.equals(expected)) throw new Error(`target preimage changed before staging: ${relative}`);
    }
    if (entry.original) {
      assertPinnedDirectory(scope);
      assertPinnedDirectory(recoveryRoot);
      const recovery = resolve(recoveryRoot.path, `${index}-${basename(relative)}`);
      entry.recovery = recovery;
      assertPinnedDirectory(entry.parent);
      copyFileSync(target, recovery, fsConstants.COPYFILE_EXCL);
      assertPinnedDirectory(entry.parent);
      assertPinnedDirectory(scope);
      assertPinnedDirectory(recoveryRoot);
      entry.recoveryIdentity = fileIdentity(recovery);
      assertFileBytes(recovery, entry.recoveryIdentity, entry.original.bytes, `recovery artifact ${relative}`, recoveryRoot);
    }
    let fd: number | undefined;
    try {
      assertPinnedDirectory(entry.parent);
      fd = openSync(temp, 'wx', 0o600);
      writeFileSync(fd, data);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    assertPinnedDirectory(entry.parent);
    entry.tempIdentity = fileIdentity(temp);
    assertPinnedDirectory(entry.parent);
    entry.stagedBytes = readFileSync(temp);
  }
}

function writeScopedFiles(writes: ScopedWrite[], options: PublicationOptions, hooks: PublicationHooks = {}): void {
  const staged: StagedWrite[] = [];
  let publicationComplete = false;
  const scopePath = options.scopeRoot();
  const scope = pinDirectory(scopePath, `${options.label} publication scope`);
  assertPinnedDirectory(scope);
  const recoveryPath = resolve(scopePath, `.${options.label}-publication.${process.pid}.${randomUUID()}.recovery`);
  mkdirSync(recoveryPath, { mode: 0o700 });
  const recoveryRoot = pinDirectory(recoveryPath, `${options.label} recovery root`);
  try {
    stageScopedFiles(staged, writes, options, hooks, scope, recoveryRoot);
    let published = 0;
    for (const entry of staged) {
      const target = options.path(entry.relative);
      assertPinnedDirectory(entry.parent);
      if (target !== entry.target || dirname(entry.temp) !== entry.parent.path || dirname(target) !== entry.parent.path) throw new Error(`unsafe path: ${entry.relative}`);
      const current = snapshotTarget(entry);
      if (entry.original) {
        if (!current || !sameFile(current.identity, entry.original.identity) || !current.bytes.equals(entry.original.bytes)) throw new Error(`target preimage changed before publication: ${entry.relative}`);
        entry.backup = resolve(dirname(target), `.${basename(target)}.${process.pid}.${randomUUID()}.bak`);
        assertPinnedDirectory(entry.parent);
        renameSync(target, entry.backup);
        assertPinnedDirectory(entry.parent);
        entry.backupIdentity = fileIdentity(entry.backup);
        assertFileBytes(entry.backup, entry.original.identity, entry.original.bytes, `captured target backup ${entry.relative}`, entry.parent);
        hooks.afterBackup?.(entry.relative);
        assertFileBytes(entry.backup, entry.backupIdentity, entry.original.bytes, `captured target backup ${entry.relative}`, entry.parent);
      } else if (current) {
        throw new Error(`concurrent target blocks ${options.label} publication: ${entry.relative}`);
      }
      hooks.beforePublish?.(entry.relative, published);
      options.path(entry.relative);
      assertPinnedDirectory(entry.parent);
      if (entry.backup && entry.original && entry.backupIdentity) assertFileBytes(entry.backup, entry.backupIdentity, entry.original.bytes, `captured target backup ${entry.relative}`, entry.parent);
      assertPinnedDirectory(entry.parent);
      linkSync(entry.temp, target);
      entry.published = true;
      assertFileBytes(entry.target, entry.tempIdentity!, entry.stagedBytes!, `published target ${entry.relative}`, entry.parent);
      assertPinnedDirectory(entry.parent);
      rmSync(entry.temp);
      published++;
      hooks.afterPublish?.(entry.relative, published);
      const failAfter = Number(process.env[options.failAfter] ?? 0);
      if (failAfter && published >= failAfter) throw new Error(`injected ${options.label} publication failure`);
    }
    hooks.verify?.();
    for (const entry of staged) if (entry.published) assertFileBytes(entry.target, entry.tempIdentity!, entry.stagedBytes!, `published target ${entry.relative}`, entry.parent);
    for (const entry of staged) if (entry.backup && entry.original && entry.backupIdentity) assertFileBytes(entry.backup, entry.backupIdentity, entry.original.bytes, `captured target backup ${entry.relative}`, entry.parent);
    for (const entry of staged) if (entry.backup) {
      assertPinnedDirectory(entry.parent);
      rmSync(entry.backup);
      entry.backup = null;
    }
    cleanupRecovery(scope, recoveryRoot);
    publicationComplete = true;
  } catch (error) {
    if (publicationComplete) throw error;
    const { rollback, recoverable, failed } = rollbackScopedFiles(staged, options, scope, recoveryRoot);
    if (rollback.length) {
      const recovery = staged.flatMap((entry) => entry.recovery ? [entry.recovery] : []);
      const backups = recoverable.length ? `; recoverable backups preserved: ${recoverable.join(', ')}` : '';
      throw new AggregateError([error, ...rollback], `${options.label} publication failure; rollback failed for ${failed.join(', ')} (${(error as Error).message})${backups}; recovery artifacts preserved: ${recovery.join(', ')}`);
    }
    cleanupRecovery(scope, recoveryRoot);
    throw error;
  } finally {
    for (const entry of staged) {
      try {
        assertPinnedDirectory(entry.parent);
        if (dirname(entry.temp) === entry.parent.path && pathStat(entry.temp)) {
          if (entry.tempIdentity && entry.stagedBytes) assertFileBytes(entry.temp, entry.tempIdentity, entry.stagedBytes, `staged temporary ${entry.relative}`, entry.parent);
          rmSync(entry.temp, { force: true });
        }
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

export function assertCitySourceContent(context: CityContext): void {
  assertSourceContent({ id: context.config.id, read: (relative) => readCityJson(context, relative) });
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

export function writeCityFiles(context: CityContext, writes: ScopedWrite[], options: PublicationHooks = {}): void {
  writeScopedFiles(writes, {
    path: (relative) => checkedCityPath(context, relative),
    scopeRoot: () => {
      checkedCityPath(context, 'city.json');
      return context.cityRoot;
    },
    label: 'city',
    failAfter: 'CITY_IO_FAIL_AFTER_PUBLICATIONS',
    failRestore: 'CITY_IO_FAIL_RESTORE',
  }, options);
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
      scopeRoot: () => {
        context.path('package.json');
        return context.root;
      },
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
