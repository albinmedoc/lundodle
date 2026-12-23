import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { canonicalGeometryBytes, parseReviewedAreas, parseReviewedAreasMode, reviewedAreasFeatureCollection } from '../scripts/lib/reviewed-areas.mts';

const bbox = { west: 13, south: 55, east: 14, north: 56 };
const mode = { version: 1, enabled: true, municipal_authorities: ['Staffanstorps kommun'], evidence_root: 'map/reviewed-area-evidence' };
const OSM_BYTES = 'frozen osm geometry\n';
const PLAN_BYTES = 'frozen municipal plan\n';
const VECTOR_BYTES = '{"features":[{"id":42}]}\n';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const square = (west, south, east, north) => ({ type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] });

function osmSource(overrides = {}) {
  return { kind: 'osm-way', element: 'way/123', version: 4, retrieved_at: '2026-12-20', url: 'https://www.openstreetmap.org/way/123', evidence_file: 'map/reviewed-area-evidence/osm/way-123.json', raw_geometry_sha256: hash(OSM_BYTES), transformation: 'none', ...overrides };
}

function area(name, geometry = square(13.1, 55.1, 13.2, 55.2), geometrySource = osmSource()) {
  return {
    name,
    geometry,
    geometry_sha256: hash(canonicalGeometryBytes(geometry)),
    identity_sources: [{ authority: 'Staffanstorps kommun', url: 'https://staffanstorp.se/omrade', access_date: '2026-12-20', claim: 'Kommunen redovisar området med detta namn.' }],
    geometry_source: geometrySource,
    license_reuse_status: 'confirmed',
    license_reuse_basis: 'The frozen source permits redistribution with attribution.',
    attribution: { text: '© OpenStreetMap contributors', license: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright', placement: 'Visible map attribution.' },
    editorial_decision: 'Approved for audited preview geometry.'
  };
}

const document = (...areas) => ({ version: 1, areas });
const evidence = new Map([
  ['map/reviewed-area-evidence/osm/way-123.json', OSM_BYTES],
  ['map/reviewed-area-evidence/osm/relation-456.json', OSM_BYTES],
  ['map/reviewed-area-evidence/plans/plan.pdf', PLAN_BYTES],
  ['map/reviewed-area-evidence/vectors/layer-7-feature-42.json', VECTOR_BYTES]
]);
const parse = (value, selectedMode = mode, selectedEvidence = evidence) => parseReviewedAreas(`${JSON.stringify(value)}\n`, bbox, { mode: selectedMode, readEvidence: (path) => Buffer.from(selectedEvidence.get(path) ?? '') });
const rejected = (value, pattern, selectedMode = mode, selectedEvidence = evidence) => assert.throws(() => parse(value, selectedMode, selectedEvidence), pattern);

function sourceUrls(entry) {
  const sourceUrl = entry.geometry_source.url ?? entry.geometry_source.document_url ?? entry.geometry_source.service_url;
  return [...new Set([...entry.identity_sources.map(({ url }) => url), sourceUrl, entry.attribution.url])];
}

function accessDate(entry) {
  return [entry.geometry_source.retrieved_at, ...entry.identity_sources.map(({ access_date }) => access_date)].toSorted().at(-1);
}

function reviewRecord(entry, sourceHash) {
  return {
    name: entry.name,
    source_urls: sourceUrls(entry),
    access_date: accessDate(entry),
    license_reuse_status: entry.license_reuse_status,
    license_reuse_basis: entry.license_reuse_basis,
    attribution: entry.attribution,
    editorial_decision: entry.editorial_decision,
    geometry_source: { kind: 'reviewed-area', source: 'map/reviewed-areas.v1.json', document_sha256: sourceHash, name: entry.name, geometry_sha256: entry.geometry_sha256, source_kind: entry.geometry_source.kind }
  };
}

function rootFixture(areas) {
  const root = mkdtempSync(join(tmpdir(), 'reviewed-areas-'));
  const city = join(root, 'cities/alpha');
  for (const directory of ['map/reviewed-area-evidence/osm', 'map/reviewed-area-evidence/plans', 'map/reviewed-area-evidence/vectors', 'learn', 'editorial']) mkdirSync(join(city, directory), { recursive: true });
  const cityConfig = JSON.parse(readFileSync('cities/malmo/city.json', 'utf8'));
  writeFileSync(join(city, 'city.json'), JSON.stringify({ ...cityConfig, id: 'alpha', cityName: 'Alpha', productName: 'Alphadle', domain: 'alpha.example', repository: 'owner/alpha', storageNamespace: 'alphadle', seedNamespace: 'alpha' }));
  writeFileSync(join(city, 'bbox.json'), JSON.stringify({ name: 'alpha', description: 'fixture', bbox }));
  writeFileSync(join(city, 'map/reviewed-areas.mode.json'), `${JSON.stringify(mode, null, 2)}\n`);
  for (const [path, bytes] of evidence) writeFileSync(join(city, path), bytes);
  const sourceBytes = `${JSON.stringify(document(...areas), null, 2)}\n`;
  writeFileSync(join(city, 'map/reviewed-areas.v1.json'), sourceBytes);
  const names = areas.map(({ name }) => name);
  writeFileSync(join(city, 'learn/core.json'), JSON.stringify({ core: { areas: names.slice(0, 1), streets: [], bridges: [], landmarks: [] } }));
  writeFileSync(join(city, 'learn/pending.json'), JSON.stringify({ areas: names.slice(1), streets: [], bridges: [], landmarks: [] }));
  writeFileSync(join(city, 'learn/about.json'), JSON.stringify({ areas: Object.fromEntries(names.map((name, index) => [name, { text: `${name} text`, source: 'https://staffanstorp.se/omrade', verified: index === 0 }])) }));
  const sourceHash = hash(sourceBytes);
  writeFileSync(join(city, 'editorial/area-review.json'), JSON.stringify({ version: 1, areas: areas.map((entry) => reviewRecord(entry, sourceHash)) }));
  return root;
}

test('validates exact reviewed-area mode and municipal authority allowlist', () => {
  assert.deepEqual(parseReviewedAreasMode(`${JSON.stringify(mode)}\n`), mode);
  assert.throws(() => parseReviewedAreasMode(JSON.stringify({ ...mode, extra: true })), /unknown field.*extra/);
  assert.throws(() => parseReviewedAreasMode(JSON.stringify({ ...mode, municipal_authorities: [] })), /municipal_authorities/);
  rejected(document({ ...area('Spoof'), identity_sources: [{ authority: 'Not a kommun', url: 'https://example.com', access_date: '2026-12-20', claim: 'Unsupported.' }] }), /municipal authority/);
});

test('accepts frozen OSM, manual-plan, and official-vector evidence bound to tracked bytes', () => {
  const relation = area('Relation', { type: 'MultiPolygon', coordinates: [square(13.3, 55.1, 13.4, 55.2).coordinates, square(13.5, 55.1, 13.6, 55.2).coordinates] }, osmSource({ kind: 'osm-relation', element: 'relation/456', url: 'https://www.openstreetmap.org/relation/456', evidence_file: 'map/reviewed-area-evidence/osm/relation-456.json', transformation: 'outer-rings-only', transformation_reason: 'Inner land-cover rings are excluded.' }));
  const manual = area('Manual', square(13.7, 55.1, 13.8, 55.2), { kind: 'manual-plan', authority: 'Staffanstorps kommun', document_title: 'Planområden', document_url: 'https://staffanstorp.se/plan.pdf', document_file: 'map/reviewed-area-evidence/plans/plan.pdf', document_sha256: hash(PLAN_BYTES), retrieved_at: '2026-12-20', pages: [4], digitization_method: 'Traced in source CRS and transformed without rounding.', digitized_by: 'Editorial team', control_points: [{ label: 'corner', point: [13.7, 55.1] }] });
  const vector = area('Vector', square(13.81, 55.1, 13.9, 55.2), { kind: 'official-vector', authority: 'Staffanstorps kommun', service_name: 'Planområden', service_url: 'https://gis.staffanstorp.se/arcgis/rest/services/Plan/MapServer', layer_id: 7, layer_name: 'Bostadsområden', feature_id: 42, retrieved_at: '2026-12-20', snapshot_file: 'map/reviewed-area-evidence/vectors/layer-7-feature-42.json', snapshot_sha256: hash(VECTOR_BYTES) });
  assert.deepEqual(parse(document(area('Way'), relation, manual, vector)).areas.map(({ name }) => name), ['Way', 'Relation', 'Manual', 'Vector']);
  rejected(document({ ...area('Bad evidence'), geometry_source: osmSource({ raw_geometry_sha256: 'f'.repeat(64) }) }), /evidence.*SHA-256|raw_geometry_sha256/);
  rejected(document({ ...manual, name: 'Outside root', geometry_source: { ...manual.geometry_source, document_file: 'map/plan.pdf' } }), /evidence_root/);
});

test('rejects non-JSON whitespace, BOM, duplicate keys, invalid dates, and invalid control points', () => {
  for (const prefix of ['\ufeff', '\u00a0', '\u000b']) assert.throws(() => parseReviewedAreas(`${prefix}{"version":1,"areas":[]}`, bbox, { mode, readEvidence: () => Buffer.alloc(0) }), /JSON|whitespace|byte 0/);
  assert.throws(() => parseReviewedAreas(Buffer.from([0xc3, 0x28]), bbox, { mode, readEvidence: () => Buffer.alloc(0) }), /invalid UTF-8/);
  rejected(document(area('\ud800')), /invalid Unicode/);
  assert.throws(() => parseReviewedAreas('{"version":1,"version":1,"areas":[]}', bbox, { mode, readEvidence: () => Buffer.alloc(0) }), /duplicate JSON key.*version/);
  rejected(document({ ...area('Date'), identity_sources: [{ authority: 'Staffanstorps kommun', url: 'https://staffanstorp.se', access_date: '2026-02-31', claim: 'A name.' }] }), /calendar date/);
  const manual = area('Control', square(13.7, 55.1, 13.8, 55.2), { kind: 'manual-plan', authority: 'Staffanstorps kommun', document_title: 'Plan', document_url: 'https://staffanstorp.se/plan.pdf', document_file: 'map/reviewed-area-evidence/plans/plan.pdf', document_sha256: hash(PLAN_BYTES), retrieved_at: '2026-12-20', pages: [1], digitization_method: 'Exact trace.', digitized_by: 'Editor', control_points: [{ label: 'bad', point: [181, 91] }] });
  rejected(document(manual), /control_points.*longitude|global/);
});

test('enforces structural limits before topology at every limit plus one', () => {
  rejected(document(...Array.from({ length: 51 }, (_, index) => area(`Area ${index}`, square(13.01 + index * 0.001, 55.01, 13.0105 + index * 0.001, 55.0105)))), /at most 50/);
  const manyRings = Array.from({ length: 257 }, () => square(13.1, 55.1, 13.2, 55.2).coordinates[0]);
  rejected(document(area('Rings', { type: 'Polygon', coordinates: manyRings })), /256 rings/);
  const manyPositions = Array.from({ length: 512 }, (_, index) => [13.1 + index * 0.000001, 55.1]); manyPositions.push(manyPositions[0]);
  rejected(document(area('Positions', { type: 'Polygon', coordinates: [manyPositions] })), /512 positions/);
  const total = Array.from({ length: 41 }, (_, ring) => Array.from({ length: 500 }, (_, index) => [13.1 + index * 0.000001, 55.1 + ring * 0.0001]));
  for (const ring of total) ring.push(ring[0]);
  rejected(document(area('Total', { type: 'Polygon', coordinates: total })), /20,000 total coordinates|20,000 total edges/);
});

test('rejects unclosed, degenerate, self-intersecting, repeated-edge, invalid-hole, and invalid-component geometry', () => {
  rejected(document(area('Open', { type: 'Polygon', coordinates: [[[13.1, 55.1], [13.2, 55.1], [13.2, 55.2], [13.1, 55.2]]] })), /closed/);
  rejected(document(area('Line', { type: 'Polygon', coordinates: [[[13.1, 55.1], [13.2, 55.1], [13.3, 55.1], [13.1, 55.1]]] })), /nondegenerate|collinear/);
  rejected(document(area('Bow', { type: 'Polygon', coordinates: [[[13.1, 55.1], [13.2, 55.25], [13.3, 55.1], [13.1, 55.2], [13.3, 55.2], [13.1, 55.1]]] })), /self-intersection/);
  rejected(document(area('Edge', { type: 'Polygon', coordinates: [[[13.1, 55.1], [13.2, 55.1], [13.2, 55.2], [13.2, 55.1], [13.1, 55.2], [13.1, 55.1]]] })), /repeated edge/);
  rejected(document(area('Hole', { type: 'Polygon', coordinates: [square(13.1, 55.1, 13.4, 55.4).coordinates[0], square(13.35, 55.35, 13.45, 55.45).coordinates[0]] })), /hole.*inside|outer/);
  rejected(document(area('Components', { type: 'MultiPolygon', coordinates: [square(13.1, 55.1, 13.4, 55.4).coordinates, square(13.2, 55.2, 13.3, 55.3).coordinates] }, osmSource({ kind: 'osm-relation', element: 'relation/456', evidence_file: 'map/reviewed-area-evidence/osm/relation-456.json', url: 'https://www.openstreetmap.org/relation/456' }))), /components.*overlap|contain/);
  rejected(document(area('Touching components', { type: 'MultiPolygon', coordinates: [square(13.1, 55.1, 13.2, 55.2).coordinates, square(13.2, 55.1, 13.3, 55.2).coordinates] }, osmSource({ kind: 'osm-relation', element: 'relation/456', evidence_file: 'map/reviewed-area-evidence/osm/relation-456.json', url: 'https://www.openstreetmap.org/relation/456' }))), /components.*disjoint|touch/);
  const holed = { type: 'MultiPolygon', coordinates: [[square(13.1, 55.1, 13.4, 55.4).coordinates[0], square(13.2, 55.2, 13.3, 55.3).coordinates[0]]] };
  rejected(document(area('Projected holes', holed, osmSource({ kind: 'osm-relation', element: 'relation/456', evidence_file: 'map/reviewed-area-evidence/osm/relation-456.json', url: 'https://www.openstreetmap.org/relation/456', transformation: 'outer-rings-only', transformation_reason: 'Projection.' }))), /outer-rings-only.*holes/);
});

test('uses projected robust topology and deterministic intersection area for peer areas', () => {
  parse(document(area('West', square(13.1, 55.1, 13.2, 55.2)), area('East', square(13.2, 55.1, 13.3, 55.2))));
  const concave = { type: 'Polygon', coordinates: [[[13.1, 55.1], [13.3, 55.1], [13.3, 55.2], [13.2, 55.2], [13.2, 55.3], [13.1, 55.3], [13.1, 55.1]]] };
  parse(document(area('Concave', concave), area('In the concavity', square(13.21, 55.21, 13.29, 55.29))));
  rejected(document(area('One', square(13.1, 55.1, 13.3, 55.3)), area('Two', square(13.2, 55.2, 13.4, 55.4))), /positive-area overlap/);
  rejected(document(area('Aligned one', square(13.1, 55.1, 13.3, 55.2)), area('Aligned two', square(13.2, 55.1, 13.4, 55.2))), /positive-area overlap/);
  rejected(document(area('Outer', square(13.1, 55.1, 13.5, 55.5)), area('Inner', square(13.2, 55.2, 13.3, 55.3))), /containment|positive-area overlap/);
  const sliver = square(13.2999999999, 55.1, 13.4, 55.2);
  rejected(document(area('Sliver one', square(13.1, 55.1, 13.3, 55.2)), area('Sliver two', sliver)), /overlap.*0.5|unproven sliver/);
});

test('CLI enforces complete area-review parity and pending verified false before deterministic publication', () => {
  const areas = [area('One'), area('Two', square(13.3, 55.1, 13.4, 55.2))];
  const root = rootFixture(areas);
  try {
    const result = spawnSync(process.execPath, [resolve('scripts/build-reviewed-areas.mjs'), '--city', 'alpha', '--city-root', root], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.equal(readFileSync(join(root, 'build/alpha/data/districts.geojson'), 'utf8'), reviewedAreasFeatureCollection(parse(document(...areas))));
    const evidenceFile = join(root, 'cities/alpha/map/reviewed-area-evidence/osm/way-123.json');
    writeFileSync(join(root, 'cities/alpha/map/reviewed-area-evidence/osm/way-copy.json'), OSM_BYTES); rmSync(evidenceFile); symlinkSync('way-copy.json', evidenceFile);
    const linked = spawnSync(process.execPath, [resolve('scripts/build-reviewed-areas.mjs'), '--city', 'alpha', '--city-root', root], { encoding: 'utf8' });
    assert.notEqual(linked.status, 0); assert.match(linked.stderr, /symlink|unsafe evidence|missing or unsafe/);
    rmSync(evidenceFile); writeFileSync(evidenceFile, OSM_BYTES);
    const reviewFile = join(root, 'cities/alpha/editorial/area-review.json'), originalReview = JSON.parse(readFileSync(reviewFile));
    const mutations = [
      (record) => record.source_urls.reverse(),
      (record) => record.access_date = '2026-12-19',
      (record) => record.license_reuse_status = 'unresolved',
      (record) => record.license_reuse_basis = 'drift',
      (record) => record.attribution.text = 'drift',
      (record) => record.editorial_decision = 'drift',
      (record) => record.geometry_source.geometry_sha256 = 'f'.repeat(64)
    ];
    for (const mutate of mutations) {
      const changed = structuredClone(originalReview); mutate(changed.areas[0]); writeFileSync(reviewFile, JSON.stringify(changed));
      const drift = spawnSync(process.execPath, [resolve('scripts/build-reviewed-areas.mjs'), '--city', 'alpha', '--city-root', root], { encoding: 'utf8' });
      assert.notEqual(drift.status, 0); assert.match(drift.stderr, /area-review.*parity/);
    }
    writeFileSync(reviewFile, JSON.stringify(originalReview));
    const aboutFile = join(root, 'cities/alpha/learn/about.json'), about = JSON.parse(readFileSync(aboutFile));
    about.areas.Two.verified = true; writeFileSync(aboutFile, JSON.stringify(about));
    const verified = spawnSync(process.execPath, [resolve('scripts/build-reviewed-areas.mjs'), '--city', 'alpha', '--city-root', root], { encoding: 'utf8' });
    assert.notEqual(verified.status, 0); assert.match(verified.stderr, /pending area.*verified:false/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
