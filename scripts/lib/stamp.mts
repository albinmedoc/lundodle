import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const UNHASHED = new Set(['sw.js', 'map.pmtiles']);
const APART = /^bygg\//;
const CITY = "const CITY = 'city';";
const CODE = "const CODE = 'city-code';";
const MAP = "const MAP = 'city-map';";
const STEADY = "const STEADY = 'city-steady';";
const MARKERS = { CITY, CODE, MAP, STEADY } as const;
const SAFE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HASH = /^[0-9a-f]{12}$/;
const ALLOWED_CITY_TEMPLATES = new Set(['`^city:${CITY}:code:${version}$`', '`^city:${CITY}:map:${version}$`']);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    return entry.isDirectory() ? files(p) : [p];
  });
}

function topLevel(source: string, stop: number): boolean {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < stop; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (quote) {
      if (char === '\\') i += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') {
      i = source.indexOf('\n', i + 2);
      if (i < 0 || i >= stop) break;
    } else if (char === '/' && next === '*') {
      i = source.indexOf('*/', i + 2);
      if (i < 0 || i >= stop) return false;
      i += 1;
    } else if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && !quote;
}

function hasGenericValue(source: string): boolean {
  if (/['"`]city(?:-code|-map|-steady)?['"`]/.test(source)) return true;
  if (/(['"])city-?\1\s*\+\s*(['"])-?(?:code|map|steady)\2/.test(source)) return true;
  for (const [template] of source.matchAll(/`(?:\\.|[^`])*`/g)) {
    if (template.includes('city') && !ALLOWED_CITY_TEMPLATES.has(template)) return true;
  }
  return false;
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
  for (const [name, marker] of Object.entries(MARKERS)) {
    const canonical = [...source.matchAll(new RegExp(`^${marker.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}$`, 'gm'))];
    const declarations = [...source.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${name}\\b`, 'g'))];
    if (canonical.length !== 1 || declarations.length !== 1 || !topLevel(source, canonical[0].index!)) {
      throw new Error(`sw.js must have exactly one canonical top-level ${name} declaration`);
    }
  }
  const prefix = city === 'malmo' ? 'malmo' : `city:${city}`;
  const expected = {
    CITY: `const CITY = '${city}';`,
    CODE: `const CODE = '${prefix}${city === 'malmo' ? '-' : ':'}code${city === 'malmo' ? '-' : ':'}${code}';`,
    MAP: `const MAP = '${prefix}${city === 'malmo' ? '-' : ':'}map${city === 'malmo' ? '-' : ':'}${map}';`,
    STEADY: `const STEADY = '${prefix}${city === 'malmo' ? '-' : ':'}steady';`,
  };
  let stamped = source;
  for (const name of Object.keys(MARKERS) as (keyof typeof MARKERS)[]) stamped = stamped.replace(MARKERS[name], expected[name]);
  for (const [name, declaration] of Object.entries(expected)) {
    if ([...stamped.matchAll(new RegExp(`^${declaration.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}$`, 'gm'))].length !== 1) {
      throw new Error(`stamped sw.js has invalid ${name} declaration`);
    }
  }
  if (Object.values(MARKERS).some((marker) => stamped.includes(marker)) || hasGenericValue(stamped)) {
    throw new Error('stamped sw.js retains a generic marker');
  }
  return stamped;
}
