import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { devAssetPaths, devAssetsArchiveName, devAssetsTag } from './lib/dev-assets.mts';
import { arg, cityArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const TAG = devAssetsTag(context);
const FILE = devAssetsArchiveName(context);
const RELATIVE = devAssetPaths(context);
const CHECKS = RELATIVE.map((path) => context.path(path));
const STAMP = context.cachePath('dev-assets.tag');
const tmp = context.cachePath(`.${FILE}.${process.pid}.${randomUUID()}.tmp`);
const extract = context.cachePath(`.dev-assets-extract-${process.pid}-${randomUUID()}`);
const staged = [];

function allPresent() {
  return CHECKS.every((path) => existsSync(path));
}

const stamp = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : '';
if (allPresent() && stamp === TAG) {
  console.log(`fetch-dev-assets: ${TAG} present, nothing to do`);
  process.exit(0);
}

function repository() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = execFileSync('git', ['remote', 'get-url', '--', 'origin'], { cwd: context.root, encoding: 'utf8' }).trim();
  const match = url.match(/([^/:]+\/[^/]+?)(?:\.git)?$/);
  if (!match) throw new Error(`cannot read the repository from ${url}`);
  return match[1];
}

function published(repo, tag) {
  try {
    execFileSync('gh', ['api', `repos/${repo}/releases/tags/${tag}`, '--silent'], { cwd: context.root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function newest(repo) {
  const prefix = `dev-assets-${context.config.id}-`;
  return execFileSync('gh', ['release', 'list', '--repo', repo, '--limit', '50', '--json', 'tagName', '--jq', '.[].tagName'], { cwd: context.root, encoding: 'utf8' })
    .split('\n').find((tag) => tag.startsWith(prefix));
}

function asset(repo, tag, name) {
  const id = execFileSync('gh', ['api', `repos/${repo}/releases/tags/${tag}`, '--jq', `.assets[] | select(.name == ${JSON.stringify(name)}) | .id`], { cwd: context.root, encoding: 'utf8' }).trim();
  if (!id) throw new Error(`${name} is not attached to ${tag}`);
  return execFileSync('gh', ['api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${id}`], { cwd: context.root, maxBuffer: 1 << 30 });
}

let expected = '';
let tag = TAG;
function download() {
  const repo = repository();
  if (!published(repo, TAG)) {
    const why = `${TAG} is not published: the map data inputs changed and the deploy has not rebuilt them yet`;
    if (process.env.CI) throw new Error(why);
    if (allPresent()) {
      console.warn(`fetch-dev-assets: ${why}; keeping ${stamp || 'the map data already here'}`);
      process.exit(0);
    }
    tag = newest(repo);
    if (!tag) throw new Error(why);
    console.warn(`fetch-dev-assets: ${why}; using ${tag}`);
  }
  console.log(`fetch-dev-assets: downloading ${tag}/${FILE} …`);
  expected = asset(repo, tag, `${FILE}.sha256`).toString().trim();
  mkdirSync(context.cache, { recursive: true });
  writeFileSync(tmp, asset(repo, tag, FILE));
}

function verify() {
  const got = createHash('sha256').update(readFileSync(tmp)).digest('hex');
  if (got !== expected) throw new Error(`checksum mismatch: expected ${expected}, got ${got}`);
  const listed = execFileSync('tar', ['tzf', tmp], { cwd: context.root, encoding: 'utf8' }).trim().split('\n').filter(Boolean).sort();
  const wanted = [...RELATIVE].sort();
  if (listed.length !== wanted.length || listed.some((path, index) => path !== wanted[index])) throw new Error('archive contains files outside the selected city namespace');
  console.log('fetch-dev-assets: checksum and contents ok');
}

function unpack() {
  console.log(`fetch-dev-assets: unpacking ${context.config.id} …`);
  mkdirSync(extract, { recursive: true });
  execFileSync('tar', ['xzf', tmp, '-C', extract], { cwd: context.root, stdio: 'inherit' });
  for (const relative of RELATIVE) {
    const source = join(extract, relative);
    if (!lstatSync(source).isFile()) throw new Error(`archive entry is not a regular file: ${relative}`);
    const target = context.path(relative);
    mkdirSync(dirname(target), { recursive: true });
    const stage = join(dirname(target), `.${process.pid}.${randomUUID()}.dev-asset.tmp`);
    copyFileSync(source, stage);
    staged.push({ stage, target });
  }
  for (const entry of staged) renameSync(entry.stage, entry.target);
}

try {
  download();
  verify();
  unpack();
  if (!allPresent()) throw new Error('archive unpacked but expected files are missing');
  mkdirSync(dirname(STAMP), { recursive: true });
  writeFileSync(STAMP, `${tag}\n`);
  console.log(`fetch-dev-assets: ${tag} done`);
} catch (error) {
  console.error(`fetch-dev-assets: ${error.message}`);
  process.exitCode = 1;
} finally {
  for (const entry of staged) rmSync(entry.stage, { force: true });
  rmSync(tmp, { force: true });
  rmSync(extract, { recursive: true, force: true });
}
