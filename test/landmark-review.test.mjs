import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { createServer as createNetServer } from 'node:net';
import { cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  CHECK_IDS,
  composeLandmarkReview,
  createLandmarkReviewServer,
  draftStorageKey,
  evidenceDocument,
  validateEvidence,
} from '../scripts/lib/landmark-review.mts';

const ROOT = resolve(import.meta.dirname, '..');
const CLI = join(ROOT, 'scripts/landmark-review.mjs');
const PENDING = join(ROOT, 'cities/lund/learn/pending.json');
const PROVENANCE = join(ROOT, 'cities/lund/editorial/landmark-review.json');
const NAMES = ['Lunds domkyrka', 'Stortorget', 'Clemenstorget', 'Bantorget', 'Lundagård', 'Stadsparken', 'Botaniska trädgården', 'Kulturen', 'Historiska museet', 'Skissernas Museum'];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function previewItem(landmark) {
  return {
    name: landmark.name,
    kind: 'landmark',
    label: landmark.category,
    category: landmark.category,
    osm: landmark.osm,
    point: [Number(landmark.lon.toFixed(5)), Number(landmark.lat.toFixed(5))],
    geometry: { type: 'Point', coordinates: [landmark.lon, landmark.lat] },
    about: landmark.description,
    source: landmark.source,
  };
}

function fixture(options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'landmark-review-'));
  const controller = join(root, 'controller');
  const workspace = join(root, 'preview');
  cpSync(join(ROOT, 'cities/lund'), join(controller, 'cities/lund'), { recursive: true });
  cpSync(join(ROOT, 'cities/released.json'), join(controller, 'cities/released.json'));
  mkdirSync(join(controller, 'dev'), { recursive: true });
  for (const file of ['landmark-review.html', 'landmark-review.js', 'landmark-review-model.js']) {
    if (existsSync(join(ROOT, 'dev', file))) cpSync(join(ROOT, 'dev', file), join(controller, 'dev', file));
    else writeFileSync(join(controller, 'dev', file), file.endsWith('.html') ? '<!doctype html><title>Granska landmärken</title>' : '');
  }
  mkdirSync(join(workspace, 'build/lund/site/vendor'), { recursive: true });
  mkdirSync(join(workspace, 'build/lund/site/sprite'), { recursive: true });
  mkdirSync(join(workspace, 'build/lund/site/glyphs/Roboto Regular'), { recursive: true });
  const pending = JSON.parse(readFileSync(join(controller, 'cities/lund/learn/pending.json')));
  const city = JSON.parse(readFileSync(join(controller, 'cities/lund/city.json')));
  const quiz = { city: { id: city.id, productName: city.productName, seedNamespace: city.seedNamespace, dates: city.dates, cityName: city.cityName, domain: city.domain, repository: city.repository, storageNamespace: city.storageNamespace }, items: pending.landmarks.map(previewItem), decoys: [], made: {} };
  const style = { version: 8, name: 'Lund', sources: { openmaptiles: { type: 'vector', url: 'pmtiles://map.pmtiles', bounds: [13, 55, 14, 56] } }, sprite: '/sprite/osm-liberty', glyphs: '/glyphs/{fontstack}/{range}.pbf', layers: [] };
  writeFileSync(join(workspace, 'build/lund/data-quiz-all.json'), JSON.stringify(quiz));
  mkdirSync(join(workspace, 'build/lund/data'), { recursive: true });
  writeFileSync(join(workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(quiz));
  writeFileSync(join(workspace, 'build/lund/site/style.json'), JSON.stringify(style));
  writeFileSync(join(workspace, 'build/lund/site/map.pmtiles'), 'local map');
  writeFileSync(join(workspace, 'build/lund/site/vendor/maplibre-gl.mjs'), 'export class Map {}');
  writeFileSync(join(workspace, 'build/lund/site/vendor/maplibre-gl.css'), '');
  writeFileSync(join(workspace, 'build/lund/site/vendor/pmtiles.js'), 'export class Protocol {}');
  writeFileSync(join(workspace, 'build/lund/site/sprite/osm-liberty.json'), '{}');
  writeFileSync(join(workspace, 'build/lund/site/sprite/osm-liberty.png'), 'png');
  writeFileSync(join(workspace, 'build/lund/site/glyphs/Roboto Regular/0-255.pbf'), 'glyph');
  const revision = options.revision ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  writeFileSync(join(workspace, '.lundodle-unreleased-preview.json'), JSON.stringify({ version: 1, city: 'lund', workspace, controllerRevision: revision, mode: 'unreleased-local-preview' }));
  return { root, controller, workspace, pending, quiz, style };
}

function snapshots(paths) {
  const visit = (path, out = []) => {
    if (!existsSync(path)) return out.concat({ path, missing: true });
    const stat = lstatSync(path, { bigint: true });
    out.push({ path, mode: stat.mode, mtimeNs: stat.mtimeNs, bytes: stat.isFile() ? readFileSync(path).toString('base64') : null });
    if (stat.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name), out);
    return out;
  };
  return paths.flatMap((path) => visit(path));
}

function validDecisions(payload) {
  return payload.records.map((record) => ({
    name: record.name,
    status: 'approved',
    checks: Object.fromEntries(CHECK_IDS.map((check) => [check, true])),
    notes: '',
    evidenceRefs: record.evidenceRefs,
  }));
}

function validEvidence(payload) {
  return evidenceDocument(payload, { reviewer: 'Albin', reviewDate: '2026-12-14', decisions: validDecisions(payload) });
}

async function freePort() {
  return await new Promise((resolvePort) => {
    const server = createNetServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
  });
}

async function request(port, path, init) {
  return await fetch(`http://127.0.0.1:${port}${path}`, init);
}

test('composes the first ten pending landmarks in repository order with exact ledger parity', () => {
  const f = fixture();
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    assert.deepEqual(payload.batch, { start: 1, limit: 10, total: 50, names: NAMES });
    assert.deepEqual(payload.records.map(({ name }) => name), NAMES);
    assert.deepEqual(payload.checks, CHECK_IDS);
    assert.equal(payload.records.every(({ pending, provenance }) => !Object.hasOwn(pending, 'verified') && /^\d{4}-\d{2}-\d{2}$/.test(provenance.accessDate)), true);
    assert.equal(JSON.parse(readFileSync(join(f.controller, 'cities/lund/learn/pending.json'))).landmarks.every(({ verified }) => verified === false), true);
    assert.equal(payload.inputs.pendingSha256, sha256(readFileSync(join(f.controller, 'cities/lund/learn/pending.json'))));
    assert.equal(payload.inputs.provenanceSha256, sha256(readFileSync(join(f.controller, 'cities/lund/editorial/landmark-review.json'))));
  } finally { rmSync(f.root, { recursive: true }); }
});

test('projects a path-free browser DTO and hashes each exact selected preview item', () => {
  const f = fixture();
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    assert.deepEqual(Object.keys(payload.preview.marker), ['city', 'controllerRevision', 'mode']);
    assert.deepEqual(Object.keys(payload.records[0].provenance), ['accessDate', 'reuseStatus', 'reuseBasis', 'attribution', 'editorialDecision']);
    assert.deepEqual(Object.keys(payload.records[0].provenance.attribution), ['text', 'license', 'url', 'placement']);
    const serialized = JSON.stringify(payload);
    for (const forbidden of ['/home/', '"workspace"', '"verified"', '"source_urls"', '"coordinate_source"', '"odbl_attribution"']) assert.equal(serialized.includes(forbidden), false, forbidden);
    for (const record of payload.records) {
      const ref = record.evidenceRefs.find(({ type }) => type === 'preview-item');
      assert.match(ref.sha256, /^[0-9a-f]{64}$/);
      assert.equal(ref.sha256, sha256(JSON.stringify(record.preview)));
    }
  } finally { rmSync(f.root, { recursive: true }); }
});

test('rejects ledger drift, reordered parity, verified pending records, and invalid batch selection', () => {
  const cases = [
    (f) => { const review = JSON.parse(readFileSync(join(f.controller, 'cities/lund/editorial/landmark-review.json'))); review.landmarks[0].name = 'Wrong'; writeFileSync(join(f.controller, 'cities/lund/editorial/landmark-review.json'), JSON.stringify(review)); },
    (f) => { const review = JSON.parse(readFileSync(join(f.controller, 'cities/lund/editorial/landmark-review.json'))); review.landmarks.reverse(); writeFileSync(join(f.controller, 'cities/lund/editorial/landmark-review.json'), JSON.stringify(review)); },
    (f) => { const pending = JSON.parse(readFileSync(join(f.controller, 'cities/lund/learn/pending.json'))); pending.landmarks[0].verified = true; writeFileSync(join(f.controller, 'cities/lund/learn/pending.json'), JSON.stringify(pending)); },
  ];
  for (const mutate of cases) {
    const f = fixture();
    try { mutate(f); assert.throws(() => composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 }), /pending|provenance|verified|parity|order/i); }
    finally { rmSync(f.root, { recursive: true }); }
  }
  const f = fixture();
  try {
    for (const [start, limit] of [[0, 10], [1, 0], [46, 10], [1.5, 10]]) assert.throws(() => composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start, limit }), /start|limit|batch/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('joins one aligned landmark preview item and rejects stale or ambiguous preview content', () => {
  const mutations = [
    (quiz) => quiz.items.push(structuredClone(quiz.items[0])),
    (quiz) => { quiz.items[0].kind = 'area'; },
    (quiz) => { quiz.items[0].source = 'https://wrong.invalid'; },
    (quiz) => { quiz.items[0].about = 'wrong'; },
    (quiz) => { quiz.items[0].osm = ['way/1']; },
    (quiz) => { quiz.items[0].point = [0, 0]; },
  ];
  for (const mutate of mutations) {
    const f = fixture();
    try {
      mutate(f.quiz);
      writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
      assert.throws(() => composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 }), /preview|quiz|unique|kind|source|description|osm|coordinate|point/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('strictly validates pending points, preview geometry, and selected preview coverage bounds', () => {
  const geometryMutations = [
    (f) => { f.quiz.items[0].geometry = { type: 'GeometryCollection', coordinates: [] }; },
    (f) => { f.quiz.items[0].geometry = { type: 'Point', coordinates: [181, 55.7] }; },
    (f) => { f.quiz.items[0].geometry = { type: 'LineString', coordinates: [[13.2, 55.7]] }; },
    (f) => { f.quiz.items[0].geometry = { type: 'Polygon', coordinates: [[[13.1, 55.7], [13.2, 55.7], [13.2, 55.8], [13.1, 55.8]]] }; },
    (f) => { f.quiz.items[0].geometry = { type: 'MultiPolygon', coordinates: [[[[13.1, 55.7], [13.2, 55.7], [13.2, null], [13.1, 55.7]]]] }; },
  ];
  for (const mutate of geometryMutations) {
    const f = fixture();
    try {
      mutate(f);
      writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
      assert.throws(() => composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 }), /geometry|coordinate|longitude|latitude|polygon|line/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }

  const coverage = fixture();
  try {
    coverage.style.sources.openmaptiles.bounds = [13.2, 55.7, 13.21, 55.71];
    writeFileSync(join(coverage.workspace, 'build/lund/site/style.json'), JSON.stringify(coverage.style));
    assert.throws(() => composeLandmarkReview({ root: coverage.controller, city: 'lund', workspace: coverage.workspace, start: 1, limit: 10 }), /bounds|coverage|outside/i);
  } finally { rmSync(coverage.root, { recursive: true }); }

  const pending = fixture();
  try {
    const document = JSON.parse(readFileSync(join(pending.controller, 'cities/lund/learn/pending.json')));
    document.landmarks[0].lon = 181;
    writeFileSync(join(pending.controller, 'cities/lund/learn/pending.json'), JSON.stringify(document));
    assert.throws(() => composeLandmarkReview({ root: pending.controller, city: 'lund', workspace: pending.workspace, start: 1, limit: 10 }), /longitude|range/i);
  } finally { rmSync(pending.root, { recursive: true }); }
});

test('accepts an older marker only when its pending and provenance blobs match current bytes', () => {
  const old = '243eca0ddb38f050764c6d9a301908584d60c9b3';
  const available = spawnSync('git', ['cat-file', '-e', `${old}^{commit}`], { cwd: ROOT }).status === 0;
  if (!available) return;
  const f = fixture({ revision: old });
  try {
    assert.doesNotThrow(() => composeLandmarkReview({ root: ROOT, city: 'lund', workspace: f.workspace, start: 1, limit: 10 }));
    const pending = JSON.parse(readFileSync(PENDING)); pending.landmarks[0].description += ' stale';
    writeFileSync(join(f.controller, 'cities/lund/learn/pending.json'), JSON.stringify(pending));
    assert.throws(() => composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 }), /revision|stale|bytes|hash/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('hashes are deterministic and include all preview artifacts', () => {
  const f = fixture();
  try {
    const a = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    const b = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    assert.deepEqual(a.inputs, b.inputs);
    assert.deepEqual(a.preview.artifacts, b.preview.artifacts);
    assert.deepEqual(Object.keys(a.preview.artifacts).sort(), ['mapSha256', 'quizSha256', 'styleSha256']);
    writeFileSync(join(f.workspace, 'build/lund/site/map.pmtiles'), 'changed map');
    const c = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    assert.notEqual(c.preview.artifacts.mapSha256, a.preview.artifacts.mapSha256);
    assert.notEqual(c.digest, a.digest);
    assert.equal(draftStorageKey(a), `lundodle:landmark-review:draft:${a.digest}`);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('evidence has exact versioned keys and validates decision rules and immutable references', () => {
  const f = fixture();
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    const evidence = validEvidence(payload);
    assert.deepEqual(Object.keys(evidence), ['version', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions']);
    assert.deepEqual(validateEvidence(payload, evidence), evidence);
    for (const status of ['rejected', 'needs-investigation']) {
      const changed = structuredClone(evidence);
      changed.decisions[0].status = status;
      changed.decisions[0].checks.identity_source = false;
      changed.decisions[0].notes = 'Behöver följas upp.';
      assert.doesNotThrow(() => validateEvidence(payload, changed));
    }
    const invalid = [
      (x) => { x.reviewer = ' '; },
      (x) => { x.reviewDate = '14/12/2026'; },
      (x) => { x.decisions[0].status = 'approved'; x.decisions[0].checks.identity_source = false; },
      (x) => { x.decisions[0].status = 'rejected'; x.decisions[0].notes = ''; x.decisions[0].checks.identity_source = false; },
      (x) => { x.decisions[0].status = 'rejected'; x.decisions[0].notes = 'x'; },
      (x) => { x.decisions.reverse(); },
      (x) => { x.decisions[1] = structuredClone(x.decisions[0]); },
      (x) => { x.decisions[0].evidenceRefs[0].sha256 = '0'.repeat(64); },
      (x) => { x.inputs.pendingSha256 = '0'.repeat(64); },
      (x) => { x.extra = true; },
    ];
    for (const mutate of invalid) { const changed = structuredClone(evidence); mutate(changed); assert.throws(() => validateEvidence(payload, changed), /invalid|unknown|review|decision|check|note|order|duplicate|evidence|hash|field/i); }
  } finally { rmSync(f.root, { recursive: true }); }
});

test('evidence validation rejects a mutated or stale selected preview projection', () => {
  const f = fixture();
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    const evidence = validEvidence(payload);
    payload.records[0].preview.geometry.coordinates[0] += 0.001;
    assert.throws(() => validateEvidence(payload, evidence), /preview|stale|sha256|hash/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('recursively rejects any verified key in evidence', () => {
  const f = fixture();
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    for (const mutate of [(x) => { x.verified = false; }, (x) => { x.decisions[0].nested = { verified: true }; }]) {
      const evidence = validEvidence(payload); mutate(evidence);
      assert.throws(() => validateEvidence(payload, evidence), /verified/i);
    }
  } finally { rmSync(f.root, { recursive: true }); }
});

test('loopback server exposes only the review allowlist with read-only methods and security headers', async () => {
  const f = fixture();
  const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
  const server = createLandmarkReviewServer({ root: f.controller, workspace: f.workspace, payload });
  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const port = server.address().port;
    for (const path of ['/', '/landmark-review.js', '/landmark-review-model.js', '/api/review', '/style.json', '/map.pmtiles', '/vendor/maplibre-gl.mjs', '/sprite/osm-liberty.json', '/glyphs/Roboto%20Regular/0-255.pbf']) {
      const response = await request(port, path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(response.headers.get('content-security-policy'));
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    }
    const head = await request(port, '/api/review', { method: 'HEAD' });
    assert.equal(head.status, 200); assert.equal(await head.text(), '');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal((await request(port, '/api/review', { method })).status, 405, method);
    for (const path of ['/cities/lund/city.json', '/cities/lund/learn/pending.json', '/cities/lund/editorial/landmark-review.json', '/data/quiz-all.json', '/.lundodle-unreleased-preview.json', '/../package.json', '/unknown']) assert.equal((await request(port, path)).status, 404, path);
    const review = await (await request(port, '/api/review')).json();
    assert.deepEqual(review.batch.names, NAMES);
    assert.equal(JSON.stringify(review).includes('verified'), false);
    assert.equal(JSON.stringify(review).includes('/home/'), false);
    assert.equal(JSON.stringify(review).includes('"workspace"'), false);
  } finally { await new Promise((resolveClose) => server.close(resolveClose)); rmSync(f.root, { recursive: true }); }
});

test('served fixed and dynamic assets reject intermediate symlinks', async () => {
  const f = fixture();
  const outside = join(f.root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, '0-255.pbf'), 'outside glyph');
  rmSync(join(f.workspace, 'build/lund/site/glyphs/Roboto Regular'), { recursive: true });
  symlinkSync(outside, join(f.workspace, 'build/lund/site/glyphs/Roboto Regular'));
  const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
  const server = createLandmarkReviewServer({ root: f.controller, workspace: f.workspace, payload });
  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    assert.equal((await request(server.address().port, '/glyphs/Roboto%20Regular/0-255.pbf')).status, 404);
  } finally { await new Promise((resolveClose) => server.close(resolveClose)); rmSync(f.root, { recursive: true }); }
});

test('served assets reject authorized directory replacement after server construction', async () => {
  const f = fixture();
  const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
  const server = createLandmarkReviewServer({ root: f.controller, workspace: f.workspace, payload });
  renameSync(join(f.workspace, 'build/lund/site/vendor'), join(f.workspace, 'build/lund/site/vendor-old'));
  mkdirSync(join(f.workspace, 'build/lund/site/vendor'));
  writeFileSync(join(f.workspace, 'build/lund/site/vendor/maplibre-gl.mjs'), 'replacement');
  renameSync(join(f.controller, 'dev'), join(f.controller, 'dev-old'));
  mkdirSync(join(f.controller, 'dev'));
  writeFileSync(join(f.controller, 'dev/landmark-review.js'), 'replacement');
  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    assert.equal((await request(server.address().port, '/vendor/maplibre-gl.mjs')).status, 404);
    assert.equal((await request(server.address().port, '/landmark-review.js')).status, 404);
  } finally { await new Promise((resolveClose) => server.close(resolveClose)); rmSync(f.root, { recursive: true }); }
});

test('PMTiles hashing and range serving never use whole-file readFileSync', async () => {
  const f = fixture();
  writeFileSync(join(f.workspace, 'build/lund/site/map.pmtiles'), '0123456789');
  const require = createRequire(import.meta.url);
  const fs = require('node:fs');
  const original = fs.readFileSync;
  const originalStream = fs.createReadStream;
  let mapStreams = 0;
  fs.readFileSync = (path, ...args) => {
    if (String(path).endsWith('map.pmtiles')) throw new Error('forbidden whole PMTiles read');
    return original(path, ...args);
  };
  fs.createReadStream = (path, ...args) => {
    if (String(path).endsWith('map.pmtiles')) mapStreams++;
    return originalStream(path, ...args);
  };
  syncBuiltinESMExports();
  let server;
  try {
    const guarded = await import(`../scripts/lib/landmark-review.mts?pmtiles-guard=${Date.now()}`);
    const payload = guarded.composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    server = guarded.createLandmarkReviewServer({ root: f.controller, workspace: f.workspace, payload });
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const port = server.address().port;
    const partial = await request(port, '/map.pmtiles', { headers: { range: 'bytes=2-5' } });
    assert.equal(partial.status, 206); assert.equal(await partial.text(), '2345');
    assert.equal(partial.headers.get('content-range'), 'bytes 2-5/10');
    const suffix = await request(port, '/map.pmtiles', { headers: { range: 'bytes=-3' } });
    assert.equal(suffix.status, 206); assert.equal(await suffix.text(), '789');
    const open = await request(port, '/map.pmtiles', { headers: { range: 'bytes=7-' } });
    assert.equal(open.status, 206); assert.equal(await open.text(), '789');
    const streamsBeforeHead = mapStreams;
    const head = await request(port, '/map.pmtiles', { method: 'HEAD', headers: { range: 'bytes=2-5' } });
    assert.equal(head.status, 206); assert.equal(await head.text(), ''); assert.equal(head.headers.get('content-length'), '4');
    assert.equal(mapStreams, streamsBeforeHead);
    const invalid = await request(port, '/map.pmtiles', { headers: { range: 'bytes=10-' } });
    assert.equal(invalid.status, 416); assert.equal(invalid.headers.get('content-range'), 'bytes */10');
  } finally {
    if (server) await new Promise((resolveClose) => server.close(resolveClose));
    fs.readFileSync = original;
    fs.createReadStream = originalStream;
    syncBuiltinESMExports();
    rmSync(f.root, { recursive: true });
  }
});

test('compose, serve, and validate preserve controller and preview filesystem snapshots', async () => {
  const f = fixture();
  const protectedPaths = [join(f.controller, 'cities'), join(f.controller, 'build'), join(f.controller, '.cache'), join(f.workspace)];
  const before = snapshots(protectedPaths);
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    const server = createLandmarkReviewServer({ root: f.controller, workspace: f.workspace, payload });
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    await request(server.address().port, '/api/review');
    await new Promise((resolveClose) => server.close(resolveClose));
    validateEvidence(payload, validEvidence(payload));
    assert.deepEqual(snapshots(protectedPaths), before);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('CLI validate is read-only and prints the proposed city-owned destination', () => {
  const f = fixture();
  try {
    const payload = composeLandmarkReview({ root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 10 });
    const file = join(f.root, 'evidence.json'); writeFileSync(file, JSON.stringify(validEvidence(payload)));
    const before = snapshots([join(f.controller, 'cities'), f.workspace]);
    const result = spawnSync(process.execPath, [CLI, 'validate', '--city', 'lund', '--workspace', f.workspace, '--root', f.controller, '--file', file], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /valid/i);
    assert.match(result.stdout, /cities\/lund\/editorial\/landmark-review-evidence\/2026-12-14-batch-1-10\.json/);
    assert.equal(existsSync(join(f.controller, 'cities/lund/editorial/landmark-review-evidence')), false);
    assert.deepEqual(snapshots([join(f.controller, 'cities'), f.workspace]), before);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('CLI serve binds only 127.0.0.1 and accepts no host option', async () => {
  const f = fixture();
  const port = await freePort();
  const rejected = spawnSync(process.execPath, [CLI, 'serve', '--city', 'lund', '--workspace', f.workspace, '--root', f.controller, '--host', '0.0.0.0'], { cwd: ROOT, encoding: 'utf8' });
  assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /unknown option.*--host/i);
  const child = spawn(process.execPath, [CLI, 'serve', '--city', 'lund', '--workspace', f.workspace, '--root', f.controller, '--port', String(port)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  try {
    await new Promise((resolveReady, reject) => {
      const timer = setTimeout(() => reject(new Error(output)), 5000);
      const take = (chunk) => { output += chunk; if (output.includes(`http://127.0.0.1:${port}`)) { clearTimeout(timer); resolveReady(); } };
      child.stdout.on('data', take); child.stderr.on('data', take); child.once('exit', (code) => reject(new Error(`exited ${code}: ${output}`)));
    });
    assert.equal((await request(port, '/api/review')).status, 200);
  } finally { child.kill('SIGTERM'); await new Promise((resolveExit) => child.once('exit', resolveExit)); rmSync(f.root, { recursive: true }); }
});

test('package command and content guide document the local evidence-only workflow', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json')));
  assert.equal(pkg.scripts['review:landmarks'], 'node scripts/landmark-review.mjs serve');
  const guide = readFileSync(join(ROOT, 'docs/guides/adding-content.md'), 'utf8');
  for (const required of ['npm run review:landmarks -- --city lund', 'landmark-review.mjs validate', '--start 1 --limit 10', '127.0.0.1', 'localStorage', 'verified: true']) assert.ok(guide.includes(required), required);
  assert.match(guide, /does not|never|inte.*(?:write|skriv|ändra)/i);
  assert.match(guide, /preview coverage|förhandsvisningens täckning/i);
  assert.match(guide, /Lund.*bbox.*preliminary|Lunds.*bbox.*preliminär/i);
  assert.match(guide, /human.*content gate|mänsklig.*innehållsgrind/i);
});
