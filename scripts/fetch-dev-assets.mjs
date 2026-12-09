import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { devAssetPaths, devAssetsArchiveName, devAssetsTag } from './lib/dev-assets.mts';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, generatedFileExists, readGeneratedFile, readGeneratedText, writeGeneratedFiles } from './lib/city.mts';
import { validateDevAsset } from './lib/map-asset-validation.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const TAG = devAssetsTag(context);
const FILE = devAssetsArchiveName(context);
const RELATIVE = devAssetPaths(context);
const STAMP = `.cache/${context.config.id}/dev-assets.tag`;
const tmp = `.cache/${context.config.id}/.${FILE}.${process.pid}.${randomUUID()}.tmp`;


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
let extracted = new Map();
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
  const archive = readGeneratedFile(context, tmp);
  const got = createHash('sha256').update(archive).digest('hex');
  if (got !== expected) throw new Error(`checksum mismatch: expected ${expected}, got ${got}`);
  const tar = gunzipSync(archive);
  extracted = new Map();
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, length) => header.subarray(start, start + length).toString().replace(/\0.*$/s, '');
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join('/');
    const sizeText = field(124, 12).trim();
    const size = sizeText ? Number.parseInt(sizeText, 8) : 0;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`invalid archive size for ${name}`);
    const type = header[156];
    if (type !== 0 && type !== 48) throw new Error(`archive entry is not a regular file: ${name}`);
    if (extracted.has(name)) throw new Error(`duplicate archive entry: ${name}`);
    const start = offset + 512;
    const end = start + size;
    if (end > tar.length) throw new Error(`truncated archive entry: ${name}`);
    extracted.set(name, Buffer.from(tar.subarray(start, end)));
    offset = start + Math.ceil(size / 512) * 512;
  }
  const listed = [...extracted.keys()].sort();
  const wanted = [...RELATIVE].sort();
  if (listed.length !== wanted.length || listed.some((path, index) => path !== wanted[index])) throw new Error('archive contains files outside the selected city namespace');
  console.log('fetch-dev-assets: checksum and contents ok');
}

function unpack() {
  console.log(`fetch-dev-assets: unpacking ${context.config.id} …`);
  const writes = [];
  for (const relative of RELATIVE) {
    const data = extracted.get(relative);
    if (!data) throw new Error(`archive entry is missing: ${relative}`);
    validateDevAsset(relative, data);
    writes.push({ relative, data });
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
}
