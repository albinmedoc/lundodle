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

export function arg<T>(name: string, fallback: T): string | T {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
}

export const readJson = (file: string): any => JSON.parse(readFileSync(file, 'utf8'));
