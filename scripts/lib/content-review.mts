import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, constants as FS, createReadStream, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync, type Stats } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { metersBetween } from '../../src/app/geo.mjs';
import { cityContext, runtimeCityConfig } from './city.mts';
import { assertQuizCity } from './quiz.mts';
import { areaItems } from './quiz/areas.mts';
import { selectStreet, streetItems, streetPieces } from './quiz/streets.mts';
import { MIME } from './site.mts';
import { CONTENT_REVIEW_CHUNK_SIZE, CONTENT_REVIEW_MANIFEST, contentReviewArtifactPaths, contentReviewAttestationPath, contentReviewSha } from './content-review-attestation.mts';

const REPOSITORY = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const MARKER = '.lundodle-unreleased-preview.json';
const WORLD_BOUNDS: Bounds = [-180, -90, 180, 90];

const REVIEW_FIELDS = ['version', 'contentType', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions'];
const DECISION_FIELDS = ['name', 'status', 'checks', 'notes', 'evidenceRefs'];
const PREVIEW_FIELDS = ['name', 'kind', 'label', 'point', 'geometry', 'about', 'source'];
const PREVIEW_RUNTIME_FIELDS = { area: ['streetview', 'neighbours', 'beside'], street: ['streetview'] } as const;
const ATTRIBUTION_FIELDS = ['text', 'license', 'url', 'placement'];
const COMMON_PROVENANCE_FIELDS = ['name', 'source_urls', 'access_date', 'license_reuse_status', 'license_reuse_basis', 'attribution', 'editorial_decision'];

export const CONTENT_CHECK_IDS = {
  area: ['identity_source', 'generated_district', 'representative_geometry', 'name_and_kind', 'preview_placement', 'description_and_provenance', 'attribution'],
  street: ['identity_source', 'generated_street', 'representative_geometry', 'name_and_kind', 'preview_placement', 'description_and_provenance', 'attribution'],
} as const;

type JsonObject = Record<string, any>;
type Bounds = [number, number, number, number];
type Position = [number, number];
type Kind = keyof typeof CONTENT_CHECK_IDS;
type ComposeOptions = { kind: Kind, root?: string, city: string, workspace: string, start?: number, limit?: number };
type SourceSnapshot = { path: string, relative: string, bytes: Buffer, value: any };
type PreviewArtifacts = { quizAll: SourceSnapshot, style: SourceSnapshot, map: { path: string, sha256: string, size: number, chunkSize: number, chunks: string[] }, districts: SourceSnapshot, streetIndex: SourceSnapshot };
type DirectoryPin = { path: string, dev: number | bigint, ino: number | bigint };
type AuthenticatedAssets = { style: Buffer, map: { descriptor: number, size: number, chunkSize: number, chunks: string[] } };

function fail(message: string): never { throw new Error(message); }
function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  return value as JsonObject;
}
function exact(value: unknown, label: string, fields: readonly string[], optional: readonly string[] = []): JsonObject {
  const found = object(value, label);
  const allowed = new Set([...fields, ...optional]);
  for (const key of Object.keys(found)) if (!allowed.has(key)) fail(`unknown field: ${label}.${key}`);
  for (const field of fields) if (!Object.hasOwn(found, field)) fail(`missing field: ${label}.${field}`);
  return found;
}
function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} must be a nonblank string`);
  return value;
}
function httpUrl(value: unknown, label: string): string {
  const result = text(value, label);
  let parsed: URL;
  try { parsed = new URL(result); } catch { return fail(`${label} must be an http URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) fail(`${label} must be an http URL`);
  return result;
}
function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be finite`);
  return value;
}
function date(value: unknown, label: string): string {
  const result = text(value, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) fail(`${label} must use YYYY-MM-DD`);
  const parsed = new Date(`${result}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== result) fail(`${label} is invalid`);
  return result;
}
function sha(bytes: string | Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function shaFile(path: string): string {
  const hash = createHash('sha256'); const buffer = Buffer.allocUnsafe(64 * 1024); const descriptor = openSync(path, FS.O_RDONLY | FS.O_NOFOLLOW);
  try { for (let count = readSync(descriptor, buffer, 0, buffer.length, null); count > 0; count = readSync(descriptor, buffer, 0, buffer.length, null)) hash.update(buffer.subarray(0, count)); }
  finally { closeSync(descriptor); }
  return hash.digest('hex');
}
function verifyMapAuthentication(path: string, size: number, chunkSize: number, chunks: string[], fileHash: string): boolean {
  const descriptor = openSync(path, FS.O_RDONLY | FS.O_NOFOLLOW); const stat = fstatSync(descriptor); const hash = createHash('sha256'); const buffer = Buffer.allocUnsafe(chunkSize);
  try {
    if (stat.size !== size) return false;
    for (let index = 0, offset = 0; offset < size; index++, offset += chunkSize) { const length = Math.min(chunkSize, size - offset); let read = 0; while (read < length) { const count = readSync(descriptor, buffer, read, length - read, offset + read); if (!count) return false; read += count; } const bytes = buffer.subarray(0, length); if (sha(bytes) !== chunks[index]) return false; hash.update(bytes); }
    return hash.digest('hex') === fileHash;
  } finally { closeSync(descriptor); }
}
function regular(path: string, label: string): string {
  safeExisting(path, label, false);
  return path;
}
function snapshot(path: string, relativePath: string, label: string): SourceSnapshot {
  const bytes = readFileSync(regular(path, label));
  let value;
  try { value = JSON.parse(bytes.toString()); } catch { fail(`${label} must be valid JSON`); }
  return { path, relative: relativePath, bytes, value };
}
function existingWorkspace(value: string): string {
  if (!isAbsolute(value)) fail('--workspace must be absolute');
  const workspace = resolve(value); let current = parse(workspace).root;
  for (const part of relative(current, workspace).split(sep).filter(Boolean)) {
    current = resolve(current, part); const stat = lstatSync(current);
    if (stat.isSymbolicLink()) fail(`workspace path contains a symlink: ${current}`);
  }
  if (!lstatSync(workspace).isDirectory() || realpathSync(workspace) !== workspace) fail('--workspace must be a safe existing directory');
  return workspace;
}
function bbox(value: unknown): Bounds {
  const document = exact(value, 'bbox', ['name', 'description', 'bbox']);
  text(document.name, 'bbox.name'); text(document.description, 'bbox.description');
  const found = exact(document.bbox, 'bbox.bbox', ['west', 'south', 'east', 'north']);
  const result: Bounds = [finite(found.west, 'bbox.west'), finite(found.south, 'bbox.south'), finite(found.east, 'bbox.east'), finite(found.north, 'bbox.north')];
  if (result[0] < -180 || result[2] > 180 || result[1] < -90 || result[3] > 90 || result[0] >= result[2] || result[1] >= result[3]) fail('bbox coordinates are invalid');
  return result;
}
function coordinate(value: unknown, label: string): Position {
  if (!Array.isArray(value) || value.length !== 2) fail(`${label} must be a longitude/latitude pair`);
  const result: Position = [finite(value[0], `${label}[0]`), finite(value[1], `${label}[1]`)];
  if (result[0] < -180 || result[0] > 180 || result[1] < -90 || result[1] > 90) fail(`${label} is outside longitude/latitude range`);
  return result;
}
function position(value: unknown, label: string, bounds: Bounds): Position {
  const result = coordinate(value, label);
  if (result[0] < bounds[0] || result[0] > bounds[2] || result[1] < bounds[1] || result[1] > bounds[3]) fail(`${label} is outside preview coverage bounds`);
  return result;
}
function positions(value: unknown, label: string, minimum: number, bounds: Bounds): Position[] {
  if (!Array.isArray(value) || value.length < minimum) fail(`${label} must contain at least ${minimum} positions`);
  return value.map((entry, index) => position(entry, `${label}[${index}]`, bounds));
}
function polygon(value: unknown, label: string, bounds: Bounds): Position[][] {
  if (!Array.isArray(value) || value.length === 0) fail(`${label} polygon must contain a ring`);
  return value.map((entry, index) => {
    const ring = positions(entry, `${label}[${index}]`, 4, bounds);
    if (!isDeepStrictEqual(ring[0], ring.at(-1))) fail(`${label}[${index}] polygon ring must be closed`);
    return ring;
  });
}
function geometry(value: unknown, label: string, bounds: Bounds, accepted: readonly string[]): JsonObject {
  const found = exact(value, label, ['type', 'coordinates']); const type = text(found.type, `${label}.type`);
  if (!accepted.includes(type)) fail(`${label}.type must be ${accepted.join(' or ')}`);
  let coordinates;
  if (type === 'Polygon') coordinates = polygon(found.coordinates, `${label}.coordinates`, bounds);
  else if (type === 'MultiPolygon') {
    if (!Array.isArray(found.coordinates) || !found.coordinates.length) fail(`${label}.coordinates must contain a polygon`);
    coordinates = found.coordinates.map((entry: unknown, index: number) => polygon(entry, `${label}.coordinates[${index}]`, bounds));
  } else {
    if (!Array.isArray(found.coordinates) || !found.coordinates.length) fail(`${label}.coordinates must contain a line`);
    coordinates = found.coordinates.map((entry: unknown, index: number) => positions(entry, `${label}.coordinates[${index}]`, 2, bounds));
  }
  return { type, coordinates };
}
function noVerified(value: unknown, path = 'evidence'): void {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'verified')) fail(`${path} recursively forbids a verified key`);
  if (Array.isArray(value)) value.forEach((entry, index) => noVerified(entry, `${path}[${index}]`));
  else for (const [key, entry] of Object.entries(value)) noVerified(entry, `${path}.${key}`);
}
function repositoryFor(root: string): string {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0 || !result.stdout.trim()) fail('controller root must belong to a Git repository');
  return resolve(result.stdout.trim());
}
function gitBlob(repository: string, revision: string, path: string): Buffer {
  const result = spawnSync('git', ['show', `${revision}:${path}`], { cwd: repository, encoding: null });
  if (result.status !== 0 || !Buffer.isBuffer(result.stdout)) fail(`preview marker revision cannot provide ${path}`);
  return result.stdout;
}
function previewMarker(workspace: string, city: string, repository: string, inputs: SourceSnapshot[]): JsonObject {
  const marker = exact(snapshot(join(workspace, MARKER), MARKER, 'preview marker').value, 'preview marker', ['version', 'city', 'workspace', 'controllerRevision', 'mode']);
  if (marker.version !== 1 || marker.city !== city || marker.workspace !== workspace || marker.mode !== 'unreleased-local-preview' || !/^[0-9a-f]{40}$/.test(marker.controllerRevision)) fail('preview marker identity is invalid');
  for (const input of inputs) if (!gitBlob(repository, marker.controllerRevision, input.relative).equals(input.bytes)) fail(`preview marker revision bytes are stale: ${input.relative}`);
  return { city: marker.city, controllerRevision: marker.controllerRevision, mode: marker.mode };
}
function previewArtifacts(repository: string, workspace: string, city: string, marker: JsonObject): PreviewArtifacts {
  const manifest = snapshot(join(workspace, CONTENT_REVIEW_MANIFEST), CONTENT_REVIEW_MANIFEST, 'content review manifest');
  const document = exact(manifest.value, 'content review manifest', ['version', 'city', 'workspace', 'controllerRevision', 'artifacts']);
  if (document.version !== 1 || document.city !== city || document.workspace !== workspace || document.controllerRevision !== marker.controllerRevision) fail('content review manifest identity is invalid');
  const paths = contentReviewArtifactPaths(city); const entries = exact(document.artifacts, 'content review manifest.artifacts', Object.keys(paths));
  const attestationFile = contentReviewAttestationPath(repository, workspace, city, marker.controllerRevision); const attestation = exact(snapshot(attestationFile, relative(repository, attestationFile), 'controller content review attestation').value, 'controller content review attestation', ['version', 'workspace', 'workspaceIdentity', 'city', 'controllerRevision', 'manifestSha256', 'artifacts', 'mapChunks']);
  const workspaceStat = statSync(workspace, { bigint: true }); const identity = exact(attestation.workspaceIdentity, 'controller content review attestation.workspaceIdentity', ['dev', 'ino']);
  if (attestation.version !== 1 || attestation.workspace !== workspace || attestation.city !== city || attestation.controllerRevision !== marker.controllerRevision || identity.dev !== String(workspaceStat.dev) || identity.ino !== String(workspaceStat.ino)) fail('controller content review attestation workspace identity is invalid');
  if (attestation.manifestSha256 !== contentReviewSha(manifest.bytes)) fail('controller content review attestation does not authenticate the workspace manifest');
  const attestedArtifacts = exact(attestation.artifacts, 'controller content review attestation.artifacts', Object.keys(paths));
  for (const key of Object.keys(paths)) exact(attestedArtifacts[key], `controller content review attestation.artifacts.${key}`, ['path', 'sha256']);
  if (!isDeepStrictEqual(attestedArtifacts, entries)) fail('controller content review attestation artifact identity mismatch');
  const readJson = (key: keyof typeof paths): SourceSnapshot => {
    const entry = exact(entries[key], `content review manifest.artifacts.${key}`, ['path', 'sha256']);
    if (entry.path !== paths[key] || !/^[0-9a-f]{64}$/.test(entry.sha256)) fail(`content review manifest ${key} identity is invalid`);
    const artifact = snapshot(resolve(workspace, paths[key]), paths[key], `preview artifact ${key}`);
    if (sha(artifact.bytes) !== entry.sha256) fail(`content review manifest hash is stale: ${paths[key]}`);
    return artifact;
  };
  const mapEntry = exact(entries.map, 'content review manifest.artifacts.map', ['path', 'sha256']);
  if (mapEntry.path !== paths.map || !/^[0-9a-f]{64}$/.test(mapEntry.sha256)) fail('content review manifest map identity is invalid');
  const mapChunks = exact(attestation.mapChunks, 'controller content review attestation.mapChunks', ['path', 'size', 'chunkSize', 'sha256']);
  if (mapChunks.path !== paths.map || !Number.isSafeInteger(mapChunks.size) || mapChunks.size < 1 || mapChunks.chunkSize !== CONTENT_REVIEW_CHUNK_SIZE || !Array.isArray(mapChunks.sha256) || mapChunks.sha256.length !== Math.ceil(mapChunks.size / mapChunks.chunkSize) || mapChunks.sha256.some((hash: unknown) => typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash))) fail('controller content review attestation map chunks are invalid');
  const map = regular(resolve(workspace, paths.map), 'preview artifact map');
  if (!verifyMapAuthentication(map, mapChunks.size, mapChunks.chunkSize, mapChunks.sha256, mapEntry.sha256)) fail(`content review manifest hash is stale: ${paths.map}`);
  return { quizAll: readJson('quizAll'), style: readJson('style'), map: { path: map, sha256: mapEntry.sha256, size: mapChunks.size, chunkSize: mapChunks.chunkSize, chunks: [...mapChunks.sha256] }, districts: readJson('districts'), streetIndex: readJson('streetIndex') };
}
function provenanceCommon(value: unknown, label: string, specific: string): JsonObject {
  const item = exact(value, label, [...COMMON_PROVENANCE_FIELDS, specific]);
  text(item.name, `${label}.name`);
  if (!Array.isArray(item.source_urls) || !item.source_urls.length) fail(`${label}.source_urls is invalid`);
  item.source_urls.forEach((entry: unknown, index: number) => httpUrl(entry, `${label}.source_urls[${index}]`));
  date(item.access_date, `${label}.access_date`);
  for (const field of ['license_reuse_status', 'license_reuse_basis', 'editorial_decision']) text(item[field], `${label}.${field}`);
  const attribution = exact(item.attribution, `${label}.attribution`, ATTRIBUTION_FIELDS);
  text(attribution.text, `${label}.attribution.text`); text(attribution.license, `${label}.attribution.license`); httpUrl(attribution.url, `${label}.attribution.url`); text(attribution.placement, `${label}.attribution.placement`);
  return item;
}
function provenanceDto(item: JsonObject): JsonObject {
  return { accessDate: item.access_date, reuseStatus: item.license_reuse_status, reuseBasis: item.license_reuse_basis, attribution: { ...item.attribution }, editorialDecision: item.editorial_decision };
}
function common(root: string, city: string, workspace: string): { context: ReturnType<typeof cityContext>, bounds: Bounds, bbox: SourceSnapshot, pending: SourceSnapshot, artifacts: PreviewArtifacts, quiz: JsonObject, previewBounds: Bounds } {
  const context = cityContext(city, root); const prefix = relative(root, context.cityRoot).split(sep).join('/');
  const bboxInput = snapshot(context.cityPath('bbox.json'), `${prefix}/bbox.json`, 'city bbox');
  const pending = snapshot(context.cityPath('learn/pending.json'), `${prefix}/learn/pending.json`, 'pending source');
  const bounds = bbox(bboxInput.value);
  const repository = repositoryFor(root); const marker = previewMarker(workspace, city, repository, [bboxInput, pending]);
  const artifacts = previewArtifacts(repository, workspace, city, marker); const quiz = artifacts.quizAll.value;
  assertQuizCity(quiz, runtimeCityConfig(context.config)); if (!Array.isArray(quiz.items)) fail('preview quiz items must be an array');
  const style = artifacts.style.value;
  if (style?.name !== context.config.cityName || style?.sources?.openmaptiles?.url !== 'pmtiles://map.pmtiles') fail('preview style city/map identity mismatch');
  const previewBounds = style.sources.openmaptiles.bounds;
  if (!Array.isArray(previewBounds) || previewBounds.length !== 4 || !isDeepStrictEqual(previewBounds, bounds)) fail('preview style bounds do not match the current city bbox');
  return { context, bounds, bbox: bboxInput, pending, artifacts, quiz, previewBounds: bounds };
}
function pendingNames(value: unknown, kind: Kind): string[] {
  const document = exact(value, 'pending', ['areas', 'streets', 'bridges', 'landmarks']);
  for (const section of ['areas', 'streets', 'bridges', 'landmarks']) if (!Array.isArray(document[section])) fail(`pending.${section} must be an array`);
  const names = document[`${kind}s`].map((entry: unknown, index: number) => text(entry, `pending.${kind}s[${index}]`));
  if (new Set(names).size !== names.length) fail(`pending.${kind}s contains duplicate names`);
  return names;
}
function previewProjection(raw: unknown, kind: Kind, name: string, bounds: Bounds): JsonObject {
  const item = exact(raw, `${name} preview`, PREVIEW_FIELDS, PREVIEW_RUNTIME_FIELDS[kind]);
  if (item.name !== name || item.kind !== kind) fail(`${name} preview name or kind mismatch`);
  text(item.label, `${name} preview label`); position(item.point, `${name} preview point`, bounds);
  const accepted = kind === 'area' ? ['Polygon', 'MultiPolygon'] : ['MultiLineString'];
  return { name: item.name, kind: item.kind, label: item.label, point: item.point, geometry: geometry(item.geometry, `${name} preview geometry`, kind === 'street' ? WORLD_BOUNDS : bounds, accepted), about: text(item.about, `${name} preview about`), source: httpUrl(item.source, `${name} preview source`) };
}
function uniquePreview(quiz: JsonObject, kind: Kind, name: string, bounds: Bounds): JsonObject {
  const matches = quiz.items.filter((item: JsonObject) => item?.name === name && item?.kind === kind);
  if (matches.length !== 1) fail(`${name} ${kind} preview item must be unique`);
  return previewProjection(matches[0], kind, name, bounds);
}
function areaRecords(base: ReturnType<typeof common>, root: string): { inputs: SourceSnapshot[], generated: SourceSnapshot, records: JsonObject[] } {
  const prefix = relative(root, base.context.cityRoot).split(sep).join('/');
  const canonical = snapshot(base.context.cityPath('learn/about.json'), `${prefix}/learn/about.json`, 'area canonical source');
  const provenance = snapshot(base.context.cityPath('editorial/area-review.json'), `${prefix}/editorial/area-review.json`, 'area provenance ledger');
  const generated = base.artifacts.districts;
  const names = pendingNames(base.pending.value, 'area');
  const about = exact(canonical.value, 'about', ['areas']); const areas = object(about.areas, 'about.areas');
  const ledger = exact(provenance.value, 'area provenance', ['version', 'areas']);
  if (ledger.version !== 1 || !Array.isArray(ledger.areas)) fail('area provenance ledger must retain exact version 1 schema');
  const proofs = ledger.areas.map((entry: unknown, index: number) => provenanceCommon(entry, `area provenance.areas[${index}]`, 'geometry_source'));
  const collection = exact(generated.value, 'generated districts', ['type', 'features']);
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) fail('generated districts must be a FeatureCollection');
  const features = collection.features.map((entry: unknown, index: number) => {
    const feature = exact(entry, `generated districts.features[${index}]`, ['type', 'properties', 'geometry']);
    if (feature.type !== 'Feature') fail(`generated district ${index} must be a Feature`);
    const properties = exact(feature.properties, `generated district ${index}.properties`, ['name']); const name = text(properties.name, `generated district ${index}.name`);
    return { type: 'Feature', properties: { name }, geometry: feature.geometry };
  });
  const featureNames = features.map((entry) => entry.properties.name);
  if (new Set(featureNames).size !== featureNames.length) fail('generated district names must be unique');
  if (proofs.length !== names.length) fail('area pending/provenance parity length mismatch');
  const records = names.map((name, index) => {
    if (proofs[index].name !== name) fail(`area pending/provenance order mismatch at ${index + 1}`);
    const canonicalRecord = exact(areas[name], `about.areas.${name}`, ['text', 'source', 'verified']);
    const safeCanonical = { text: text(canonicalRecord.text, `${name}.text`), source: httpUrl(canonicalRecord.source, `${name}.source`) };
    if (canonicalRecord.verified !== false) fail(`${name} must remain verified false for review`);
    if (!proofs[index].source_urls.includes(safeCanonical.source)) fail(`${name} area source/provenance mismatch`);
    const identity = exact(proofs[index].geometry_source, `${name}.geometry_source`, ['kind', 'name']);
    if (identity.kind !== 'generated-district' || identity.name !== name) fail(`${name} area generated identity mismatch`);
    const matches = features.filter((feature) => feature.properties.name === name); if (matches.length !== 1) fail(`${name} generated district must be unique`);
    const selected = { ...matches[0], geometry: geometry(matches[0].geometry, `${name} district geometry`, base.bounds, ['Polygon', 'MultiPolygon']) };
    const preview = uniquePreview(base.quiz, 'area', name, base.bounds);
    const expectedPreview = areaItems({ type: 'FeatureCollection', features: [selected] } as any, { areas: { [name]: canonicalRecord } } as any)[0];
    if (!isDeepStrictEqual(preview, expectedPreview)) fail(`${name} area preview projection mismatch`);
    const featureHash = sha(JSON.stringify(selected));
    return { name, canonical: safeCanonical, provenance: provenanceDto(proofs[index]), generatedIdentity: { name, sha256: featureHash }, preview, evidenceRefs: [{ type: 'identity-source', url: safeCanonical.source }, { type: 'generated-district', name, sha256: featureHash }, { type: 'provenance-record', name, accessDate: proofs[index].access_date }, { type: 'preview-item', name, sha256: sha(JSON.stringify(preview)) }] };
  });
  return { inputs: [canonical, provenance], generated, records };
}
function streetRecords(base: ReturnType<typeof common>, root: string): { inputs: SourceSnapshot[], generated: SourceSnapshot, records: JsonObject[] } {
  const prefix = relative(root, base.context.cityRoot).split(sep).join('/');
  const canonical = snapshot(base.context.cityPath('learn/streets.json'), `${prefix}/learn/streets.json`, 'street canonical source');
  const provenance = snapshot(base.context.cityPath('editorial/street-review.json'), `${prefix}/editorial/street-review.json`, 'street provenance ledger');
  const generated = base.artifacts.streetIndex;
  const names = pendingNames(base.pending.value, 'street');
  const document = exact(canonical.value, 'streets source', ['streets']); if (!Array.isArray(document.streets)) fail('streets.streets must be an array');
  const canonicalRecords = document.streets.map((entry: unknown, index: number) => {
    const item = exact(entry, `streets.streets[${index}]`, ['name', 'description', 'source', 'verified'], ['near']);
    const result: JsonObject = { name: text(item.name, `streets[${index}].name`), description: text(item.description, `streets[${index}].description`), source: httpUrl(item.source, `streets[${index}].source`) };
    if (item.verified !== false) fail(`${result.name} must remain verified false for review`);
    if (item.near !== undefined) result.near = position(item.near, `${result.name}.near`, base.bounds);
    return result;
  });
  if (new Set(canonicalRecords.map((entry) => entry.name)).size !== canonicalRecords.length) fail('street canonical records must have unique names');
  const ledger = exact(provenance.value, 'street provenance', ['version', 'streets']);
  if (ledger.version !== 1 || !Array.isArray(ledger.streets)) fail('street provenance ledger must retain exact version 1 schema');
  const proofs = ledger.streets.map((entry: unknown, index: number) => provenanceCommon(entry, `street provenance.streets[${index}]`, 'selection_source'));
  if (!Array.isArray(generated.value)) fail('generated street index must be an array');
  const index = generated.value.map((entry: unknown, itemIndex: number) => {
    const item = exact(entry, `street index[${itemIndex}]`, ['name', 'point', 'rank']); const rank = finite(item.rank, `street index[${itemIndex}].rank`);
    if (!Number.isInteger(rank) || rank < 1 || rank > 8) fail(`street index[${itemIndex}].rank is invalid`);
    return { name: text(item.name, `street index[${itemIndex}].name`), point: coordinate(item.point, `street index[${itemIndex}].point`), rank };
  });
  const pieces = streetPieces(base.artifacts.map.path);
  if (shaFile(base.artifacts.map.path) !== base.artifacts.map.sha256) fail('content review manifest hash is stale: preview map');
  if (proofs.length !== names.length) fail('street pending/provenance parity length mismatch');
  const records = names.map((name, recordIndex) => {
    if (proofs[recordIndex].name !== name) fail(`street pending/provenance order mismatch at ${recordIndex + 1}`);
    const matches = canonicalRecords.filter((entry) => entry.name === name); if (matches.length !== 1) fail(`${name} canonical street must be unique`); const record = matches[0];
    if (!proofs[recordIndex].source_urls.includes(record.source)) fail(`${name} street source/provenance mismatch`);
    const candidates = index.filter((entry) => entry.name === name); if (!candidates.length) fail(`${name} is missing from generated street index`);
    const bestRank = Math.min(...candidates.map((entry) => entry.rank)); const top = candidates.filter((entry) => entry.rank === bestRank);
    if (top.length > 1 && !record.near) fail(`${name} has an ambiguous best rank and no near`);
    if (top.length > 1 && record.near) {
      const ranked = top.map((entry) => metersBetween(entry.point, record.near)).toSorted((a, b) => a - b);
      if (ranked[0] === ranked[1]) fail(`${name} near has an exact distance tie`);
    }
    const selectionFailures: string[] = []; const selected = selectStreet(candidates as any, record as any, (message) => selectionFailures.push(message));
    if (!selected || selectionFailures.length) fail(selectionFailures[0] ?? `${name} generated street selection failed`);
    position(selected.point, `${name} selected street point`, base.bounds);
    if (record.near && candidates.some((entry) => entry.rank > bestRank && metersBetween(entry.point, record.near) < metersBetween(selected.point, record.near))) fail(`${name} near is closer to a lower-priority same-name cluster`);
    const selection = exact(proofs[recordIndex].selection_source, `${name}.selection_source`, ['kind', 'name', 'point', 'rank']);
    if (selection.kind !== 'generated-street-index' || !isDeepStrictEqual({ name: selection.name, point: selection.point, rank: selection.rank }, selected)) fail(`${name} street selection provenance mismatch`);
    const preview = uniquePreview(base.quiz, 'street', name, base.bounds);
    const projectionFailures: string[] = []; const expected = streetItems({ streets: [record] } as any, index as any, pieces, (message) => projectionFailures.push(message))[0];
    if (!expected || projectionFailures.length) fail(projectionFailures[0] ?? `${name} street projection failed`);
    if (!isDeepStrictEqual(preview, expected)) fail(`${name} street preview projection mismatch`);
    const identity = { name: selected.name, point: selected.point, rank: selected.rank };
    return { name, canonical: record, provenance: provenanceDto(proofs[recordIndex]), generatedIdentity: identity, preview, evidenceRefs: [{ type: 'identity-source', url: record.source }, { type: 'generated-street-index', ...identity, sha256: sha(JSON.stringify(identity)) }, { type: 'provenance-record', name, accessDate: proofs[recordIndex].access_date }, { type: 'preview-item', name, sha256: sha(JSON.stringify(preview)) }] };
  });
  return { inputs: [canonical, provenance], generated, records };
}

export function composeContentReview(options: ComposeOptions): JsonObject {
  if (!['area', 'street'].includes(options.kind)) fail('--kind must be area or street');
  const root = resolve(options.root ?? REPOSITORY); const workspace = existingWorkspace(options.workspace); const start = options.start ?? 1; const limit = options.limit ?? 10;
  if (!Number.isInteger(start) || start < 1) fail('--start must be a positive integer'); if (!Number.isInteger(limit) || limit < 1) fail('--limit must be a positive integer');
  const base = common(root, options.city, workspace); const adapted = options.kind === 'area' ? areaRecords(base, root) : streetRecords(base, root);
  if (start + limit - 1 > adapted.records.length) fail(`selected batch exceeds pending ${options.kind}s`);
  const allInputs = [base.bbox, base.pending, ...adapted.inputs]; const marker = previewMarker(workspace, options.city, repositoryFor(root), allInputs);
  const selected = adapted.records.slice(start - 1, start - 1 + limit); const [canonical, provenance] = adapted.inputs; const generated = adapted.generated;
  const payload: JsonObject = { version: 1, contentType: options.kind, city: { id: base.context.config.id, name: base.context.config.cityName, productName: base.context.config.productName }, batch: { start, limit, total: adapted.records.length, names: selected.map(({ name }) => name) }, inputs: { bboxSha256: sha(base.bbox.bytes), pendingSha256: sha(base.pending.bytes), canonicalSha256: sha(canonical.bytes), provenanceSha256: sha(provenance.bytes), generatedSha256: sha(generated.bytes) }, preview: { marker, coverageBounds: base.previewBounds, artifacts: { quizSha256: sha(base.artifacts.quizAll.bytes), styleSha256: sha(base.artifacts.style.bytes), mapSha256: base.artifacts.map.sha256 } }, checks: [...CONTENT_CHECK_IDS[options.kind]], records: selected };
  payload.digest = sha(JSON.stringify(payload)); noVerified(payload, 'review payload'); return payload;
}

export function evidenceDocument(payload: JsonObject, value: JsonObject): JsonObject {
  return { version: 1, contentType: payload.contentType, city: payload.city, batch: payload.batch, reviewer: value.reviewer, reviewDate: value.reviewDate, inputs: payload.inputs, preview: payload.preview, decisions: value.decisions };
}
function validateChecks(value: unknown, payload: JsonObject, status: string, name: string): JsonObject {
  const checks = exact(value, `${name}.checks`, payload.checks);
  for (const check of payload.checks) if (typeof checks[check] !== 'boolean') fail(`${name}.${check} check must be boolean`);
  const values = payload.checks.map((check: string) => checks[check]);
  if (status === 'approved' && values.some((entry: boolean) => !entry)) fail(`${name} approved decision requires every check true`);
  if (status !== 'approved' && values.every(Boolean)) fail(`${name} rejected/investigation decision requires at least one false check`);
  return checks;
}
export function validateEvidence(payload: JsonObject, evidenceValue: unknown): JsonObject {
  noVerified(evidenceValue); const evidence = exact(evidenceValue, 'evidence', REVIEW_FIELDS);
  if (evidence.version !== 1 || evidence.contentType !== payload.contentType) fail('evidence version or content type is invalid');
  if (!isDeepStrictEqual(evidence.city, payload.city) || !isDeepStrictEqual(evidence.batch, payload.batch)) fail('evidence city or batch is invalid');
  if (!isDeepStrictEqual(evidence.inputs, payload.inputs) || !isDeepStrictEqual(evidence.preview, payload.preview)) fail('evidence input or preview hashes are stale');
  text(evidence.reviewer, 'reviewer'); date(evidence.reviewDate, 'reviewDate');
  if (!Array.isArray(evidence.decisions) || evidence.decisions.length !== payload.records.length) fail('decisions must cover the complete batch');
  const names = new Set<string>();
  evidence.decisions.forEach((raw: unknown, index: number) => {
    const decision = exact(raw, `decisions[${index}]`, DECISION_FIELDS); const expected = payload.records[index];
    if (decision.name !== expected.name) fail(`decision order is invalid at ${index + 1}`); if (names.has(decision.name)) fail(`duplicate decision: ${decision.name}`); names.add(decision.name);
    if (!['approved', 'rejected', 'needs-investigation'].includes(decision.status)) fail(`${decision.name} decision status is invalid`);
    validateChecks(decision.checks, payload, decision.status, decision.name);
    if (typeof decision.notes !== 'string') fail(`${decision.name} notes must be a string`); if (decision.status !== 'approved' && !decision.notes.trim()) fail(`${decision.name} notes are required`);
    const reference = expected.evidenceRefs.find((entry: JsonObject) => entry.type === 'preview-item');
    if (!reference || reference.sha256 !== sha(JSON.stringify(expected.preview))) fail(`${decision.name} preview item hash is stale`);
    if (!isDeepStrictEqual(decision.evidenceRefs, expected.evidenceRefs)) fail(`${decision.name} evidence references are invalid`);
  });
  return evidence;
}

const SECURITY = { 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'cross-origin-opener-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' };
function notFound(res: any): void { res.writeHead(404, { ...SECURITY, 'content-type': 'text/plain; charset=utf-8' }); res.end('404\n'); }
function safeExisting(path: string, label: string, directory: boolean): Stats {
  const absolute = resolve(path); let current = parse(absolute).root; const parts = relative(current, absolute).split(sep).filter(Boolean);
  for (let index = 0; index < parts.length; index++) {
    current = resolve(current, parts[index]); let stat: Stats; try { stat = lstatSync(current); } catch { fail(`${label} is missing`); }
    if (stat.isSymbolicLink()) fail(`${label} contains a symlink component`); if (index < parts.length - 1 && !stat.isDirectory()) fail(`${label} contains a non-directory component`);
  }
  const stat = lstatSync(absolute); if (directory ? !stat.isDirectory() : !stat.isFile()) fail(`${label} has the wrong filesystem type`); return stat;
}
function pinDirectory(path: string, label: string): DirectoryPin { const absolute = resolve(path); const stat = safeExisting(absolute, label, true); return { path: absolute, dev: stat.dev, ino: stat.ino }; }
function pinCurrent(pin: DirectoryPin): boolean { try { const stat = lstatSync(pin.path); return stat.isDirectory() && !stat.isSymbolicLink() && stat.dev === pin.dev && stat.ino === pin.ino; } catch { return false; } }
function pinnedFile(pin: DirectoryPin, relativePath: string): string | null {
  if (!pinCurrent(pin)) return null; let decoded: string; try { decoded = decodeURIComponent(relativePath); } catch { return null; }
  const parts = decoded.split('/'); if (!decoded || decoded.includes('\\') || parts.some((part) => !part || part === '.' || part === '..')) return null;
  let current = pin.path;
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]); let stat; try { stat = lstatSync(current); } catch { return null; }
    if (stat.isSymbolicLink() || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) return null;
  }
  return pinCurrent(pin) ? current : null;
}
function send(req: any, res: any, body: Buffer, type: string): void { const headers = { ...SECURITY, 'content-type': type, 'content-length': body.length }; res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : body); }
function sendRangeFile(req: any, res: any, file: string, type: string): void {
  let size: number; try { size = statSync(file).size; } catch { return notFound(res); }
  const headers: JsonObject = { ...SECURITY, 'content-type': type, 'accept-ranges': 'bytes' }; const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  let start = 0; let end = size - 1; let status = 200;
  if (match) {
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2])); end = match[2] && match[1] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start >= size || end < start) { res.writeHead(416, { ...SECURITY, 'content-range': `bytes */${size}` }); res.end(); return; }
    status = 206; headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['content-length'] = end - start + 1; res.writeHead(status, headers); if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}
function authenticatedChunk(map: AuthenticatedAssets['map'], index: number): Buffer {
  const offset = index * map.chunkSize; const length = Math.min(map.chunkSize, map.size - offset); const buffer = Buffer.allocUnsafe(length); let read = 0;
  while (read < length) { const count = readSync(map.descriptor, buffer, read, length - read, offset + read); if (!count) fail('authenticated preview map ended unexpectedly'); read += count; }
  if (sha(buffer) !== map.chunks[index]) fail('authenticated preview map bytes changed'); return buffer;
}
async function sendAuthenticatedMap(req: any, res: any, map: AuthenticatedAssets['map']): Promise<void> {
  const headers: JsonObject = { ...SECURITY, 'content-type': MIME['.pmtiles'], 'accept-ranges': 'bytes' }; const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''); let start = 0; let end = map.size - 1; let status = 200;
  if (match) {
    start = match[1] ? Number(match[1]) : Math.max(0, map.size - Number(match[2])); end = match[2] && match[1] ? Math.min(Number(match[2]), map.size - 1) : map.size - 1;
    if (start >= map.size || end < start) { res.writeHead(416, { ...SECURITY, 'content-range': `bytes */${map.size}` }); res.end(); return; }
    status = 206; headers['content-range'] = `bytes ${start}-${end}/${map.size}`;
  }
  headers['content-length'] = end - start + 1; if (req.method === 'HEAD') { res.writeHead(status, headers); res.end(); return; }
  const first = Math.floor(start / map.chunkSize); const last = Math.floor(end / map.chunkSize); let chunk: Buffer;
  try { chunk = authenticatedChunk(map, first); } catch { res.writeHead(409, { ...SECURITY, 'content-type': 'text/plain; charset=utf-8' }); res.end('authenticated map changed\n'); return; }
  res.writeHead(status, headers);
  for (let index = first; index <= last; index++) {
    if (index !== first) try { chunk = authenticatedChunk(map, index); } catch { res.destroy(); return; }
    const chunkStart = index * map.chunkSize; const from = Math.max(start, chunkStart) - chunkStart; const to = Math.min(end + 1, chunkStart + chunk.length) - chunkStart;
    if (!res.write(chunk.subarray(from, to))) await new Promise((resolveDrain) => res.once('drain', resolveDrain));
  }
  res.end();
}
export function createReadOnlyReviewServer(options: { root?: string, workspace: string, payload: JsonObject, ui: { html: string, script: string, model: string }, authenticated?: AuthenticatedAssets }): Server {
  const root = resolve(options.root ?? REPOSITORY); const workspace = existingWorkspace(options.workspace); const site = resolve(workspace, `build/${options.payload.city.id}/site`);
  const dev = pinDirectory(join(root, 'dev'), 'review UI directory'); const sitePin = pinDirectory(site, 'preview site directory'); const vendor = pinDirectory(join(site, 'vendor'), 'preview vendor directory'); const sprite = pinDirectory(join(site, 'sprite'), 'preview sprite directory'); const glyphs = pinDirectory(join(site, 'glyphs'), 'preview glyph directory');
  const fixed = new Map<string, { pin: DirectoryPin, path: string }>([['/', { pin: dev, path: options.ui.html }], ['/index.html', { pin: dev, path: options.ui.html }], [`/${options.ui.script}`, { pin: dev, path: options.ui.script }], [`/${options.ui.model}`, { pin: dev, path: options.ui.model }], ['/style.json', { pin: sitePin, path: 'style.json' }], ['/map.pmtiles', { pin: sitePin, path: 'map.pmtiles' }]]);
  const server = createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { res.writeHead(405, { ...SECURITY, allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' }); res.end('405\n'); return; }
    let pathname: string; try { pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname; } catch { return notFound(res); }
    if (pathname === '/api/review') return send(req, res, Buffer.from(`${JSON.stringify(options.payload)}\n`), MIME['.json']);
    if (options.authenticated && pathname === '/style.json') return send(req, res, options.authenticated.style, MIME['.json']);
    if (options.authenticated && pathname === '/map.pmtiles') { void sendAuthenticatedMap(req, res, options.authenticated.map).catch(() => res.destroy()); return; }
    const selected = fixed.get(pathname); let pin = selected?.pin ?? null; let file = selected ? pinnedFile(selected.pin, selected.path) : null;
    if (!file && pathname.startsWith('/vendor/')) { pin = vendor; file = pinnedFile(vendor, pathname.slice(8)); }
    if (!file && pathname.startsWith('/sprite/')) { pin = sprite; file = pinnedFile(sprite, pathname.slice(8)); }
    if (!file && pathname.startsWith('/glyphs/')) { pin = glyphs; file = pinnedFile(glyphs, pathname.slice(8)); }
    if (!file || !pin || !pinCurrent(pin)) return notFound(res); if (pathname === '/map.pmtiles') return sendRangeFile(req, res, file, MIME['.pmtiles']);
    try { return send(req, res, readFileSync(file), MIME[extname(file)] ?? 'application/octet-stream'); } catch { return notFound(res); }
  });
  if (options.authenticated) { let closed = false; server.on('close', () => { if (!closed) { closed = true; closeSync(options.authenticated!.map.descriptor); } }); }
  return server;
}
export function createContentReviewServer(options: { root?: string, workspace: string, payload: JsonObject }): Server {
  const root = resolve(options.root ?? REPOSITORY); const workspace = existingWorkspace(options.workspace); const repository = repositoryFor(root); const marker = exact(options.payload?.preview?.marker, 'content review payload preview marker', ['city', 'controllerRevision', 'mode']); const artifacts = previewArtifacts(repository, workspace, options.payload.city.id, marker); const descriptor = openSync(artifacts.map.path, FS.O_RDONLY | FS.O_NOFOLLOW); const descriptorStat = fstatSync(descriptor); const pathStat = lstatSync(artifacts.map.path);
  if (descriptorStat.size !== artifacts.map.size || descriptorStat.dev !== pathStat.dev || descriptorStat.ino !== pathStat.ino) { closeSync(descriptor); fail('authenticated preview map descriptor identity mismatch'); }
  try { return createReadOnlyReviewServer({ ...options, workspace, ui: { html: 'content-review.html', script: 'content-review.js', model: 'content-review-model.js' }, authenticated: { style: Buffer.from(artifacts.style.bytes), map: { descriptor, size: artifacts.map.size, chunkSize: artifacts.map.chunkSize, chunks: artifacts.map.chunks } } }); }
  catch (error) { closeSync(descriptor); throw error; }
}
export function proposedEvidencePath(payload: JsonObject, root = REPOSITORY): string {
  const first = payload.batch.start; const last = first + payload.batch.limit - 1; const context = cityContext(payload.city.id, resolve(root));
  return context.cityPath(`editorial/${payload.contentType}-review-evidence/${payload.reviewDate ?? 'DATE'}-batch-${first}-${last}.json`);
}
