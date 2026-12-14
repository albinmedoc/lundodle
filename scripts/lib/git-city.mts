import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { CityContext } from './city.mts';
import { cityFileExists, readCityDir, readCityText } from './city.mts';

const ROOTS = ['city.json', 'bbox.json', 'learn', 'places'];
const DISCOVERY = 'places/discovery-landmarks.json';

function selectedPath(context: CityContext, cityRelative: string): string {
  return relative(context.root, context.cityPath(cityRelative)).split(sep).join('/');
}

function legacyPaths(context: CityContext, cityRelative: string): string[] {
  if (context.config.id !== 'malmo') return [];
  if (cityRelative === 'bbox.json') return ['config/bbox.json'];
  if (cityRelative === DISCOVERY) return [selectedPath(context, 'landmarks/landmarks.json'), 'landmarks/landmarks.json'];
  if (/^(?:learn|places)\//.test(cityRelative)) return [cityRelative];
  return [];
}

function validCityRelative(cityRelative: string): void {
  if (cityRelative.split(/[\\/]/).includes('..') || /^(?:[A-Za-z]:[\\/]|[\\/])/.test(cityRelative)) throw new Error(`unsafe path: ${cityRelative}`);
  if (!ROOTS.some((root) => cityRelative === root || cityRelative.startsWith(`${root}/`))) throw new Error(`not a city data path: ${cityRelative}`);
}

const EXCLUDED_PROOF_DATA = new Set(['places/longlist.md', 'places/core.md']);
const proofDataFile = (cityRelative: string): boolean => !EXCLUDED_PROOF_DATA.has(cityRelative);

function gitCityPaths(context: CityContext, cityRelative: string): string[] {
  validCityRelative(cityRelative);
  return [selectedPath(context, cityRelative), ...legacyPaths(context, cityRelative)];
}

function git(context: CityContext, ...args: string[]): string {
  return execFileSync('git', args, { cwd: context.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

export function resolveGitCommit(context: CityContext, ref: string): string {
  if (!ref) throw new Error('Git revision is not a commit');
  try {
    const oid = git(context, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
    if (!/^[0-9a-f]{40,64}$/.test(oid)) throw new Error('unexpected Git object id');
    return oid;
  } catch (error) {
    throw new Error(`Git revision ${ref} is not a commit here; fetch it first`, { cause: error });
  }
}

function assertCommitOid(oid: string): void {
  if (!/^[0-9a-f]{40,64}$/.test(oid)) throw new Error(`invalid resolved Git commit: ${oid}`);
}

export function gitCityTextAtCommit(context: CityContext, oid: string, cityRelative: string): string | null {
  assertCommitOid(oid);
  for (const path of gitCityPaths(context, cityRelative)) {
    try { return git(context, 'cat-file', 'blob', `${oid}:${path}`); } catch {}
  }
  return null;
}

export function gitCityText(context: CityContext, ref: string, cityRelative: string): string | null {
  return gitCityTextAtCommit(context, resolveGitCommit(context, ref), cityRelative);
}

function currentFiles(context: CityContext, cityRelative: string): string[] {
  if (!cityFileExists(context, cityRelative)) return [];
  const path = context.cityPath(cityRelative);
  if (!lstatSync(path).isDirectory()) return proofDataFile(cityRelative) ? [cityRelative] : [];
  return readCityDir(context, cityRelative).flatMap((name) => currentFiles(context, `${cityRelative}/${name}`));
}

function baseFiles(context: CityContext, oid: string): string[] {
  assertCommitOid(oid);
  const selectedRoot = relative(context.root, context.cityRoot).split(sep).join('/');
  const pathspecs = [...ROOTS.map((root) => `${selectedRoot}/${root}`), `${selectedRoot}/landmarks`];
  if (context.config.id === 'malmo') pathspecs.push('config/bbox.json', 'learn', 'places', 'landmarks');
  const paths = git(context, 'ls-tree', '-r', '--name-only', oid, '--', ...pathspecs).trim().split('\n').filter(Boolean);
  const found = new Set<string>();
  for (const path of paths) {
    if (path.startsWith(`${selectedRoot}/`)) {
      const cityRelative = path.slice(selectedRoot.length + 1);
      if (cityRelative === 'landmarks/landmarks.json') found.add(DISCOVERY);
      else if (proofDataFile(cityRelative) && ROOTS.some((root) => cityRelative === root || cityRelative.startsWith(`${root}/`))) found.add(cityRelative);
    } else if (context.config.id === 'malmo') {
      if (path === 'config/bbox.json') found.add('bbox.json');
      else if (path === 'landmarks/landmarks.json') found.add(DISCOVERY);
      else if (proofDataFile(path) && /^(?:learn|places)\//.test(path)) found.add(path);
    }
  }
  return [...found];
}

function exactObject(value: unknown, fields: string[]): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && isDeepStrictEqual(Object.keys(value as Record<string, unknown>).sort(), fields.toSorted());
}

function validZooms(map: Record<string, unknown>): boolean {
  return Number.isInteger(map.minZoom) && Number.isInteger(map.maxZoom)
    && (map.minZoom as number) >= 0 && (map.maxZoom as number) <= 24 && (map.minZoom as number) <= (map.maxZoom as number);
}

function validCenter(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2
    && value.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    && value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90;
}

function exactBuilderCenterMigration(before: string | null, now: string | null): boolean {
  if (before === null || now === null) return false;
  let base;
  let current;
  try {
    base = JSON.parse(before);
    current = JSON.parse(now);
  } catch {
    return false;
  }
  if (!exactObject(base, Object.keys(current ?? {})) || !exactObject(current, Object.keys(base))) return false;
  if (!exactObject(base.map, ['minZoom', 'maxZoom']) || !exactObject(current.map, ['minZoom', 'maxZoom', 'builderCenter'])) return false;
  if (!validZooms(base.map) || !validZooms(current.map) || !validCenter(current.map.builderCenter)) return false;
  const map = { minZoom: current.map.minZoom, maxZoom: current.map.maxZoom };
  return isDeepStrictEqual(base, { ...current, map });
}

export function gitDataChangesAtCommit(context: CityContext, oid: string): string[] {
  const files = new Set([...ROOTS.flatMap((root) => currentFiles(context, root)), ...baseFiles(context, oid)]);
  const changed: string[] = [];
  for (const cityRelative of [...files].sort()) {
    const before = gitCityTextAtCommit(context, oid, cityRelative);
    const now = cityFileExists(context, cityRelative) ? readCityText(context, cityRelative) : null;
    if (before !== now && !(cityRelative === 'city.json' && exactBuilderCenterMigration(before, now))) changed.push(selectedPath(context, cityRelative));
  }
  return changed;
}

export function gitDataChanges(context: CityContext, ref: string): string[] {
  return gitDataChangesAtCommit(context, resolveGitCommit(context, ref));
}
