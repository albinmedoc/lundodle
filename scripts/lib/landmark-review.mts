import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { spawnSync } from 'node:child_process';
import { extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { cityContext, runtimeCityConfig } from './city.mts';
import { assertQuizCity } from './quiz.mts';
import { MIME } from './site.mts';

const REPOSITORY = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const MARKER = '.lundodle-unreleased-preview.json';

const OSM = /^(node|way|relation)\/([1-9]\d*)$/;
const PENDING_FIELDS = ['name', 'category', 'osm', 'lat', 'lon', 'description', 'source', 'verified'];
const PROVENANCE_FIELDS = ['name', 'source_urls', 'access_date', 'identity_source', 'coordinate_source', 'odbl_attribution', 'license_reuse_status', 'license_reuse_basis', 'redistribution_mode', 'attribution_placement', 'editorial_decision'];
const COORDINATE_FIELDS = ['provider', 'query_url', 'osm_element_url', 'osm_id', 'returned_lat', 'returned_lon', 'method'];
const REVIEW_FIELDS = ['version', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions'];
const DECISION_FIELDS = ['name', 'status', 'checks', 'notes', 'evidenceRefs'];

export const CHECK_IDS = [
  'identity_source',
  'osm_object',
  'representative_location',
  'name_and_category',
  'preview_placement',
  'description_and_provenance',
  'attribution',
] as const;

type JsonObject = Record<string, any>;
type ComposeOptions = { root?: string, city: string, workspace: string, start?: number, limit?: number };

function fail(message: string): never { throw new Error(message); }
function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  return value as JsonObject;
}
function exact(value: unknown, label: string, fields: readonly string[]): JsonObject {
  const found = object(value, label);
  const keys = Object.keys(found);
  for (const key of keys) if (!fields.includes(key)) fail(`unknown field: ${label}.${key}`);
  for (const field of fields) if (!Object.hasOwn(found, field)) fail(`missing field: ${label}.${field}`);
  return found;
}
function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} must be a nonblank string`);
  return value;
}
function url(value: unknown, label: string): string {
  const text = string(value, label);
  let parsed: URL;
  try { parsed = new URL(text); } catch { return fail(`${label} must be an http URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) fail(`${label} must be an http URL`);
  return text;
}
function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be finite`);
  return value;
}
function sha(bytes: string | Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function readJson(path: string, label: string): any {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fail(`${label} must be valid JSON`); }
}
function regular(path: string, label: string): string {
  let stat;
  try { stat = lstatSync(path); } catch { return fail(`${label} is missing: ${path}`); }
  if (!stat.isFile() || stat.isSymbolicLink()) fail(`${label} must be a regular file`);
  return path;
}
function existingWorkspace(value: string): string {
  if (!isAbsolute(value)) fail('--workspace must be absolute');
  const workspace = resolve(value);
  let current = parse(workspace).root;
  for (const part of relative(current, workspace).split(sep).filter(Boolean)) {
    current = resolve(current, part);
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) fail(`workspace path contains a symlink: ${current}`);
  }
  if (!lstatSync(workspace).isDirectory() || realpathSync(workspace) !== workspace) fail('--workspace must be a safe existing directory');
  return workspace;
}
function date(value: unknown, label: string): string {
  const text = string(value, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) fail(`${label} must use YYYY-MM-DD`);
  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== text) fail(`${label} is invalid`);
  return text;
}
function noVerified(value: unknown, path = 'evidence'): void {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'verified')) fail(`${path} recursively forbids a verified key`);
  if (Array.isArray(value)) value.forEach((item, index) => noVerified(item, `${path}[${index}]`));
  else for (const [key, item] of Object.entries(value)) noVerified(item, `${path}.${key}`);
}

function pendingLandmark(value: unknown, index: number): JsonObject {
  const item = exact(value, `pending.landmarks[${index}]`, PENDING_FIELDS);
  string(item.name, `pending.landmarks[${index}].name`);
  string(item.category, `${item.name}.category`);
  if (!Array.isArray(item.osm) || item.osm.length === 0 || item.osm.some((id: unknown) => typeof id !== 'string' || !OSM.test(id))) fail(`${item.name}.osm is invalid`);
  finite(item.lat, `${item.name}.lat`); finite(item.lon, `${item.name}.lon`);
  string(item.description, `${item.name}.description`); url(item.source, `${item.name}.source`);
  if (item.verified !== false) fail(`${item.name} must remain verified false for review`);
  return item;
}
function provenanceRecord(value: unknown, index: number): JsonObject {
  const item = exact(value, `provenance.landmarks[${index}]`, PROVENANCE_FIELDS);
  string(item.name, `provenance.landmarks[${index}].name`);
  if (!Array.isArray(item.source_urls) || item.source_urls.length === 0) fail(`${item.name}.source_urls is invalid`);
  item.source_urls.forEach((entry: unknown, sourceIndex: number) => url(entry, `${item.name}.source_urls[${sourceIndex}]`));
  date(item.access_date, `${item.name}.access_date`);
  const identity = exact(item.identity_source, `${item.name}.identity_source`, ['url', 'use']);
  url(identity.url, `${item.name}.identity_source.url`); string(identity.use, `${item.name}.identity_source.use`);
  const coordinate = exact(item.coordinate_source, `${item.name}.coordinate_source`, COORDINATE_FIELDS);
  string(coordinate.provider, `${item.name}.coordinate_source.provider`); url(coordinate.query_url, `${item.name}.coordinate_source.query_url`);
  url(coordinate.osm_element_url, `${item.name}.coordinate_source.osm_element_url`);
  if (typeof coordinate.osm_id !== 'string' || !OSM.test(coordinate.osm_id)) fail(`${item.name}.coordinate_source.osm_id is invalid`);
  finite(coordinate.returned_lat, `${item.name}.coordinate_source.returned_lat`); finite(coordinate.returned_lon, `${item.name}.coordinate_source.returned_lon`);
  string(coordinate.method, `${item.name}.coordinate_source.method`);
  const attribution = exact(item.odbl_attribution, `${item.name}.odbl_attribution`, ['text', 'license', 'url']);
  string(attribution.text, `${item.name}.odbl_attribution.text`); string(attribution.license, `${item.name}.odbl_attribution.license`); url(attribution.url, `${item.name}.odbl_attribution.url`);
  for (const field of ['license_reuse_status', 'license_reuse_basis', 'redistribution_mode', 'attribution_placement', 'editorial_decision']) string(item[field], `${item.name}.${field}`);
  return item;
}
function sources(root: string, city: string): { context: ReturnType<typeof cityContext>, pendingBytes: Buffer, provenanceBytes: Buffer, pending: JsonObject[], provenance: JsonObject[] } {
  const context = cityContext(city, root);
  const pendingFile = regular(context.cityPath('learn/pending.json'), 'pending source');
  const provenanceFile = regular(context.cityPath('editorial/landmark-review.json'), 'provenance ledger');
  const pendingBytes = readFileSync(pendingFile); const provenanceBytes = readFileSync(provenanceFile);
  const pendingDocument = exact(JSON.parse(pendingBytes.toString()), 'pending', ['areas', 'streets', 'bridges', 'landmarks']);
  for (const section of ['areas', 'streets', 'bridges']) if (!Array.isArray(pendingDocument[section]) || pendingDocument[section].length !== 0) fail(`pending ${section} must be empty for landmark review`);
  if (!Array.isArray(pendingDocument.landmarks)) fail('pending.landmarks must be an array');
  const pending = pendingDocument.landmarks.map(pendingLandmark);
  const ledger = exact(JSON.parse(provenanceBytes.toString()), 'provenance', ['version', 'landmarks']);
  if (ledger.version !== 1 || !Array.isArray(ledger.landmarks)) fail('provenance ledger must retain exact version 1 schema');
  const provenance = ledger.landmarks.map(provenanceRecord);
  if (pending.length !== provenance.length) fail('pending/provenance parity length mismatch');
  for (let index = 0; index < pending.length; index++) {
    const item = pending[index]; const proof = provenance[index];
    if (item.name !== proof.name) fail(`pending/provenance order mismatch at ${index + 1}`);
    if (item.source !== proof.identity_source.url || !proof.source_urls.includes(item.source)) fail(`${item.name} pending/provenance source mismatch`);
    if (!item.osm.includes(proof.coordinate_source.osm_id)) fail(`${item.name} pending/provenance OSM mismatch`);
    if (item.lat !== proof.coordinate_source.returned_lat || item.lon !== proof.coordinate_source.returned_lon) fail(`${item.name} pending/provenance coordinate mismatch`);
  }
  return { context, pendingBytes, provenanceBytes, pending, provenance };
}

function gitBlob(revision: string, path: string): Buffer {
  const result = spawnSync('git', ['show', `${revision}:${path}`], { cwd: REPOSITORY, encoding: null });
  if (result.status !== 0 || !Buffer.isBuffer(result.stdout)) fail(`preview marker revision cannot provide ${path}`);
  return result.stdout;
}
function marker(workspace: string, city: string, pendingBytes: Buffer, provenanceBytes: Buffer): JsonObject {
  const value = exact(readJson(regular(join(workspace, MARKER), 'preview marker'), 'preview marker'), 'preview marker', ['version', 'city', 'workspace', 'controllerRevision', 'mode']);
  if (value.version !== 1 || value.city !== city || value.workspace !== workspace || value.mode !== 'unreleased-local-preview' || !/^[0-9a-f]{40}$/.test(value.controllerRevision)) fail('preview marker identity is invalid');
  const prefix = relative(REPOSITORY, cityContext(city, REPOSITORY).cityRoot).split(sep).join('/');
  if (!gitBlob(value.controllerRevision, `${prefix}/learn/pending.json`).equals(pendingBytes)) fail('preview marker revision pending bytes are stale');
  if (!gitBlob(value.controllerRevision, `${prefix}/editorial/landmark-review.json`).equals(provenanceBytes)) fail('preview marker revision provenance bytes are stale');
  return value;
}
function previewItem(item: JsonObject, landmark: JsonObject): void {
  if (item.kind !== 'landmark') fail(`${landmark.name} preview kind mismatch`);
  if (item.name !== landmark.name || item.category !== landmark.category) fail(`${landmark.name} preview name/category mismatch`);
  if (!isDeepStrictEqual(item.osm, landmark.osm)) fail(`${landmark.name} preview OSM mismatch`);
  if (item.about !== landmark.description) fail(`${landmark.name} preview description mismatch`);
  if (item.source !== landmark.source) fail(`${landmark.name} preview source mismatch`);
  const expected = [Number(landmark.lon.toFixed(5)), Number(landmark.lat.toFixed(5))];
  if (!isDeepStrictEqual(item.point, expected)) fail(`${landmark.name} preview coordinate point mismatch`);
  if (!item.geometry || typeof item.geometry !== 'object') fail(`${landmark.name} preview geometry is missing`);
}
function artifacts(workspace: string, context: ReturnType<typeof cityContext>, pending: JsonObject[]): { preview: JsonObject, items: JsonObject[] } {
  const site = resolve(workspace, `build/${context.config.id}/site`);
  const quizFile = regular(resolve(workspace, `build/${context.config.id}/data/quiz-all.json`), 'preview all-content quiz');
  const styleFile = regular(join(site, 'style.json'), 'preview style');
  const mapFile = regular(join(site, 'map.pmtiles'), 'preview map');
  const quizBytes = readFileSync(quizFile); const styleBytes = readFileSync(styleFile); const mapBytes = readFileSync(mapFile);
  const quiz = JSON.parse(quizBytes.toString());
  assertQuizCity(quiz, runtimeCityConfig(context.config));
  if (!Array.isArray(quiz.items)) fail('preview quiz items must be an array');
  const items = pending.map((landmark) => {
    const matches = quiz.items.filter((item: JsonObject) => item?.name === landmark.name);
    if (matches.length !== 1) fail(`${landmark.name} preview item must be unique`);
    previewItem(matches[0], landmark);
    return matches[0];
  });
  const style = JSON.parse(styleBytes.toString());
  if (style?.name !== context.config.cityName || style?.sources?.openmaptiles?.url !== 'pmtiles://map.pmtiles') fail('preview style city/map identity mismatch');
  return { preview: { artifacts: { quizSha256: sha(quizBytes), styleSha256: sha(styleBytes), mapSha256: sha(mapBytes) } }, items };
}
function evidenceRefs(item: JsonObject, proof: JsonObject): JsonObject[] {
  return [
    { type: 'identity-source', url: proof.identity_source.url },
    ...item.osm.map((id: string) => ({ type: 'osm-object', id, url: `https://www.openstreetmap.org/${id}` })),
    { type: 'provenance-record', name: proof.name, accessDate: proof.access_date },
    { type: 'preview-item', name: item.name },
  ];
}

export function composeLandmarkReview(options: ComposeOptions): JsonObject {
  const root = resolve(options.root ?? REPOSITORY);
  const workspace = existingWorkspace(options.workspace);
  const start = options.start ?? 1; const limit = options.limit ?? 10;
  if (!Number.isInteger(start) || start < 1) fail('--start must be a positive integer');
  if (!Number.isInteger(limit) || limit < 1) fail('--limit must be a positive integer');
  const input = sources(root, options.city);
  if (start + limit - 1 > input.pending.length) fail('selected batch exceeds pending landmarks');
  const previewMarker = marker(workspace, options.city, input.pendingBytes, input.provenanceBytes);
  const generated = artifacts(workspace, input.context, input.pending);
  const selectedPending = input.pending.slice(start - 1, start - 1 + limit);
  const selectedProof = input.provenance.slice(start - 1, start - 1 + limit);
  const records = selectedPending.map((item, index) => {
    const proof = selectedProof[index]; const preview = generated.items[start - 1 + index];
    const { verified: _verified, ...safePending } = item;
    return { name: item.name, pending: safePending, provenance: proof, preview, evidenceRefs: evidenceRefs(item, proof) };
  });
  const payload: JsonObject = {
    version: 1,
    city: { id: input.context.config.id, name: input.context.config.cityName, productName: input.context.config.productName },
    batch: { start, limit, total: input.pending.length, names: selectedPending.map(({ name }) => name) },
    inputs: { pendingSha256: sha(input.pendingBytes), provenanceSha256: sha(input.provenanceBytes) },
    preview: { marker: previewMarker, artifacts: generated.preview.artifacts },
    checks: [...CHECK_IDS],
    records,
  };
  payload.digest = sha(JSON.stringify(payload));
  noVerified(payload, 'review payload');
  return payload;
}

export function draftStorageKey(payload: JsonObject): string { return `lundodle:landmark-review:draft:${payload.digest}`; }

export function evidenceDocument(payload: JsonObject, value: JsonObject): JsonObject {
  return {
    version: 1,
    city: payload.city,
    batch: payload.batch,
    reviewer: value.reviewer,
    reviewDate: value.reviewDate,
    inputs: payload.inputs,
    preview: payload.preview,
    decisions: value.decisions,
  };
}

function validateChecks(value: unknown, status: string, name: string): JsonObject {
  const checks = exact(value, `${name}.checks`, CHECK_IDS);
  for (const check of CHECK_IDS) if (typeof checks[check] !== 'boolean') fail(`${name}.${check} check must be boolean`);
  const values = CHECK_IDS.map((check) => checks[check]);
  if (status === 'approved' && values.some((entry) => !entry)) fail(`${name} approved decision requires every check true`);
  if (status !== 'approved' && values.every(Boolean)) fail(`${name} rejected/investigation decision requires at least one false check`);
  return checks;
}

export function validateEvidence(payload: JsonObject, evidenceValue: unknown): JsonObject {
  noVerified(evidenceValue);
  const evidence = exact(evidenceValue, 'evidence', REVIEW_FIELDS);
  if (evidence.version !== 1) fail('evidence version is invalid');
  if (!isDeepStrictEqual(evidence.city, payload.city) || !isDeepStrictEqual(evidence.batch, payload.batch)) fail('evidence city or batch is invalid');
  if (!isDeepStrictEqual(evidence.inputs, payload.inputs) || !isDeepStrictEqual(evidence.preview, payload.preview)) fail('evidence input or preview hashes are stale');
  string(evidence.reviewer, 'reviewer'); date(evidence.reviewDate, 'reviewDate');
  if (!Array.isArray(evidence.decisions) || evidence.decisions.length !== payload.records.length) fail('decisions must cover the complete batch');
  const names = new Set<string>();
  evidence.decisions.forEach((raw: unknown, index: number) => {
    const decision = exact(raw, `decisions[${index}]`, DECISION_FIELDS);
    const expected = payload.records[index];
    if (decision.name !== expected.name) fail(`decision order is invalid at ${index + 1}`);
    if (names.has(decision.name)) fail(`duplicate decision: ${decision.name}`); names.add(decision.name);
    if (!['approved', 'rejected', 'needs-investigation'].includes(decision.status)) fail(`${decision.name} decision status is invalid`);
    validateChecks(decision.checks, decision.status, decision.name);
    if (typeof decision.notes !== 'string') fail(`${decision.name} notes must be a string`);
    if (decision.status !== 'approved' && !decision.notes.trim()) fail(`${decision.name} notes are required`);
    if (!isDeepStrictEqual(decision.evidenceRefs, expected.evidenceRefs)) fail(`${decision.name} evidence references are invalid`);
  });
  return evidence;
}

const SECURITY = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'cross-origin-opener-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
function send(req: any, res: any, body: Buffer, type: string, range = false): void {
  const headers: JsonObject = { ...SECURITY, 'content-type': type, 'content-length': body.length };
  if (range) headers['accept-ranges'] = 'bytes';
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') : null;
  if (match) {
    const start = match[1] ? Number(match[1]) : Math.max(0, body.length - Number(match[2]));
    const end = match[2] && match[1] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1;
    if (start >= body.length || end < start) { res.writeHead(416, { ...SECURITY, 'content-range': `bytes */${body.length}` }); res.end(); return; }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1 });
    res.end(req.method === 'HEAD' ? undefined : body.subarray(start, end + 1)); return;
  }
  res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : body);
}
function notFound(res: any): void { res.writeHead(404, { ...SECURITY, 'content-type': 'text/plain; charset=utf-8' }); res.end('404\n'); }
function allowedFile(base: string, relativePath: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(relativePath); } catch { return null; }
  if (!decoded || decoded.includes('\\') || decoded.split('/').includes('..')) return null;
  const file = resolve(base, decoded);
  if (!file.startsWith(`${resolve(base)}${sep}`) || !existsSync(file)) return null;
  const stat = lstatSync(file);
  return stat.isFile() && !stat.isSymbolicLink() ? file : null;
}

export function createLandmarkReviewServer(options: { root?: string, workspace: string, payload: JsonObject }): Server {
  const root = resolve(options.root ?? REPOSITORY); const workspace = existingWorkspace(options.workspace);
  const site = resolve(workspace, `build/${options.payload.city.id}/site`);
  const fixed = new Map<string, string>([
    ['/', join(root, 'dev/landmark-review.html')],
    ['/index.html', join(root, 'dev/landmark-review.html')],
    ['/landmark-review.js', join(root, 'dev/landmark-review.js')],
    ['/landmark-review-model.js', join(root, 'dev/landmark-review-model.js')],
    ['/style.json', join(site, 'style.json')],
    ['/map.pmtiles', join(site, 'map.pmtiles')],
  ]);
  return createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { res.writeHead(405, { ...SECURITY, allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' }); res.end('405\n'); return; }
    let pathname: string;
    try { pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname; } catch { return notFound(res); }
    if (pathname === '/api/review') return send(req, res, Buffer.from(`${JSON.stringify(options.payload)}\n`), MIME['.json']);
    let file = fixed.get(pathname) ?? null;
    if (!file && pathname.startsWith('/vendor/')) file = allowedFile(join(site, 'vendor'), pathname.slice('/vendor/'.length));
    if (!file && pathname.startsWith('/sprite/')) file = allowedFile(join(site, 'sprite'), pathname.slice('/sprite/'.length));
    if (!file && pathname.startsWith('/glyphs/')) file = allowedFile(join(site, 'glyphs'), pathname.slice('/glyphs/'.length));
    if (!file) return notFound(res);
    try { regular(file, 'served asset'); } catch { return notFound(res); }
    const body = readFileSync(file); send(req, res, body, MIME[extname(file)] ?? 'application/octet-stream', pathname === '/map.pmtiles');
  });
}

export function proposedEvidencePath(payload: JsonObject, root = REPOSITORY): string {
  const first = payload.batch.start; const last = first + payload.batch.limit - 1;
  const context = cityContext(payload.city.id, resolve(root));
  return context.cityPath(`editorial/landmark-review-evidence/${payload.reviewDate ?? 'DATE'}-batch-${first}-${last}.json`);
}
