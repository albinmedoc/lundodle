import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, parse, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertCitySourceContent, cityContext, writeCityFiles } from './city.mts';
import { parsePendingDocument } from './landmark-review.mts';

const OSM = /^(node|way|relation)\/([1-9]\d*)$/;
const KINDS = ['landmarks', 'areas', 'streets'] as const;
const SOURCE_PATHS = {
  landmarks: ['bbox.json', 'learn/pending.json', 'editorial/landmark-review.json'],
  areas: ['bbox.json', 'learn/pending.json', 'learn/about.json', 'editorial/area-review.json'],
  streets: ['bbox.json', 'learn/pending.json', 'learn/streets.json', 'editorial/street-review.json'],
} as const;
const TARGETS = { landmarks: 'learn/pending.json', areas: 'learn/about.json', streets: 'learn/streets.json' } as const;
const CHECKS = {
  landmarks: ['identity_source', 'osm_object', 'representative_location', 'name_and_category', 'preview_placement', 'description_and_provenance', 'attribution'],
  areas: ['identity_source', 'generated_district', 'representative_geometry', 'name_and_kind', 'preview_placement', 'description_and_provenance', 'attribution'],
  streets: ['identity_source', 'generated_street', 'representative_geometry', 'name_and_kind', 'preview_placement', 'description_and_provenance', 'attribution'],
} as const;

type Kind = typeof KINDS[number];
type JsonObject = Record<string, any>;
type Bounds = [number, number, number, number];
type Snapshot = { relative: string, bytes: Buffer, value: any };
type EvidenceSelection = { kind: Kind, path: string, relative: string, bytes: Buffer, digest: string, revision: string, count: number };
type Plan = { context: ReturnType<typeof cityContext>, head: string, snapshots: Map<string, Snapshot>, evidence: EvidenceSelection[], writes: Array<{ relative: string, data: Buffer }>, counts: Record<Kind, number>, selected: Record<Kind, string[]> };

function fail(message: string): never { throw new Error(message); }
function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  return value as JsonObject;
}
function exact(value: unknown, label: string, fields: readonly string[], optional: readonly string[] = []): JsonObject {
  const found = object(value, label); const allowed = new Set([...fields, ...optional]);
  for (const key of Object.keys(found)) if (!allowed.has(key)) fail(`unknown field: ${label}.${key}`);
  for (const field of fields) if (!Object.hasOwn(found, field)) fail(`missing field: ${label}.${field}`);
  return found;
}
function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} must be a nonblank string`);
  return value;
}
function url(value: unknown, label: string): string {
  const found = text(value, label); let parsed: URL;
  try { parsed = new URL(found); } catch { return fail(`${label} must be an http URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) fail(`${label} must be an http URL`);
  return found;
}
function sha(bytes: string | Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function hash(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) fail(`${label} must be a sha256 digest`);
  return value;
}
function date(value: unknown, label: string): string {
  const found = text(value, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(found) || new Date(`${found}T00:00:00Z`).toISOString().slice(0, 10) !== found) fail(`${label} must be a valid YYYY-MM-DD date`);
  return found;
}
function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be finite`);
  return value;
}
function position(value: unknown, label: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) fail(`${label} must be a longitude/latitude pair`);
  const longitude = finite(value[0], `${label}[0]`); const latitude = finite(value[1], `${label}[1]`);
  if (longitude < -180 || longitude > 180) fail(`${label} longitude is outside range`);
  if (latitude < -90 || latitude > 90) fail(`${label} latitude is outside range`);
  return [longitude, latitude];
}
function bboxBounds(value: unknown): Bounds {
  const document = exact(value, 'bbox', ['name', 'description', 'bbox']);
  text(document.name, 'bbox.name'); text(document.description, 'bbox.description');
  const bbox = exact(document.bbox, 'bbox.bbox', ['west', 'south', 'east', 'north']);
  const bounds: Bounds = [finite(bbox.west, 'bbox.bbox.west'), finite(bbox.south, 'bbox.bbox.south'), finite(bbox.east, 'bbox.bbox.east'), finite(bbox.north, 'bbox.bbox.north')];
  if (bounds[0] < -180 || bounds[2] > 180) fail('bbox longitude coordinates are outside valid range');
  if (bounds[1] < -90 || bounds[3] > 90) fail('bbox latitude coordinates are outside valid range');
  if (bounds[0] >= bounds[2]) fail('bbox.bbox.west must be less than bbox.bbox.east');
  if (bounds[1] >= bounds[3]) fail('bbox.bbox.south must be less than bbox.bbox.north');
  return bounds;
}
function noVerified(value: unknown, path = 'evidence'): void {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'verified')) fail(`${path} recursively forbids a verified key`);
  if (Array.isArray(value)) value.forEach((entry, index) => noVerified(entry, `${path}[${index}]`));
  else for (const [key, entry] of Object.entries(value)) noVerified(entry, `${path}.${key}`);
}
function json(bytes: Buffer, label: string): any {
  try { return JSON.parse(bytes.toString('utf8')); } catch { return fail(`${label} must be valid JSON`); }
}
function git(root: string, args: string[], encoding: BufferEncoding | null = 'utf8'): string | Buffer {
  try { return execFileSync('git', args, { cwd: root, encoding, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch { return fail(`Git command failed: git ${args.join(' ')}`); }
}
function head(root: string): string { return String(git(root, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim(); }
function blob(root: string, revision: string, path: string): Buffer {
  return git(root, ['cat-file', 'blob', `${revision}:${path}`], null) as Buffer;
}
function regularSymlinkFree(path: string, label: string): string {
  const absolute = resolve(path); let current = parse(absolute).root;
  for (const part of relative(current, absolute).split(sep).filter(Boolean)) {
    current = resolve(current, part); let stat;
    try { stat = lstatSync(current); } catch { return fail(`${label} is missing`); }
    if (stat.isSymbolicLink()) fail(`${label} contains a symlink`);
  }
  if (!lstatSync(absolute).isFile() || realpathSync(absolute) !== absolute) fail(`${label} must be a regular symlink-free file`);
  return absolute;
}
function trackedEvidence(root: string, context: ReturnType<typeof cityContext>, kind: Kind, supplied: string, currentHead: string): EvidenceSelection {
  const path = regularSymlinkFree(resolve(root, supplied), `${kind} evidence`);
  const directory = realpathSync(context.cityPath(`editorial/${kind.slice(0, -1)}-review-evidence`));
  if (dirname(path) !== directory) fail(`${kind} evidence must be directly inside ${relative(root, directory)}`);
  const repositoryRelative = relative(root, path).split(sep).join('/');
  git(root, ['ls-files', '--error-unmatch', '--', repositoryRelative]);
  const bytes = readFileSync(path); const expected = blob(root, currentHead, repositoryRelative);
  if (!bytes.equals(expected)) fail(`${kind} evidence worktree bytes differ from HEAD`);
  return { kind, path, relative: repositoryRelative, bytes, digest: sha(bytes), revision: '', count: 0 };
}
function snapshots(context: ReturnType<typeof cityContext>): Map<string, Snapshot> {
  const paths = [...new Set(KINDS.flatMap((kind) => [...SOURCE_PATHS[kind]]))];
  return new Map(paths.map((relativePath) => {
    const bytes = readFileSync(context.cityPath(relativePath));
    return [relativePath, { relative: relativePath, bytes, value: json(bytes, relativePath) }];
  }));
}
function namedStrings(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  const out = value.map((entry, index) => text(entry, `${label}[${index}]`));
  if (new Set(out).size !== out.length) fail(`${label} contains duplicate names`);
  return out;
}
function areaProof(value: unknown, index: number): JsonObject {
  const label = `area provenance[${index}]`;
  const entry = exact(value, label, ['name', 'source_urls', 'access_date', 'license_reuse_status', 'license_reuse_basis', 'attribution', 'editorial_decision', 'geometry_source']);
  text(entry.name, `${label}.name`);
  const attribution = exact(entry.attribution, `${label}.attribution`, ['text', 'license', 'url', 'placement']);
  text(attribution.text, `${label}.attribution.text`); text(attribution.license, `${label}.attribution.license`); url(attribution.url, `${label}.attribution.url`); text(attribution.placement, `${label}.attribution.placement`);
  const geometry = exact(entry.geometry_source, `${label}.geometry_source`, ['kind', 'name']);
  if (geometry.kind !== 'generated-district' || geometry.name !== entry.name) fail(`${label}.geometry_source is invalid`);
  for (const field of ['license_reuse_status', 'license_reuse_basis', 'editorial_decision']) text(entry[field], `${label}.${field}`);
  return entry;
}
function streetProof(value: unknown, index: number): JsonObject {
  const label = `street provenance[${index}]`;
  const entry = exact(value, label, ['name', 'source_urls', 'access_date', 'selection_source', 'license_reuse_status', 'license_reuse_basis', 'attribution', 'editorial_decision']);
  text(entry.name, `${label}.name`);
  const selection = exact(entry.selection_source, `${label}.selection_source`, ['kind', 'name', 'point', 'rank']);
  position(selection.point, `${label}.selection_source.point`);
  if (selection.kind !== 'generated-street-index' || selection.name !== entry.name || !Number.isInteger(selection.rank) || selection.rank < 1 || selection.rank > 8) fail(`${label}.selection_source rank or identity is invalid`);
  const attribution = exact(entry.attribution, `${label}.attribution`, ['text', 'license', 'url', 'placement']);
  text(attribution.text, `${label}.attribution.text`); text(attribution.license, `${label}.attribution.license`); url(attribution.url, `${label}.attribution.url`); text(attribution.placement, `${label}.attribution.placement`);
  for (const field of ['license_reuse_status', 'license_reuse_basis', 'editorial_decision']) text(entry[field], `${label}.${field}`);
  return entry;
}
function landmarkProof(value: unknown, index: number): JsonObject {
  const label = `landmark provenance[${index}]`;
  const entry = exact(value, label, ['name', 'source_urls', 'access_date', 'identity_source', 'coordinate_source', 'odbl_attribution', 'license_reuse_status', 'license_reuse_basis', 'redistribution_mode', 'attribution_placement', 'editorial_decision']);
  text(entry.name, `${label}.name`);
  const identity = exact(entry.identity_source, `${label}.identity_source`, ['url', 'use']); url(identity.url, `${label}.identity_source.url`); text(identity.use, `${label}.identity_source.use`);
  const coordinate = exact(entry.coordinate_source, `${label}.coordinate_source`, ['provider', 'query_url', 'osm_element_url', 'osm_id', 'returned_lat', 'returned_lon', 'method']);
  text(coordinate.provider, `${label}.coordinate_source.provider`); url(coordinate.query_url, `${label}.coordinate_source.query_url`); url(coordinate.osm_element_url, `${label}.coordinate_source.osm_element_url`); text(coordinate.method, `${label}.coordinate_source.method`);
  if (typeof coordinate.osm_id !== 'string' || !OSM.test(coordinate.osm_id)) fail(`${label}.coordinate_source.osm_id is invalid`);
  position([coordinate.returned_lon, coordinate.returned_lat], `${label}.coordinate_source`);
  const attribution = exact(entry.odbl_attribution, `${label}.odbl_attribution`, ['text', 'license', 'url']); text(attribution.text, `${label}.odbl_attribution.text`); text(attribution.license, `${label}.odbl_attribution.license`); url(attribution.url, `${label}.odbl_attribution.url`);
  for (const field of ['license_reuse_status', 'license_reuse_basis', 'redistribution_mode', 'attribution_placement', 'editorial_decision']) text(entry[field], `${label}.${field}`);
  return entry;
}
function currentSources(context: ReturnType<typeof cityContext>, source: Map<string, Snapshot>): { pending: JsonObject, names: Record<Kind, string[]>, records: Record<Kind, JsonObject[]>, ledgers: Record<Kind, JsonObject[]> } {
  assertCitySourceContent(context);
  const pending = exact(source.get('learn/pending.json')!.value, 'pending', ['areas', 'streets', 'bridges', 'landmarks']);
  const landmarkRecords = parsePendingDocument(pending);
  const areas = namedStrings(pending.areas, 'pending.areas'); const streets = namedStrings(pending.streets, 'pending.streets');
  namedStrings(pending.bridges, 'pending.bridges');
  const landmarkNames = landmarkRecords.map((entry) => entry.name);
  if (new Set(landmarkNames).size !== landmarkNames.length) fail('pending.landmarks contains duplicate names');

  const about = exact(source.get('learn/about.json')!.value, 'about', ['areas']); const aboutAreas = object(about.areas, 'about.areas');
  const areaRecords = areas.map((name) => {
    const entry = exact(aboutAreas[name], `about.areas.${name}`, ['text', 'source', 'verified']);
    text(entry.text, `${name}.text`); url(entry.source, `${name}.source`); if (entry.verified !== false) fail(`${name} current verified flag must be false`); return entry;
  });
  const streetDoc = exact(source.get('learn/streets.json')!.value, 'streets source', ['streets']);
  if (!Array.isArray(streetDoc.streets)) fail('streets.streets must be an array');
  const allStreets = streetDoc.streets.map((raw: unknown, index: number) => {
    const entry = exact(raw, `streets.streets[${index}]`, ['name', 'description', 'source', 'verified'], ['near']);
    text(entry.name, `streets[${index}].name`); text(entry.description, `${entry.name}.description`); url(entry.source, `${entry.name}.source`);
    if (entry.verified !== false && streets.includes(entry.name)) fail(`${entry.name} current verified flag must be false`);
    if (entry.near !== undefined && (!Array.isArray(entry.near) || entry.near.length !== 2 || entry.near.some((value: unknown) => typeof value !== 'number' || !Number.isFinite(value)))) fail(`${entry.name}.near is invalid`);
    return entry;
  });
  if (new Set(allStreets.map((entry) => entry.name)).size !== allStreets.length) fail('street canonical records contain duplicate names');
  const streetRecords = streets.map((name) => {
    const matches = allStreets.filter((entry) => entry.name === name); if (matches.length !== 1) fail(`${name} canonical street must be unique`); return matches[0];
  });

  const landmarkLedger = exact(source.get('editorial/landmark-review.json')!.value, 'landmark provenance', ['version', 'landmarks']);
  const areaLedger = exact(source.get('editorial/area-review.json')!.value, 'area provenance', ['version', 'areas']);
  const streetLedger = exact(source.get('editorial/street-review.json')!.value, 'street provenance', ['version', 'streets']);
  for (const [label, ledger, field] of [['landmark', landmarkLedger, 'landmarks'], ['area', areaLedger, 'areas'], ['street', streetLedger, 'streets']] as const) {
    if (ledger.version !== 1 || !Array.isArray(ledger[field])) fail(`${label} provenance must retain version 1 schema`);
  }
  const ledgers = { landmarks: landmarkLedger.landmarks.map(landmarkProof), areas: areaLedger.areas.map(areaProof), streets: streetLedger.streets.map(streetProof) };
  const names = { landmarks: landmarkNames, areas, streets };
  for (const kind of KINDS) {
    if (ledgers[kind].length !== names[kind].length) fail(`${kind} pending/provenance parity length mismatch`);
    ledgers[kind].forEach((raw: unknown, index: number) => {
      const entry = object(raw, `${kind} provenance[${index}]`); if (entry.name !== names[kind][index]) fail(`${kind} pending/provenance order mismatch at ${index + 1}`);
      date(entry.access_date, `${entry.name}.access_date`); if (!Array.isArray(entry.source_urls) || !entry.source_urls.length) fail(`${entry.name}.source_urls is invalid`);
      entry.source_urls.forEach((item: unknown, sourceIndex: number) => url(item, `${entry.name}.source_urls[${sourceIndex}]`));
    });
  }
  areaRecords.forEach((record, index) => {
    if (!ledgers.areas[index].source_urls.includes(record.source)) fail(`${names.areas[index]} area source/provenance mismatch`);
  });
  streetRecords.forEach((record, index) => {
    if (!ledgers.streets[index].source_urls.includes(record.source)) fail(`${names.streets[index]} street source/provenance mismatch`);
  });
  landmarkRecords.forEach((record, index) => {
    const proof = ledgers.landmarks[index]; const coordinate = proof.coordinate_source;
    if (record.source !== proof.identity_source.url || !proof.source_urls.includes(record.source)) fail(`${record.name} landmark source/provenance mismatch`);
    if (!record.osm.includes(coordinate.osm_id) || record.lat !== coordinate.returned_lat || record.lon !== coordinate.returned_lon) fail(`${record.name} landmark coordinate/provenance mismatch`);
  });
  return { pending, names, records: { landmarks: landmarkRecords, areas: areaRecords, streets: streetRecords }, ledgers };
}
function validateEnvelope(evidence: JsonObject, kind: Kind, context: ReturnType<typeof cityContext>, names: string[], bound: Map<string, Snapshot>, bounds: Bounds): string {
  const fields = kind === 'landmarks' ? ['version', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions'] : ['version', 'contentType', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions'];
  exact(evidence, 'evidence', fields); noVerified(evidence);
  if (evidence.version !== 1 || (kind !== 'landmarks' && evidence.contentType !== kind.slice(0, -1))) fail(`${kind} evidence version or content type is invalid`);
  const city = exact(evidence.city, 'evidence.city', ['id', 'name', 'productName']);
  if (!isDeepStrictEqual(city, { id: context.config.id, name: context.config.cityName, productName: context.config.productName })) fail(`${kind} evidence city is invalid`);
  const batch = exact(evidence.batch, 'evidence.batch', ['start', 'limit', 'total', 'names']);
  if (batch.start !== 1 || batch.limit !== names.length || batch.total !== names.length || !isDeepStrictEqual(batch.names, names)) fail(`${kind} evidence must cover the complete pending kind in exact order`);
  text(evidence.reviewer, 'evidence.reviewer'); date(evidence.reviewDate, 'evidence.reviewDate');
  const inputFields = kind === 'landmarks' ? ['bboxSha256', 'pendingSha256', 'provenanceSha256'] : ['bboxSha256', 'pendingSha256', 'canonicalSha256', 'provenanceSha256', 'generatedSha256'];
  const inputs = exact(evidence.inputs, 'evidence.inputs', inputFields);
  const expected: JsonObject = { bboxSha256: sha(bound.get('bbox.json')!.bytes), pendingSha256: sha(bound.get('learn/pending.json')!.bytes) };
  if (kind === 'landmarks') expected.provenanceSha256 = sha(bound.get('editorial/landmark-review.json')!.bytes);
  if (kind === 'areas') Object.assign(expected, { canonicalSha256: sha(bound.get('learn/about.json')!.bytes), provenanceSha256: sha(bound.get('editorial/area-review.json')!.bytes) });
  if (kind === 'streets') Object.assign(expected, { canonicalSha256: sha(bound.get('learn/streets.json')!.bytes), provenanceSha256: sha(bound.get('editorial/street-review.json')!.bytes) });
  if (kind !== 'landmarks') hash(inputs.generatedSha256, 'evidence.inputs.generatedSha256');
  for (const [key, value] of Object.entries(expected)) if (inputs[key] !== value) fail(`${kind} evidence input hash is stale: ${key}`);
  const preview = exact(evidence.preview, 'evidence.preview', ['marker', 'coverageBounds', 'artifacts']);
  const marker = exact(preview.marker, 'evidence.preview.marker', ['city', 'controllerRevision', 'mode']);
  if (marker.city !== context.config.id || marker.mode !== 'unreleased-local-preview' || typeof marker.controllerRevision !== 'string' || !/^[0-9a-f]{40,64}$/.test(marker.controllerRevision)) fail(`${kind} evidence revision marker is invalid`);
  if (!Array.isArray(preview.coverageBounds) || preview.coverageBounds.length !== 4 || preview.coverageBounds.some((value: unknown) => typeof value !== 'number' || !Number.isFinite(value))) fail(`${kind} evidence coverage bounds are invalid`);
  const coverage = preview.coverageBounds as Bounds;
  if (coverage[0] < -180 || coverage[2] > 180 || coverage[1] < -90 || coverage[3] > 90 || coverage[0] >= coverage[2] || coverage[1] >= coverage[3]) fail(`${kind} evidence coverage bounds are invalid`);
  if (!isDeepStrictEqual(coverage, bounds)) fail(`${kind} evidence coverage bounds do not match the current city bbox`);
  const artifacts = exact(preview.artifacts, 'evidence.preview.artifacts', ['quizSha256', 'styleSha256', 'mapSha256']);
  for (const field of ['quizSha256', 'styleSha256', 'mapSha256']) hash(artifacts[field], `evidence.preview.artifacts.${field}`);
  return marker.controllerRevision;
}
function expectedRefs(kind: Kind, name: string, record: JsonObject, proof: JsonObject, refs: unknown): void {
  const osmCount = kind === 'landmarks' ? record.osm.length : 1;
  const expectedLength = kind === 'landmarks' ? 3 + osmCount : 4;
  if (!Array.isArray(refs) || refs.length !== expectedLength) fail(`${name} evidenceRefs must contain ${expectedLength} entries`);
  const provenanceIndex = kind === 'landmarks' ? 1 + osmCount : 2;
  const previewIndex = provenanceIndex + 1;
  const identity = exact(refs[0], `${name}.evidenceRefs[0]`, ['type', 'url']);
  const provenance = exact(refs[provenanceIndex], `${name}.evidenceRefs[${provenanceIndex}]`, ['type', 'name', 'accessDate']);
  const preview = exact(refs[previewIndex], `${name}.evidenceRefs[${previewIndex}]`, ['type', 'name', 'sha256']);
  const expectedIdentityUrl = kind === 'landmarks' ? proof.identity_source.url : record.source;
  if (identity.type !== 'identity-source' || identity.url !== expectedIdentityUrl) fail(`${name} identity evidence reference is invalid`);
  if (provenance.type !== 'provenance-record' || provenance.name !== name || provenance.accessDate !== proof.access_date) fail(`${name} provenance evidence reference is invalid`);
  if (preview.type !== 'preview-item' || preview.name !== name) fail(`${name} preview evidence reference is invalid`); hash(preview.sha256, `${name} preview evidence hash`);
  if (kind === 'landmarks') {
    const coordinate = object(proof.coordinate_source, `${name}.coordinate_source`);
    record.osm.forEach((id: string, index: number) => {
      const osm = exact(refs[index + 1], `${name}.evidenceRefs[${index + 1}]`, ['type', 'id', 'url']);
      const expectedUrl = `https://www.openstreetmap.org/${id}`;
      if (osm.type !== 'osm-object' || osm.id !== id || osm.url !== expectedUrl) fail(`${name} OSM evidence reference is invalid at producer order ${index + 1}`);
    });
    if (coordinate.osm_element_url !== `https://www.openstreetmap.org/${coordinate.osm_id}` || !record.osm.includes(coordinate.osm_id)) fail(`${name} landmark coordinate provenance is invalid`);
  } else if (kind === 'areas') {
    const generated = exact(refs[1], `${name}.evidenceRefs[1]`, ['type', 'name', 'sha256']);
    if (generated.type !== 'generated-district' || generated.name !== name) fail(`${name} generated district evidence reference is invalid`); hash(generated.sha256, `${name} generated district hash`);
  } else {
    const selection = exact(proof.selection_source, `${name}.selection_source`, ['kind', 'name', 'point', 'rank']);
    const generated = exact(refs[1], `${name}.evidenceRefs[1]`, ['type', 'name', 'point', 'rank', 'sha256']);
    const identityValue = { name: selection.name, point: selection.point, rank: selection.rank };
    if (selection.kind !== 'generated-street-index' || generated.type !== 'generated-street-index' || !isDeepStrictEqual({ name: generated.name, point: generated.point, rank: generated.rank }, identityValue) || generated.sha256 !== sha(JSON.stringify(identityValue))) fail(`${name} generated street evidence reference is invalid`);
  }
}
function validateDecisions(evidence: JsonObject, kind: Kind, names: string[], records: JsonObject[], proofs: JsonObject[]): void {
  if (!Array.isArray(evidence.decisions) || evidence.decisions.length !== names.length) fail(`${kind} decisions must cover the complete batch`);
  const seen = new Set<string>();
  evidence.decisions.forEach((raw: unknown, index: number) => {
    const decision = exact(raw, `decisions[${index}]`, ['name', 'status', 'checks', 'notes', 'evidenceRefs']); const name = names[index];
    if (decision.name !== name) fail(`${kind} decision order is invalid at ${index + 1}`); if (seen.has(name)) fail(`duplicate decision: ${name}`); seen.add(name);
    if (decision.status !== 'approved') fail(`${name} must be approved`);
    const checks = exact(decision.checks, `${name}.checks`, CHECKS[kind]);
    for (const check of CHECKS[kind]) if (checks[check] !== true) fail(`${name}.${check} check must be true`);
    if (typeof decision.notes !== 'string') fail(`${name}.notes must be a string`);
    expectedRefs(kind, name, records[index], proofs[index], decision.evidenceRefs);
  });
}
function sourceRepositoryPath(context: ReturnType<typeof cityContext>, root: string, cityRelative: string): string {
  return relative(root, context.cityPath(cityRelative)).split(sep).join('/');
}
function assertSnapshotsAtHead(context: ReturnType<typeof cityContext>, revision: string, source: Map<string, Snapshot>): void {
  for (const snapshot of source.values()) {
    const repositoryRelative = sourceRepositoryPath(context, context.root, snapshot.relative); let committed: Buffer;
    try { committed = blob(context.root, revision, repositoryRelative); } catch { return fail(`current HEAD cannot provide bound source: ${repositoryRelative}`); }
    if (!committed.equals(snapshot.bytes)) fail(`bound source differs from current HEAD: ${repositoryRelative}`);
  }
}
function replaceFlags(bytes: Buffer, selectedIndexes: Set<number>, expectedValues: boolean[], label: string): Buffer {
  const source = bytes.toString('utf8'); const matches = [...source.matchAll(/"verified"\s*:\s*(true|false)/g)];
  if (matches.length !== expectedValues.length) fail(`${label} verified token count does not match strict records`);
  let output = ''; let cursor = 0;
  matches.forEach((match, index) => {
    const at = match.index!; const actual = match[1] === 'true';
    if (actual !== expectedValues[index]) fail(`${label} verified token order does not match strict records`);
    if (selectedIndexes.has(index) && actual) fail(`${label} selected verified token must be false`);
    output += source.slice(cursor, at); output += selectedIndexes.has(index) ? match[0].replace(/false$/, 'true') : match[0]; cursor = at + match[0].length;
  });
  output += source.slice(cursor); return Buffer.from(output);
}
function buildWrites(source: Map<string, Snapshot>, current: ReturnType<typeof currentSources>): Array<{ relative: string, data: Buffer }> {
  const writes: Array<{ relative: string, data: Buffer }> = [];
  if (current.names.landmarks.length) {
    const pending = source.get('learn/pending.json')!;
    writes.push({ relative: TARGETS.landmarks, data: replaceFlags(pending.bytes, new Set(current.names.landmarks.map((_, index) => index)), current.records.landmarks.map((record) => record.verified), 'pending landmarks') });
  }
  if (current.names.areas.length) {
    const about = source.get('learn/about.json')!; const areaKeys = Object.keys(about.value.areas); const areaIndexes = new Set(current.names.areas.map((name) => areaKeys.indexOf(name)));
    if (areaIndexes.has(-1)) fail('pending area is missing from canonical source');
    const areaFlags = areaKeys.map((name) => {
      const verified = about.value.areas[name]?.verified;
      if (typeof verified !== 'boolean') fail(`${name} canonical area verified flag must be boolean`);
      return verified;
    });
    writes.push({ relative: TARGETS.areas, data: replaceFlags(about.bytes, areaIndexes, areaFlags, 'canonical areas') });
  }
  if (current.names.streets.length) {
    const streets = source.get('learn/streets.json')!; const allStreets = streets.value.streets; const streetIndexes = new Set(current.names.streets.map((name) => allStreets.findIndex((entry: JsonObject) => entry.name === name)));
    if (streetIndexes.has(-1)) fail('pending street is missing from canonical source');
    const streetFlags = allStreets.map((entry: JsonObject) => {
      if (typeof entry.verified !== 'boolean') fail(`${entry.name} canonical street verified flag must be boolean`);
      return entry.verified;
    });
    writes.push({ relative: TARGETS.streets, data: replaceFlags(streets.bytes, streetIndexes, streetFlags, 'canonical streets') });
  }
  return writes;
}
export function verificationPlan(options: { root: string, city: string, evidence: Partial<Record<Kind, string>> }): Plan {
  const root = realpathSync(resolve(options.root)); const context = cityContext(options.city, root); const currentHead = head(root);
  assertCitySourceContent(context);
  const pendingBytes = readFileSync(context.cityPath('learn/pending.json')); const pending = exact(json(pendingBytes, 'learn/pending.json'), 'pending', ['areas', 'streets', 'bridges', 'landmarks']);
  const pendingNames = {
    landmarks: parsePendingDocument(pending).map((entry) => entry.name),
    areas: namedStrings(pending.areas, 'pending.areas'),
    streets: namedStrings(pending.streets, 'pending.streets'),
  };
  namedStrings(pending.bridges, 'pending.bridges');
  if (new Set(pendingNames.landmarks).size !== pendingNames.landmarks.length) fail('pending.landmarks contains duplicate names');
  for (const kind of KINDS) {
    if (pendingNames[kind].length && !options.evidence[kind]) fail(`--${kind} is required because pending.${kind} is nonempty`);
    if (!pendingNames[kind].length && options.evidence[kind]) fail(`--${kind} must not be supplied because pending.${kind} is empty`);
  }
  const active = KINDS.filter((kind) => pendingNames[kind].length > 0);
  if (!active.length) {
    const source = new Map([['learn/pending.json', { relative: 'learn/pending.json', bytes: pendingBytes, value: pending }]]);
    assertSnapshotsAtHead(context, currentHead, source);
    return {
      context,
      head: currentHead,
      snapshots: source,
      evidence: [],
      writes: [],
      counts: { landmarks: 0, areas: 0, streets: 0 },
      selected: { landmarks: [], areas: [], streets: [] },
    };
  }
  const source = snapshots(context);
  const bounds = bboxBounds(source.get('bbox.json')!.value); const current = currentSources(context, source);
  assertSnapshotsAtHead(context, currentHead, source);
  const selected = active.map((kind) => trackedEvidence(root, context, kind, options.evidence[kind]!, currentHead));
  for (const item of selected) {
    const evidence = json(item.bytes, `${item.kind} evidence`); const revision = validateEnvelope(evidence, item.kind, context, current.names[item.kind], source, bounds);
    validateDecisions(evidence, item.kind, current.names[item.kind], current.records[item.kind], current.ledgers[item.kind]);
    const resolved = String(git(root, ['rev-parse', '--verify', `${revision}^{commit}`])).trim();
    try { execFileSync('git', ['merge-base', '--is-ancestor', resolved, currentHead], { cwd: root, stdio: 'ignore' }); } catch { fail(`evidence revision ${revision} is not an ancestor of HEAD`); }
    for (const cityRelative of SOURCE_PATHS[item.kind]) {
      const repositoryRelative = sourceRepositoryPath(context, root, cityRelative); let historical: Buffer;
      try { historical = blob(root, resolved, repositoryRelative); } catch { return fail(`evidence revision cannot provide ${repositoryRelative}`); }
      if (!historical.equals(source.get(cityRelative)!.bytes)) fail(`evidence-bound source changed since ${revision}: ${repositoryRelative}`);
    }
    item.revision = resolved; item.count = current.names[item.kind].length;
  }
  return { context, head: currentHead, snapshots: source, evidence: selected, writes: buildWrites(source, current), counts: Object.fromEntries(KINDS.map((kind) => [kind, current.names[kind].length])) as Record<Kind, number>, selected: Object.fromEntries(KINDS.map((kind) => [kind, [...current.names[kind]]])) as Record<Kind, string[]> };
}
function verifyAuthorization(plan: Plan, includeTargets: boolean): void {
  if (head(plan.context.root) !== plan.head) fail('HEAD changed before publication');
  assertSnapshotsAtHead(plan.context, plan.head, plan.snapshots);
  for (const item of plan.evidence) {
    let current: EvidenceSelection;
    try { current = trackedEvidence(plan.context.root, plan.context, item.kind, item.path, plan.head); }
    catch (error) { return fail(`${item.kind} evidence changed before publication: ${error instanceof Error ? error.message : error}`); }
    if (!current.bytes.equals(item.bytes) || current.relative !== item.relative) fail(`${item.kind} evidence changed before publication`);
  }
  const targets = new Set(plan.writes.map((write) => write.relative));
  for (const snapshot of plan.snapshots.values()) {
    if (!includeTargets && targets.has(snapshot.relative)) continue;
    if (!readFileSync(plan.context.cityPath(snapshot.relative)).equals(snapshot.bytes)) fail(`bound source changed before publication: ${snapshot.relative}`);
  }
}
function verifyPublished(plan: Plan): void {
  verifyAuthorization(plan, false);
  for (const write of plan.writes) {
    const published = readFileSync(plan.context.cityPath(write.relative));
    if (!published.equals(write.data)) fail(`published bytes differ: ${write.relative}`);
  }
  const pending = json(readFileSync(plan.context.cityPath('learn/pending.json')), 'published pending');
  const about = json(readFileSync(plan.context.cityPath('learn/about.json')), 'published about');
  const streets = json(readFileSync(plan.context.cityPath('learn/streets.json')), 'published streets');
  for (const name of plan.selected.landmarks) if (pending.landmarks.find((entry: JsonObject) => entry.name === name)?.verified !== true) fail(`published landmark is not verified: ${name}`);
  for (const name of plan.selected.areas) if (about.areas[name]?.verified !== true) fail(`published area is not verified: ${name}`);
  for (const name of plan.selected.streets) if (streets.streets.find((entry: JsonObject) => entry.name === name)?.verified !== true) fail(`published street is not verified: ${name}`);
  if (process.env.REVIEW_EVIDENCE_FAIL_READBACK) fail('injected review evidence readback failure');
}
export function applyVerification(plan: Plan, options: {
  beforePublish?: (relative: string, published: number) => void;
  afterPublish?: (relative: string, published: number) => void;
} = {}): void {
  if (!plan.writes.length) fail('no nonempty supported pending kinds to apply');
  verifyAuthorization(plan, true);
  const expectedPreimages = Object.fromEntries(plan.writes.map((write) => [write.relative, plan.snapshots.get(write.relative)!.bytes]));
  writeCityFiles(plan.context, plan.writes, {
    verify: () => verifyPublished(plan),
    beforePublish: options.beforePublish,
    afterPublish: options.afterPublish,
    expectedPreimages,
  });
}
export function verificationSummary(plan: Plan, mode: 'check' | 'apply'): string {
  const lines = plan.evidence.map((item) => `${item.kind}: ${item.count} approved; sha256 ${item.digest}; revision ${item.revision}`);
  if (!plan.evidence.length) lines.push('no nonempty supported pending kinds');
  const files = plan.writes.map((write) => relative(plan.context.root, plan.context.cityPath(write.relative)).split(sep).join('/'));
  lines.push(`${mode === 'check' ? 'planned' : 'changed'} files: ${files.length ? files.join(', ') : 'none'}`);
  if (mode === 'apply') lines.push(`changed flags: landmarks ${plan.counts.landmarks}, areas ${plan.counts.areas}, streets ${plan.counts.streets}`);
  return `${lines.join('\n')}\n`;
}
