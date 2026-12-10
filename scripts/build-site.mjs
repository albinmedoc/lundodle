import { cpSync, existsSync, mkdirSync, rmSync, statSync, readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { basename, dirname, resolve, join } from 'node:path';
import { assertBrandingArtifacts, mountsFor, MOVED, movedPage } from './lib/site.mts';
import { codeHash, mapHash, stampWorker } from './lib/stamp.mts';
import { built, builtName, declares, isTyped } from './lib/strip.mts';
import { arg, cityArg, readJson } from './lib/args.mts';
import { cityContext, cityFileExists, readCityFile, runtimeCityConfig, withGeneratedPublicationLock } from './lib/city.mts';
import { assertQuizCity } from './lib/quiz.mts';
import { renderTemplate, siteModel } from './lib/template.mts';
import { acquireBuildLock } from './lib/build-lock.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const city = context.config;
const out = arg('--out', context.buildPath('site'));
const mounts = mountsFor(context);
const selected = runtimeCityConfig(city);
assertQuizCity(readJson(context.buildPath('data/quiz.json')), selected);
assertQuizCity(readJson(context.buildPath('data/quiz-all.json')), selected);

const mountPath = (mount) => mount.generatedFile ? context.buildPath(mount.generatedFile) : mount.generatedDir ? context.buildPath(mount.generatedDir) : mount.file ?? mount.dir;
const brandingMounts = mounts.filter((mount) => mount.generatedFile || mount.generatedDir);
const sharedMounts = mounts.filter((mount) => !mount.generatedFile && !mount.generatedDir);
const missing = sharedMounts.filter((m) => m.cityFile ? !cityFileExists(context, m.cityFile) : !existsSync(mountPath(m))).map((m) => m.cityFile ?? mountPath(m));
if (missing.length) {
  console.error('FATAL: nothing to copy from:');
  for (const p of missing) console.error(`  ${p}`);
  console.error('\nBuild the data and assets first (see CONTRIBUTING.md).');
  process.exit(1);
}

const lock = join(dirname(out), `.${basename(out)}.lock`);
const timeout = Number(process.env.LUNDODLE_BUILD_LOCK_TIMEOUT_MS ?? 30000);
const held = acquireBuildLock(lock, { timeout });
const token = held.token;
const tmp = join(dirname(out), `.${basename(out)}.tmp-${token}`);
const backup = join(dirname(out), `.${basename(out)}.backup-${token}`);
let hash;
let map;
const copyMount = (m) => {
  const rel = m.url.replace(/^\/+/, '').replace(/\/+$/, '');
  const dest = rel ? join(tmp, rel) : tmp;
  if (m.cityFile) {
    mkdirSync(resolve(dest, '..'), { recursive: true });
    writeFileSync(dest, readCityFile(context, m.cityFile));
  } else if (m.generatedFile) {
    mkdirSync(resolve(dest, '..'), { recursive: true });
    cpSync(context.buildPath(m.generatedFile), dest);
  } else if (m.generatedDir) {
    rmSync(dest, { recursive: true, force: true });
    cpSync(context.buildPath(m.generatedDir), dest, { recursive: true });
  } else if (m.file) {
    mkdirSync(resolve(dest, '..'), { recursive: true });
    cpSync(m.file, dest);
  } else {
    cpSync(m.dir, dest, { recursive: true });
  }
};
try {
  mkdirSync(tmp);
  for (const mount of sharedMounts) copyMount(mount);
  withGeneratedPublicationLock(context, () => {
    const branding = assertBrandingArtifacts(context);
    for (const mount of brandingMounts) copyMount(mount);
    branding.assertDirectories();
  });
  if (process.env.LUNDODLE_BUILD_SITE_FAIL === 'copy') throw new Error('injected build-site copy failure');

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
  hash = codeHash(tmp);
  map = mapHash(tmp);
  writeFileSync(worker, stampWorker(readFileSync(worker, 'utf8'), city.id, hash, map));
  if (process.env.LUNDODLE_BUILD_SITE_FAIL === 'stamp') throw new Error('injected build-site stamp failure');

  if (existsSync(out)) renameSync(out, backup);
  try {
    if (process.env.LUNDODLE_BUILD_SITE_FAIL === 'publish') throw new Error('injected build-site publication failure');
    renameSync(tmp, out);
    rmSync(backup, { recursive: true, force: true });
  } catch (error) {
    if (existsSync(backup) && !existsSync(out)) renameSync(backup, out);
    throw error;
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
  if (existsSync(backup) && !existsSync(out)) renameSync(backup, out);
  rmSync(backup, { recursive: true, force: true });
  held.release();
}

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
