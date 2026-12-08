import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const UNHASHED = new Set(['sw.js', 'map.pmtiles']);
const APART = /^bygg\//;
const CITY = "const CITY = 'city';";
const CODE = "const CODE = 'city-code';";
const MAP = "const MAP = 'city-map';";
const STEADY = "const STEADY = 'city-steady';";
const SAFE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HASH = /^[0-9a-f]{12}$/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    return entry.isDirectory() ? files(p) : [p];
  });
}

export function codeHash(dir: string): string {
  const hash = createHash('sha256');
  for (const file of files(dir).map((p) => relative(dir, p).split(sep).join('/')).sort()) {
    if (UNHASHED.has(file) || APART.test(file)) continue;
    hash.update(`${file}\0`).update(readFileSync(join(dir, file))).update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

export function mapHash(dir: string): string {
  return createHash('sha256').update(readFileSync(join(dir, 'map.pmtiles'))).digest('hex').slice(0, 12);
}

export function stampWorker(source: string, city: string, code: string, map: string): string {
  if (!SAFE.test(city)) throw new Error('invalid worker city id');
  if (!HASH.test(code) || !HASH.test(map)) throw new Error('invalid worker hash');
  for (const line of [CITY, CODE, MAP, STEADY]) if (!source.includes(line)) throw new Error(`sw.js has no ${line}`);
  return source
    .replace(CITY, `const CITY = '${city}';`)
    .replace(CODE, `const CODE = '${city}-code-${code}';`)
    .replace(MAP, `const MAP = '${city}-map-${map}';`)
    .replace(STEADY, `const STEADY = '${city}-steady';`);
}
