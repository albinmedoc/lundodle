import { cpSync, existsSync, mkdirSync, rmSync, statSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, join } from 'node:path';
import { mountsFor, MOVED, movedPage } from './lib/site.mts';
import { codeHash, mapHash, stampWorker } from './lib/stamp.mts';
import { built, builtName, declares, isTyped } from './lib/strip.mts';
import { arg, cityArg, readJson } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';
import { assertQuizCity } from './lib/quiz.mts';
import { renderTemplate, siteModel } from './lib/template.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const city = context.config;
const out = arg('--out', context.buildPath('site'));
const mounts = mountsFor(context);
assertQuizCity(readJson(context.buildPath('data/quiz.json')), runtimeCityConfig(city));

const missing = mounts.map((m) => m.file ?? m.dir).filter((p) => !existsSync(p));
if (missing.length) {
  console.error('FATAL: nothing to copy from:');
  for (const p of missing) console.error(`  ${p}`);
  console.error('\nBuild the data and assets first (see CONTRIBUTING.md).');
  process.exit(1);
}

const tmp = join(dirname(out), `.${basename(out)}.tmp-${process.pid}`);
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

for (const m of mounts) {
  const rel = m.url.replace(/^\/+/, '').replace(/\/+$/, '');
  const dest = rel ? join(tmp, rel) : tmp;
  if (m.file) {
    mkdirSync(resolve(dest, '..'), { recursive: true });
    cpSync(m.file, dest);
  } else {
    cpSync(m.dir, dest, { recursive: true });
  }
}

for (const entry of readdirSync(tmp, { recursive: true, withFileTypes: true })) {
  const file = join(entry.parentPath, entry.name);
  if (!entry.isFile() || entry.parentPath.includes('vendor')) continue;
  if (declares(file)) { rmSync(file); continue; }
  const body = built(file);
  if (isTyped(file)) rmSync(file);
  if (typeof body === 'string') writeFileSync(builtName(file), body);
}

const template = join(tmp, 'index.template.html');
writeFileSync(join(tmp, 'index.html'), renderTemplate(readFileSync(template, 'utf8'), siteModel(city)));
rmSync(template);

for (const url of MOVED) {
  const dest = join(tmp, url);
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, 'index.html'), movedPage(city.productName));
}

const worker = join(tmp, 'sw.js');
const hash = codeHash(tmp);
const map = mapHash(tmp);
writeFileSync(worker, stampWorker(readFileSync(worker, 'utf8'), city.id, hash, map));

rmSync(out, { recursive: true, force: true });
cpSync(tmp, out, { recursive: true });
rmSync(tmp, { recursive: true, force: true });

let bytes = 0;
let files = 0;
(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else { bytes += statSync(p).size; files++; }
  }
}(out));

console.log(`-> ${out}   ${files} files, ${(bytes / 1048576).toFixed(1)} MB, code ${hash}, map ${map}`);
console.log('   upload as-is. Requirements: HTTPS, and HTTP Range support for .pmtiles.');
