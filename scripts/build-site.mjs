import { cpSync, existsSync, mkdirSync, rmSync, statSync, readdirSync, readFileSync, writeFileSync, renameSync, linkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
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
const selected = runtimeCityConfig(city);
assertQuizCity(readJson(context.buildPath('data/quiz.json')), selected);
assertQuizCity(readJson(context.buildPath('data/quiz-all.json')), selected);

const missing = mounts.map((m) => m.file ?? m.dir).filter((p) => !existsSync(p));
if (missing.length) {
  console.error('FATAL: nothing to copy from:');
  for (const p of missing) console.error(`  ${p}`);
  console.error('\nBuild the data and assets first (see CONTRIBUTING.md).');
  process.exit(1);
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const token = `${process.pid}-${randomUUID()}`;
const lock = join(dirname(out), `.${basename(out)}.lock`);
const ownerFile = `${lock}.owner-${token}`;
const timeout = Number(process.env.LUNDODLE_BUILD_LOCK_TIMEOUT_MS ?? 30000);

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function acquire() {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, token, created: Date.now() }));
  const started = Date.now();
  while (true) {
    try {
      linkSync(ownerFile, lock);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    let owner;
    try { owner = JSON.parse(readFileSync(lock, 'utf8')); } catch {}
    if (owner && !alive(owner.pid)) {
      const stale = `${lock}.stale-${token}`;
      try {
        renameSync(lock, stale);
        rmSync(stale, { recursive: true, force: true });
        continue;
      } catch (error) {
        rmSync(stale, { recursive: true, force: true });
        if (!['ENOENT', 'EEXIST'].includes(error.code)) throw error;
      }
    }
    if (Date.now() - started >= timeout) throw new Error(`timed out waiting for build lock ${lock}`);
    pause(Math.min(50, Math.max(1, timeout - (Date.now() - started))));
  }
}

function release() {
  try {
    const owner = JSON.parse(readFileSync(lock, 'utf8'));
    if (owner.token === token) rmSync(lock, { force: true });
  } catch {}
  rmSync(ownerFile, { force: true });
}

try { acquire(); } catch (error) { rmSync(ownerFile, { force: true }); throw error; }
const tmp = join(dirname(out), `.${basename(out)}.tmp-${token}`);
const backup = join(dirname(out), `.${basename(out)}.backup-${token}`);
let hash;
let map;
try {
  mkdirSync(tmp);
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
  release();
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
