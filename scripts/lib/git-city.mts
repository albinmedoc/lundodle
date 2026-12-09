import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { relative, sep } from 'node:path';
import type { CityContext } from './city.mts';
import { readCityDir, readCityText } from './city.mts';

const ROOTS = ['city.json', 'bbox.json', 'learn', 'places', 'landmarks'];

function selectedPath(context: CityContext, cityRelative: string): string {
  return relative(context.root, context.cityPath(cityRelative)).split(sep).join('/');
}

function legacyPath(context: CityContext, cityRelative: string): string | null {
  if (context.config.id !== 'malmo') return null;
  if (cityRelative === 'bbox.json') return 'config/bbox.json';
  if (/^(?:learn|places|landmarks)\//.test(cityRelative)) return cityRelative;
  return null;
}

function gitCityPaths(context: CityContext, cityRelative: string): string[] {
  if (cityRelative.split(/[\\/]/).includes('..') || /^(?:[A-Za-z]:[\\/]|[\\/])/.test(cityRelative)) throw new Error(`unsafe path: ${cityRelative}`);
  if (!ROOTS.some((root) => cityRelative === root || cityRelative.startsWith(`${root}/`))) throw new Error(`not a city data path: ${cityRelative}`);
  return [selectedPath(context, cityRelative), legacyPath(context, cityRelative)].filter((path): path is string => Boolean(path));
}

function git(context: CityContext, ...args: string[]): string {
  return execFileSync('git', args, { cwd: context.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

export function gitCityText(context: CityContext, ref: string, cityRelative: string): string | null {
  for (const path of gitCityPaths(context, cityRelative)) {
    try { return git(context, 'show', `${ref}:${path}`); } catch { /* try the migration predecessor */ }
  }
  return null;
}

function files(context: CityContext, cityRelative: string): string[] {
  const path = context.cityPath(cityRelative);
  if (!lstatSync(path).isDirectory()) return [cityRelative];
  return readCityDir(context, cityRelative).flatMap((name) => files(context, `${cityRelative}/${name}`));
}

export function gitDataChanges(context: CityContext, ref: string): string[] {
  const changed: string[] = [];
  for (const cityRelative of ROOTS.flatMap((root) => files(context, root))) {
    const before = gitCityText(context, ref, cityRelative);
    if (before === null || before !== readCityText(context, cityRelative)) changed.push(selectedPath(context, cityRelative));
  }
  return changed;
}
