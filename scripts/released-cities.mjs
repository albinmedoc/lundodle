import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cityContext } from './lib/city.mts';

const MAX_RELEASED_CITIES = 100;

export function releasedCities(root = process.cwd()) {
  const source = readFileSync(resolve(root, 'cities/released.json'), 'utf8');
  const cities = JSON.parse(source);
  if (!Array.isArray(cities) || cities.length === 0) throw new Error('released cities must be a nonempty array');
  if (cities.length > MAX_RELEASED_CITIES) throw new Error(`released cities must contain at most ${MAX_RELEASED_CITIES} entries`);
  const unique = new Set();
  for (const city of cities) {
    if (typeof city !== 'string') throw new Error('released city IDs must be strings');
    if (unique.has(city)) throw new Error(`duplicate released city: ${city}`);
    unique.add(city);
    cityContext(city, root);
  }
  return cities;
}

function rootArgument(args) {
  if (args.length === 0) return process.cwd();
  if (args.length === 2 && args[0] === '--root' && args[1] && !args[1].startsWith('--')) return args[1];
  throw new Error('usage: node scripts/released-cities.mjs [--root PATH]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${JSON.stringify(releasedCities(rootArgument(process.argv.slice(2))))}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
