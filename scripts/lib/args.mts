import { readFileSync } from 'node:fs';

export const args: string[] = process.argv.slice(2);

let warnedCityDefault = false;

export function cityArg(argv = args, warn: (message: string) => void = console.warn): string {
  const at = argv.indexOf('--city');
  if (at < 0) {
    if (!warnedCityDefault) {
      warn('Omitting --city is deprecated; use --city malmo.');
      warnedCityDefault = true;
    }
    return 'malmo';
  }
  const id = argv[at + 1];
  if (!id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error('--city requires a safe city id');
  return id;
}

function valueArg<T>(argv: string[], name: string, fallback: T): string | T {
  const at = argv.indexOf(name);
  if (at < 0) return fallback;
  const value = argv[at + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

export function takeArg<T>(argv: string[], name: string, fallback: T): string | T {
  const at = argv.indexOf(name);
  if (at < 0) return fallback;
  const value = valueArg(argv, name, fallback);
  argv.splice(at, 2);
  return value;
}

export function arg<T>(name: string, fallback: T): string | T {
  return valueArg(args, name, fallback);
}

export const readJson = (file: string): any => JSON.parse(readFileSync(file, 'utf8'));
