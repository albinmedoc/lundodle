import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, constants as FS, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const CONTENT_REVIEW_MANIFEST = '.lundodle-content-review.json';
export const CONTENT_REVIEW_CHUNK_SIZE = 64 * 1024;
export const contentReviewArtifactPaths = (city: string) => ({ quizAll: `build/${city}/data/quiz-all.json`, style: `build/${city}/site/style.json`, map: `build/${city}/site/map.pmtiles`, districts: `build/${city}/data/districts.geojson`, streetIndex: `.cache/${city}/streets.json` });
export const contentReviewSha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

function commonDirectory(root: string): string {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0 || !isAbsolute(result.stdout.trim())) throw new Error('controller Git common directory is unavailable');
  const directory = realpathSync(resolve(result.stdout.trim())); if (!lstatSync(directory).isDirectory()) throw new Error('controller Git common directory is unsafe'); return directory;
}

function canonicalWorkspace(workspace: string): string { return existsSync(workspace) ? realpathSync(workspace) : resolve(workspace); }

export function contentReviewAttestationPath(root: string, workspace: string, city: string, controllerRevision: string): string {
  const canonical = canonicalWorkspace(workspace); const key = contentReviewSha(Buffer.from(`${canonical}\0${city}\0${controllerRevision}`));
  return join(commonDirectory(root), 'lundodle-content-review-attestations', `${key}.json`);
}

function mapAuthentication(path: string, chunkSize = CONTENT_REVIEW_CHUNK_SIZE): { size: number, chunkSize: number, sha256: string[], fileSha256: string } {
  const descriptor = openSync(path, FS.O_RDONLY | FS.O_NOFOLLOW); const size = fstatSync(descriptor).size; const hashes: string[] = []; const fileHash = createHash('sha256'); const buffer = Buffer.allocUnsafe(chunkSize);
  try {
    for (let offset = 0; offset < size; offset += chunkSize) {
      const length = Math.min(chunkSize, size - offset); let read = 0;
      while (read < length) { const count = readSync(descriptor, buffer, read, length - read, offset + read); if (!count) throw new Error('preview map ended while hashing'); read += count; }
      const bytes = buffer.subarray(0, length); hashes.push(contentReviewSha(bytes)); fileHash.update(bytes);
    }
  } finally { closeSync(descriptor); }
  return { size, chunkSize, sha256: hashes, fileSha256: fileHash.digest('hex') };
}

export function createContentReviewTrust(workspace: string, city: string, controllerRevision: string): { manifest: any, manifestBytes: Buffer, attestation: any } {
  const canonical = realpathSync(workspace); const paths = contentReviewArtifactPaths(city); const map = mapAuthentication(resolve(canonical, paths.map));
  const artifacts = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, { path, sha256: key === 'map' ? map.fileSha256 : contentReviewSha(readFileSync(resolve(canonical, path))) }]));
  const manifest = { version: 1, city, workspace: canonical, controllerRevision, artifacts }; const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`); const identity = statSync(canonical, { bigint: true });
  const attestation = { version: 1, workspace: canonical, workspaceIdentity: { dev: String(identity.dev), ino: String(identity.ino) }, city, controllerRevision, manifestSha256: contentReviewSha(manifestBytes), artifacts, mapChunks: { path: paths.map, size: map.size, chunkSize: map.chunkSize, sha256: map.sha256 } };
  return { manifest, manifestBytes, attestation };
}

function safeAttestationDirectory(path: string): void {
  mkdirSync(path, { recursive: true }); const stat = lstatSync(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('content review attestation directory is unsafe');
}

export function clearContentReviewAttestation(root: string, workspace: string, city: string, controllerRevision: string): void {
  const file = contentReviewAttestationPath(root, workspace, city, controllerRevision); const directory = dirname(file);
  if (!existsSync(directory)) return; const stat = lstatSync(directory); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('content review attestation directory is unsafe');
  if (!existsSync(file)) return; const fileStat = lstatSync(file); if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new Error('content review attestation path is unsafe'); rmSync(file);
}

export function writeContentReviewAttestation(root: string, workspace: string, city: string, controllerRevision: string, attestation: any): string {
  const file = contentReviewAttestationPath(root, workspace, city, controllerRevision); const directory = dirname(file); safeAttestationDirectory(directory); const temporary = join(directory, `.${process.pid}-${Date.now()}-${contentReviewSha(Buffer.from(file)).slice(0, 12)}.tmp`);
  try { writeFileSync(temporary, `${JSON.stringify(attestation, null, 2)}\n`, { flag: 'wx', mode: 0o600 }); renameSync(temporary, file); } finally { rmSync(temporary, { force: true }); }
  return file;
}
