import { lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { devAssetPaths, devAssetsArchiveName, devAssetsTag } from './lib/dev-assets.mts';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, generatedFileExists, readGeneratedFile, readGeneratedText, writeGeneratedFiles } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const TAG = devAssetsTag(context);
const FILE = devAssetsArchiveName(context);
const RELATIVE = devAssetPaths(context);
const STAMP = `.cache/${context.config.id}/dev-assets.tag`;
const tmp = `.cache/${context.config.id}/.${FILE}.${process.pid}.${randomUUID()}.tmp`;
const extract = `.cache/${context.config.id}/.dev-assets-extract-${process.pid}-${randomUUID()}`;

function allPresent() {
  return RELATIVE.every((path) => generatedFileExists(context, path));
}

const stamp = generatedFileExists(context, STAMP) ? readGeneratedText(context, STAMP).trim() : '';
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
  mkdirSync(context.generatedPath(`.cache/${context.config.id}`), { recursive: true });
  const archive = asset(repo, tag, FILE);
  writeFileSync(context.generatedPath(tmp), archive);
}

function verify() {
  const got = createHash('sha256').update(readGeneratedFile(context, tmp)).digest('hex');
  if (got !== expected) throw new Error(`checksum mismatch: expected ${expected}, got ${got}`);
  const listed = execFileSync('tar', ['tzf', context.generatedPath(tmp)], { cwd: context.root, encoding: 'utf8' }).trim().split('\n').filter(Boolean).sort();
  const wanted = [...RELATIVE].sort();
  if (listed.length !== wanted.length || listed.some((path, index) => path !== wanted[index])) throw new Error('archive contains files outside the selected city namespace');
  console.log('fetch-dev-assets: checksum and contents ok');
}

function unpack() {
  console.log(`fetch-dev-assets: unpacking ${context.config.id} …`);
  mkdirSync(context.generatedPath(extract), { recursive: true });
  execFileSync('tar', ['xzf', context.generatedPath(tmp), '-C', context.generatedPath(extract)], { cwd: context.root, stdio: 'inherit' });
  const writes = [];
  for (const relative of RELATIVE) {
    const source = context.generatedPath(`${extract}/${relative}`);
    if (!lstatSync(source).isFile()) throw new Error(`archive entry is not a regular file: ${relative}`);
    writes.push({ relative, data: readGeneratedFile(context, `${extract}/${relative}`) });
  }
  writes.push({ relative: STAMP, data: `${tag}\n` });
  writeGeneratedFiles(context, writes);
}

function errorMessages(error) {
  return error instanceof AggregateError ? [error.message, ...error.errors.flatMap(errorMessages)] : [error instanceof Error ? error.message : String(error)];
}

try {
  download();
  verify();
  unpack();
  if (!allPresent()) throw new Error('archive unpacked but expected files are missing');
  if (readGeneratedText(context, STAMP) !== `${tag}\n`) throw new Error('archive unpacked but the release stamp is missing');
  console.log(`fetch-dev-assets: ${tag} done`);
} catch (error) {
  for (const message of errorMessages(error)) console.error(`fetch-dev-assets: ${message}`);
  process.exitCode = 1;
} finally {
  try { rmSync(context.generatedPath(tmp), { force: true }); } catch {}
  try { rmSync(context.generatedPath(extract), { recursive: true, force: true }); } catch {}
}
