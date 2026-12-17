import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { closeSync, cpSync, existsSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { attestationPath, contentReviewFixture as fixture, refreshAttestation, refreshManifest, refreshRevision } from './support/content-review-fixture.mjs';
import { streetItems, streetPieces } from '../scripts/lib/quiz/streets.mts';
import {
  CONTENT_CHECK_IDS,
  composeContentReview,
  createContentReviewServer,
  evidenceDocument,
  proposedEvidencePath,
  validateEvidence,
} from '../scripts/lib/content-review.mts';

const ROOT = resolve(import.meta.dirname, '..');
const CLI = join(ROOT, 'scripts/content-review.mjs');

function validEvidence(payload) {
  return evidenceDocument(payload, {
    reviewer: 'Albin',
    reviewDate: '2026-12-14',
    decisions: payload.records.map((record) => ({
      name: record.name,
      status: 'approved',
      checks: Object.fromEntries(payload.checks.map((check) => [check, true])),
      notes: '',
      evidenceRefs: record.evidenceRefs,
    })),
  });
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

async function request(server, path, init) {
  return await fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
}

test('area compose tolerates mixed pending sections and projects exact safe v1 data', () => {
  const f = fixture();
  try {
    const payload = composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    assert.equal(payload.version, 1);
    assert.equal(payload.contentType, 'area');
    assert.deepEqual(payload.batch.names, ['Centrum']);
    assert.deepEqual(payload.checks, CONTENT_CHECK_IDS.area);
    assert.deepEqual(payload.records[0].canonical, { text: 'Ett centralt delområde.', source: 'https://example.com/area' });
    assert.equal(payload.records[0].preview.kind, 'area');
    assert.equal(payload.records[0].preview.geometry.type, 'Polygon');
    assert.deepEqual(Object.keys(payload.inputs).sort(), ['bboxSha256', 'canonicalSha256', 'generatedSha256', 'pendingSha256', 'provenanceSha256']);
    const serialized = JSON.stringify(payload);
    for (const forbidden of ['"verified"', '"outlineOnly"', '"workspace"', '/home/', '"areas":[', '"streets":[', '"source_urls"', '"streetview"', '"neighbours"', '"beside"', 'city.json']) assert.equal(serialized.includes(forbidden), false, forbidden);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('area compose ignores out-of-bounds geometry for districts that are not pending', () => {
  const f = fixture();
  try {
    f.districts.features.push({ type: 'Feature', properties: { name: 'Outside' }, geometry: { type: 'Polygon', coordinates: [[[12, 54], [12.1, 54], [12.1, 54.1], [12, 54.1], [12, 54]]] } });
    writeFileSync(join(f.workspace, 'build/lund/data/districts.geojson'), JSON.stringify(f.districts));
    refreshManifest(f); refreshAttestation(f);
    const payload = composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    assert.deepEqual(payload.batch.names, ['Centrum']);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('street compose ignores out-of-bounds points for index entries that are not pending', () => {
  const f = fixture();
  try {
    f.streetIndex.push({ name: 'Outside', point: [13.2, 55.8], rank: 4 });
    writeFileSync(join(f.workspace, '.cache/lund/streets.json'), JSON.stringify(f.streetIndex));
    refreshManifest(f); refreshAttestation(f);
    const payload = composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    assert.deepEqual(payload.batch.names, ['Testgatan']);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('street compose still rejects malformed unselected index entries globally', () => {
  const mutations = [
    { name: 'Outside', point: [181, 55.8], rank: 4 },
    { name: 'Outside', point: [13.2, 55.8], rank: 4.5 },
    { name: 'Outside', point: [13.2, 55.8], rank: 4, extra: true },
  ];
  for (const entry of mutations) {
    const f = fixture();
    try {
      f.streetIndex.push(entry);
      writeFileSync(join(f.workspace, '.cache/lund/streets.json'), JSON.stringify(f.streetIndex));
      refreshManifest(f); refreshAttestation(f);
      assert.throws(() => composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /street index|longitude|rank|unknown field/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('street compose rejects a selected representative point outside preview coverage', () => {
  const f = fixture();
  try {
    const point = [13.2, 55.8];
    f.streetIndex[0].point = point;
    f.streets.streets[0].near = point;
    f.streetLedger.streets[0].selection_source.point = point;
    writeFileSync(join(f.controller, 'cities/lund/learn/streets.json'), JSON.stringify(f.streets));
    writeFileSync(join(f.controller, 'cities/lund/editorial/street-review.json'), JSON.stringify(f.streetLedger));
    writeFileSync(join(f.workspace, '.cache/lund/streets.json'), JSON.stringify(f.streetIndex));
    refreshRevision(f);
    assert.throws(() => composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /(?:selected|near).*outside preview coverage bounds/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('compose leaves a clean controller without generated assets', () => {
  const f = fixture();
  try {
    composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    assert.equal(existsSync(join(f.controller, 'build')), false);
    assert.equal(existsSync(join(f.controller, '.cache')), false);
    assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: f.controller, encoding: 'utf8' }).stdout, '');
  } finally { rmSync(f.root, { recursive: true }); }
});

test('preview projection tolerates known runtime fields and rejects unknown fields', () => {
  for (const [kind, index] of [['area', 0], ['street', 1]]) {
    const f = fixture();
    try {
      f.quiz.items[index].dangerous = { path: '/secret' };
      writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
      refreshManifest(f); refreshAttestation(f);
      assert.throws(() => composeContentReview({ kind, root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /unknown field.*dangerous/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('street compose pins deterministic selected index identity and exact preview geometry', () => {
  const f = fixture();
  try {
    const payload = composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    assert.equal(payload.contentType, 'street');
    assert.deepEqual(payload.batch.names, ['Testgatan']);
    assert.deepEqual(payload.records[0].canonical, { name: 'Testgatan', description: 'En testgata.', source: 'https://example.com/street', near: f.streetIndex[0].point });
    assert.deepEqual(payload.records[0].generatedIdentity, f.streetIndex[0]);
    assert.equal(payload.records[0].preview.kind, 'street');
    assert.equal(payload.records[0].preview.geometry.type, 'MultiLineString');
    assert.equal(payload.records[0].preview.label, 'Huvudgata');
  } finally { rmSync(f.root, { recursive: true }); }
});

test('street compose accepts selected road geometry that extends beyond preview coverage', () => {
  const f = fixture({ streetGeometryOutside: true });
  try {
    const payload = composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    const coordinates = payload.records[0].preview.geometry.coordinates.flat();
    assert.equal(coordinates.some(([longitude]) => longitude > f.style.sources.openmaptiles.bounds[2]), true);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('street compose rejects projected line coordinates outside global longitude bounds', () => {
  const f = fixture();
  try {
    f.quiz.items[1].geometry.coordinates[0][0] = [181, 55.7];
    writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
    refreshManifest(f); refreshAttestation(f);
    assert.throws(() => composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /longitude|geometry/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('area compose keeps selected polygon geometry bounded by preview coverage', () => {
  const f = fixture();
  try {
    const geometry = structuredClone(f.districts.features[0].geometry);
    geometry.coordinates[0][1] = [13.3, 55.7];
    f.districts.features[0].geometry = geometry;
    writeFileSync(join(f.workspace, 'build/lund/data/districts.geojson'), JSON.stringify(f.districts));
    refreshManifest(f); refreshAttestation(f);
    assert.throws(() => composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /district.*outside preview coverage bounds/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('street selector parity chooses the near same-rank cluster and exact production geometry', () => {
  const f = fixture();
  try {
    f.streetIndex[1].rank = 2;
    f.streets.streets[0].near = f.streetIndex[1].point;
    f.streetLedger.streets[0].selection_source = { kind: 'generated-street-index', ...f.streetIndex[1] };
    const failures = []; const expected = streetItems(f.streets, f.streetIndex, streetPieces(join(f.workspace, 'build/lund/site/map.pmtiles')), (message) => failures.push(message))[0];
    assert.deepEqual(failures, []); f.quiz.items[1] = { ...expected, streetview: { heading: 30 } };
    writeFileSync(join(f.controller, 'cities/lund/learn/streets.json'), JSON.stringify(f.streets));
    writeFileSync(join(f.controller, 'cities/lund/editorial/street-review.json'), JSON.stringify(f.streetLedger));
    writeFileSync(join(f.workspace, '.cache/lund/streets.json'), JSON.stringify(f.streetIndex));
    writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
    refreshRevision(f);
    const payload = composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    assert.deepEqual(payload.records[0].generatedIdentity, f.streetIndex[1]);
    assert.deepEqual(payload.records[0].preview.geometry, expected.geometry);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('area adapter rejects duplicate, missing, wrong-kind, and non-polygonal evidence', () => {
  const mutations = [
    (f) => f.districts.features.push(structuredClone(f.districts.features[0])),
    (f) => { f.districts.features = []; },
    (f) => { f.quiz.items[0].kind = 'street'; },
    (f) => { f.quiz.items[0].geometry = { type: 'Point', coordinates: [13.19, 55.71] }; },
    (f) => { f.quiz.items[0].geometry = { type: 'Polygon', coordinates: [[[13.2, 55.7], [13.21, 55.7], [13.21, 55.71], [13.2, 55.71], [13.2, 55.7]]] }; },
  ];
  for (const mutate of mutations) {
    const f = fixture();
    try {
      mutate(f);
      writeFileSync(join(f.workspace, 'build/lund/data/districts.geojson'), JSON.stringify(f.districts));
      writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
      refreshManifest(f); refreshAttestation(f);
      assert.throws(() => composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /district|preview|unique|kind|polygon|geometry/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('street adapter rejects duplicate canonical records, ambiguous best rank, wrong kind, and wrong geometry', () => {
  const mutations = [
    (f) => f.streets.streets.push(structuredClone(f.streets.streets[0])),
    (f) => { f.streetIndex = [{ name: 'Testgatan', point: [13.18, 55.7], rank: 2 }, { name: 'Testgatan', point: [13.2, 55.72], rank: 2 }]; delete f.streets.streets[0].near; },
    (f) => { f.quiz.items[1].kind = 'area'; },
    (f) => { f.quiz.items[1].geometry = { type: 'LineString', coordinates: [[13.18, 55.7], [13.2, 55.72]] }; },
    (f) => { f.quiz.items[1].geometry = { type: 'MultiLineString', coordinates: [[[13.18, 55.7], [13.181, 55.701]]] }; },
  ];
  for (const mutate of mutations) {
    const f = fixture();
    try {
      mutate(f);
      writeFileSync(join(f.controller, 'cities/lund/learn/streets.json'), JSON.stringify(f.streets));
      writeFileSync(join(f.workspace, '.cache/lund/streets.json'), JSON.stringify(f.streetIndex));
      writeFileSync(join(f.workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(f.quiz));
      refreshRevision(f);
      assert.throws(() => composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /street|canonical|duplicate|ambiguous|near|preview|kind|MultiLineString|geometry/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('street near cannot point closer to a lower-priority same-name cluster', () => {
  const f = fixture();
  try {
    f.streets.streets[0].near = f.streetIndex[1].point;
    writeFileSync(join(f.controller, 'cities/lund/learn/streets.json'), JSON.stringify(f.streets));
    refreshRevision(f);
    assert.throws(() => composeContentReview({ kind: 'street', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /lower-priority|near|cluster/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('strict area and street provenance schemas reject unknown and mismatched source fields', () => {
  for (const kind of ['area', 'street']) {
    const f = fixture();
    try {
      const file = join(f.controller, `cities/lund/editorial/${kind}-review.json`);
      const ledger = JSON.parse(readFileSync(file));
      const records = ledger[`${kind}s`];
      records[0].extra = true;
      writeFileSync(file, JSON.stringify(ledger));
      refreshRevision(f);
      assert.throws(() => composeContentReview({ kind, root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /unknown field|provenance/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('area and street adapters require canonical sources to match provenance', () => {
  for (const kind of ['area', 'street']) {
    const f = fixture();
    try {
      const file = join(f.controller, `cities/lund/learn/${kind === 'area' ? 'about' : 'streets'}.json`);
      const source = JSON.parse(readFileSync(file));
      if (kind === 'area') source.areas.Centrum.source = 'https://example.com/changed-area';
      else source.streets[0].source = 'https://example.com/changed-street';
      writeFileSync(file, JSON.stringify(source));
      refreshRevision(f);
      assert.throws(() => composeContentReview({ kind, root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /source.*provenance/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('revision pinning rejects current tracked source bytes that differ from the preview revision', () => {
  for (const [kind, relative] of [['area', 'cities/lund/learn/about.json'], ['street', 'cities/lund/learn/streets.json']]) {
    const f = fixture();
    try {
      writeFileSync(join(f.controller, relative), `${readFileSync(join(f.controller, relative), 'utf8')}\n`);
      assert.throws(() => composeContentReview({ kind, root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /revision|stale|bytes/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('content review rejects every preview artifact mutated after manifest creation', () => {
  const paths = ['build/lund/data/quiz-all.json', 'build/lund/site/style.json', 'build/lund/site/map.pmtiles', 'build/lund/data/districts.geojson', '.cache/lund/streets.json'];
  for (const relative of paths) {
    const f = fixture();
    try {
      const file = join(f.workspace, relative);
      writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from('\n')]));
      assert.throws(() => composeContentReview({ kind: relative.includes('streets') ? 'street' : 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /manifest|hash|stale|artifact/i, relative);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('controller-owned attestation rejects workspace-only artifact substitution and manifest re-signing', () => {
  const f = fixture();
  try {
    const attestation = readFileSync(attestationPath(f));
    for (const relative of ['build/lund/data/quiz-all.json', 'build/lund/site/style.json', 'build/lund/data/districts.geojson', '.cache/lund/streets.json']) writeFileSync(join(f.workspace, relative), Buffer.concat([readFileSync(join(f.workspace, relative)), Buffer.from('\n')]));
    writeFileSync(join(f.workspace, 'build/lund/site/map.pmtiles'), Buffer.concat([readFileSync(join(f.workspace, 'build/lund/site/map.pmtiles')), Buffer.from('\n')]));
    refreshManifest(f);
    assert.throws(() => composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /attestation|trust|manifest/i);
    assert.deepEqual(readFileSync(attestationPath(f)), attestation);
    refreshAttestation(f);
    assert.equal(composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }).contentType, 'area');
  } finally { rmSync(f.root, { recursive: true }); }
});

test('controller-owned attestation rejects replacement workspace identity', () => {
  const f = fixture();
  try {
    const moved = `${f.workspace}-original`; renameSync(f.workspace, moved); cpSync(moved, f.workspace, { recursive: true });
    assert.throws(() => composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }), /attestation|workspace.*identity|trust/i);
  } finally { rmSync(f.root, { recursive: true }); }
});

test('area and street evidence is exact, read-only, and recursively forbids verified', () => {
  for (const kind of ['area', 'street']) {
    const f = fixture();
    try {
      const payload = composeContentReview({ kind, root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
      const evidence = validEvidence(payload);
      assert.equal(validateEvidence(payload, evidence), evidence);
      assert.match(proposedEvidencePath({ ...payload, reviewDate: evidence.reviewDate }, f.controller), new RegExp(`${kind}-review-evidence`));
      const nested = structuredClone(evidence);
      nested.decisions[0].evidenceRefs[0].verified = false;
      assert.throws(() => validateEvidence(payload, nested), /verified/i);
      const unknown = structuredClone(evidence);
      unknown.extra = true;
      assert.throws(() => validateEvidence(payload, unknown), /unknown field/i);
    } finally { rmSync(f.root, { recursive: true }); }
  }
});

test('shared server remains allowlisted, read-only, secured, and streams PMTiles ranges', async () => {
  const f = fixture();
  const payload = composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
  const server = createContentReviewServer({ root: f.controller, workspace: f.workspace, payload });
  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const review = await request(server, '/api/review');
    assert.equal(review.status, 200);
    assert.equal(review.headers.get('cache-control'), 'no-store');
    assert.ok(review.headers.get('content-security-policy'));
    for (const path of ['/', '/content-review.js', '/content-review-model.js', '/style.json']) assert.equal((await request(server, path)).status, 200, path);
    assert.equal((await request(server, '/api/review', { method: 'POST' })).status, 405);
    assert.equal((await request(server, '/cities/lund/city.json')).status, 404);
    const range = await request(server, '/map.pmtiles', { headers: { range: 'bytes=2-5' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 2-5/${readFileSync(join(f.workspace, 'build/lund/site/map.pmtiles')).length}`);
    assert.equal((await range.arrayBuffer()).byteLength, 4);
    const head = await request(server, '/map.pmtiles', { method: 'HEAD', headers: { range: 'bytes=-7' } });
    assert.equal(head.status, 206); assert.equal(Number(head.headers.get('content-length')), 7); assert.equal((await head.arrayBuffer()).byteLength, 0);
    const unsatisfied = await request(server, '/map.pmtiles', { headers: { range: 'bytes=999999-1000000' } });
    assert.equal(unsatisfied.status, 416); assert.match(unsatisfied.headers.get('content-range'), /^bytes \*\/\d+$/);
  } finally { await new Promise((resolveClose) => server.close(resolveClose)); rmSync(f.root, { recursive: true }); }
});

test('content map authentication and serving never use whole-file readFileSync', async () => {
  const f = fixture(); const require = createRequire(import.meta.url); const fs = require('node:fs'); const original = fs.readFileSync; let server;
  fs.readFileSync = (path, ...args) => { if (String(path).endsWith('map.pmtiles')) throw new Error('forbidden whole PMTiles read'); return original(path, ...args); }; syncBuiltinESMExports();
  try {
    const payload = composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }); server = createContentReviewServer({ root: f.controller, workspace: f.workspace, payload }); await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen)); const response = await request(server, '/map.pmtiles');
    assert.equal(response.status, 200); assert.equal((await response.arrayBuffer()).byteLength > 65536, true);
  } finally { if (server) await new Promise((resolveClose) => server.close(resolveClose)); fs.readFileSync = original; syncBuiltinESMExports(); rmSync(f.root, { recursive: true }); }
});

test('content server retains authenticated style and map bytes across pathname replacement', async () => {
  for (const kind of ['style', 'map']) {
    const f = fixture(); const payload = composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }); const server = createContentReviewServer({ root: f.controller, workspace: f.workspace, payload });
    const relative = kind === 'style' ? 'build/lund/site/style.json' : 'build/lund/site/map.pmtiles'; const file = join(f.workspace, relative); const original = readFileSync(file); renameSync(file, `${file}.replaced`); const changed = Buffer.from(original); changed[0] ^= 0xff; writeFileSync(file, changed);
    try {
      await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen)); const response = await request(server, kind === 'style' ? '/style.json' : '/map.pmtiles');
      assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
    } finally { await new Promise((resolveClose) => server.close(resolveClose)); rmSync(f.root, { recursive: true }); }
  }
});

test('content server never serves in-place mutated map bytes', async () => {
  const f = fixture(); const payload = composeContentReview({ kind: 'area', root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 }); const server = createContentReviewServer({ root: f.controller, workspace: f.workspace, payload }); const file = join(f.workspace, 'build/lund/site/map.pmtiles'); const original = readFileSync(file); const descriptor = openSync(file, 'r+'); writeSync(descriptor, Buffer.from([original[65538] ^ 0xff]), 0, 1, 65538); closeSync(descriptor);
  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen)); let rejected = false; let changed = false;
    try { const response = await request(server, '/map.pmtiles', { headers: { range: 'bytes=65530-65545' } }); const body = Buffer.from(await response.arrayBuffer()); changed = body.equals(readFileSync(file).subarray(65530, 65546)); rejected = !response.ok; } catch { rejected = true; }
    assert.equal(changed, false); assert.equal(rejected, true);
  } finally { await new Promise((resolveClose) => server.close(resolveClose)); rmSync(f.root, { recursive: true }); }
});

test('package commands and guide define the area and street evidence-only workflow', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json')));
  assert.equal(pkg.scripts['review:landmarks'], 'node scripts/landmark-review.mjs serve');
  assert.equal(pkg.scripts['review:content'], 'node scripts/content-review.mjs serve');
  const guide = readFileSync(join(ROOT, 'docs/guides/adding-content.md'), 'utf8');
  for (const required of ['npm run review:content -- --kind area --city lund', 'npm run review:content -- --kind street --city lund', 'content-review.mjs validate --kind area', 'content-review.mjs validate --kind street', '.lundodle-content-review.json', '.git/lundodle-content-review-attestations', 'controllerRevision', 'quiz-all.json', 'districts.geojson', 'streets.json', 'chunk']) assert.ok(guide.includes(required), required);
  assert.match(guide, /evidence-only|endast granskningsbevis/i);
  assert.match(guide, /does not|inte.*(?:promote|flytta|verifiera|ändra)/i);
});

test('content CLI requires a kind, rejects host, binds loopback, and validates without writes', async () => {
  const f = fixture();
  const port = await freePort();
  const missing = spawnSync(process.execPath, [CLI, 'serve', '--city', 'lund', '--workspace', f.workspace, '--root', f.controller], { cwd: ROOT, encoding: 'utf8' });
  assert.notEqual(missing.status, 0); assert.match(missing.stderr, /--kind is required/i);
  const host = spawnSync(process.execPath, [CLI, 'serve', '--kind', 'area', '--city', 'lund', '--workspace', f.workspace, '--root', f.controller, '--host', '0.0.0.0'], { cwd: ROOT, encoding: 'utf8' });
  assert.notEqual(host.status, 0); assert.match(host.stderr, /unknown option.*--host/i);
  for (const kind of ['area', 'street']) {
    const payload = composeContentReview({ kind, root: f.controller, city: 'lund', workspace: f.workspace, start: 1, limit: 1 });
    const file = join(f.root, `${kind}-evidence.json`); writeFileSync(file, JSON.stringify(validEvidence(payload)));
    const destination = join(f.controller, `cities/lund/editorial/${kind}-review-evidence/2026-12-14-batch-1-1.json`);
    const validated = spawnSync(process.execPath, [CLI, 'validate', '--kind', kind, '--city', 'lund', '--workspace', f.workspace, '--root', f.controller, '--limit', '1', '--file', file], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(validated.status, 0, validated.stderr); assert.match(validated.stdout, new RegExp(`${kind}-review-evidence/2026-12-14-batch-1-1`)); assert.equal(existsSync(destination), false);
  }
  const child = spawn(process.execPath, [CLI, 'serve', '--kind', 'area', '--city', 'lund', '--workspace', f.workspace, '--root', f.controller, '--limit', '1', '--port', String(port)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  try {
    await new Promise((resolveReady, reject) => {
      const timer = setTimeout(() => reject(new Error(output)), 5000);
      const take = (chunk) => { output += chunk; if (output.includes(`http://127.0.0.1:${port}`)) { clearTimeout(timer); resolveReady(); } };
      child.stdout.on('data', take); child.stderr.on('data', take); child.once('exit', (code) => reject(new Error(`exited ${code}: ${output}`)));
    });
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/review`)).status, 200);
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolveExit) => child.once('exit', resolveExit));
    }
    rmSync(f.root, { recursive: true });
  }
});
