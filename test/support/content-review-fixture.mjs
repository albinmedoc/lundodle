import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { areaItems } from '../../scripts/lib/quiz/areas.mts';
import { streetItems, streetPieces } from '../../scripts/lib/quiz/streets.mts';

const ROOT = resolve(import.meta.dirname, '../..');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const areaGeometry = { type: 'Polygon', coordinates: [[[13.18, 55.7], [13.2, 55.7], [13.2, 55.72], [13.18, 55.72], [13.18, 55.7]]] };
const varint = (value) => { const out = []; let n = value; while (n >= 128) { out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); return out; };
const bytes = (field, payload) => [...varint(field * 8 + 2), ...varint(payload.length), ...payload];
const number = (field, value) => [...varint(field * 8), ...varint(value)];
const zig = (value) => value < 0 ? -2 * value - 1 : 2 * value;

const FAKE_MAPLIBRE = String.raw`
const source = () => ({ data: null, setData(data) { this.data = data; } });
export class NavigationControl {}
export function addProtocol() {}
export class Map {
  constructor(options) { this.container = document.getElementById(options.container); this.sources = new globalThis.Map(); this.layers = []; this.canvas = document.createElement('canvas'); this.canvas.width = 900; this.canvas.height = 700; this.container.append(this.canvas); globalThis.__contentReviewFakeMap = this; }
  on(event, callback) { if (event === 'load') setTimeout(callback, 0); return this; }
  addControl() { return this; }
  addSource(id) { this.sources.set(id, source()); return this; }
  getSource(id) { return this.sources.get(id); }
  addLayer(layer) { this.layers.push(layer); return this; }
  easeTo(options) { this.lastEaseTo = options; return this; }
  fitBounds(bounds, options) { this.lastFitBounds = { bounds, options }; return this; }
}
`;

function tileId(z, x, y) {
  let d = 0;
  for (let s = 2 ** (z - 1); s > 0; s = Math.floor(s / 2)) {
    const rx = (x & s) > 0 ? 1 : 0; const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) { if (rx === 1) { x = 2 * s - 1 - x; y = 2 * s - 1 - y; } [x, y] = [y, x]; }
  }
  return (4 ** z - 1) / 3 + d;
}

function vectorTile(name, extendsOutside = false) {
  const encodeFeature = (points, valueIndex) => {
    const [first, ...rest] = points; let [x, y] = first; const commands = [9, zig(x), zig(y), 2 + 8 * rest.length];
    for (const [nextX, nextY] of rest) { commands.push(zig(nextX - x), zig(nextY - y)); [x, y] = [nextX, nextY]; }
    return bytes(2, [...bytes(2, [0, valueIndex]), ...number(3, 2), ...bytes(4, commands.flatMap(varint))]);
  };
  const features = [encodeFeature([[1200, 800], [2200, 750], [extendsOutside ? 50000 : 3200, 700]], 0), encodeFeature([[1200, 3400], [2200, 3350], [3200, 3300]], 1)];
  const layer = [...bytes(1, [...new TextEncoder().encode('transportation_name')]), ...features.flat(), ...bytes(3, [...new TextEncoder().encode('name')]), ...bytes(4, bytes(1, [...new TextEncoder().encode(name)])), ...bytes(4, bytes(1, [...new TextEncoder().encode(name)])), ...number(5, 4096)];
  return Buffer.from(bytes(3, layer));
}

function pmtiles(name, z = 14, x = 8792, y = 5125, extendsOutside = false) {
  const tile = vectorTile(name, extendsOutside); const directory = Buffer.from([...varint(1), ...varint(tileId(z, x, y)), ...varint(1), ...varint(tile.length), ...varint(1)]); const header = Buffer.alloc(127); header.write('PMTiles'); header[7] = 3;
  const rootOffset = 127; const tileOffset = rootOffset + directory.length;
  for (const [offset, value] of [[8, rootOffset], [16, directory.length], [24, tileOffset], [32, 0], [40, tileOffset], [48, 0], [56, tileOffset], [64, tile.length]]) header.writeBigUInt64LE(BigInt(value), offset);
  header[97] = 1; header[98] = 1; header[99] = 1; header[100] = z; header[101] = z;
  return Buffer.concat([header, directory, tile]);
}

function commit(controller) {
  execFileSync('git', ['init', '-q'], { cwd: controller }); execFileSync('git', ['config', 'user.email', 'fixture@example.invalid'], { cwd: controller }); execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd: controller }); execFileSync('git', ['add', '.'], { cwd: controller }); execFileSync('git', ['commit', '-qm', 'fixture'], { cwd: controller });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: controller, encoding: 'utf8' }).trim();
}

export function refreshManifest(fixture, controllerRevision = fixture.revision) {
  const paths = { quizAll: 'build/lund/data/quiz-all.json', style: 'build/lund/site/style.json', map: 'build/lund/site/map.pmtiles', districts: 'build/lund/data/districts.geojson', streetIndex: '.cache/lund/streets.json' };
  const artifacts = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, { path, sha256: sha(readFileSync(join(fixture.workspace, path))) }]));
  writeFileSync(join(fixture.workspace, '.lundodle-content-review.json'), JSON.stringify({ version: 1, city: 'lund', workspace: fixture.workspace, controllerRevision, artifacts }));
}

export function attestationPath(fixture, controllerRevision = fixture.revision) {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: fixture.controller, encoding: 'utf8' }).trim();
  const key = sha(Buffer.from(`${realpathSync(fixture.workspace)}\0lund\0${controllerRevision}`));
  return join(common, 'lundodle-content-review-attestations', `${key}.json`);
}

export function refreshAttestation(fixture, controllerRevision = fixture.revision) {
  const workspace = realpathSync(fixture.workspace); const manifest = readFileSync(join(workspace, '.lundodle-content-review.json')); const parsed = JSON.parse(manifest); const map = readFileSync(join(workspace, parsed.artifacts.map.path)); const chunkSize = 64 * 1024; const chunks = [];
  for (let offset = 0; offset < map.length; offset += chunkSize) chunks.push(sha(map.subarray(offset, Math.min(offset + chunkSize, map.length))));
  const stat = statSync(workspace, { bigint: true }); const file = attestationPath(fixture, controllerRevision); mkdirSync(resolve(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, workspace, workspaceIdentity: { dev: String(stat.dev), ino: String(stat.ino) }, city: 'lund', controllerRevision, manifestSha256: sha(manifest), artifacts: parsed.artifacts, mapChunks: { path: parsed.artifacts.map.path, size: map.length, chunkSize, sha256: chunks } }));
}

export function refreshRevision(fixture) {
  execFileSync('git', ['add', '.'], { cwd: fixture.controller }); execFileSync('git', ['commit', '--allow-empty', '-qm', 'mutation'], { cwd: fixture.controller }); fixture.revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fixture.controller, encoding: 'utf8' }).trim();
  writeFileSync(join(fixture.workspace, '.lundodle-unreleased-preview.json'), JSON.stringify({ version: 1, city: 'lund', workspace: fixture.workspace, controllerRevision: fixture.revision, mode: 'unreleased-local-preview' })); refreshManifest(fixture); refreshAttestation(fixture);
}

export function contentReviewFixture(options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'content-review-')); const controller = join(root, 'controller'); const workspace = join(root, 'preview');
  mkdirSync(join(controller, 'cities/lund/learn'), { recursive: true }); mkdirSync(join(controller, 'cities/lund/editorial'), { recursive: true }); mkdirSync(join(controller, 'dev'), { recursive: true });
  for (const file of ['content-review.html', 'content-review.js', 'content-review-model.js']) cpSync(join(ROOT, 'dev', file), join(controller, 'dev', file));
  for (const file of ['city.json', 'bbox.json']) cpSync(join(ROOT, 'cities/lund', file), join(controller, 'cities/lund', file)); cpSync(join(ROOT, 'cities/released.json'), join(controller, 'cities/released.json'));
  const pending = { areas: ['Centrum'], streets: ['Testgatan'], bridges: ['Unrelated bridge'], landmarks: [{ unrelated: true }] }; const about = { areas: { Centrum: { text: 'Ett centralt delområde.', source: 'https://example.com/area', verified: false } } }; const streets = { streets: [{ name: 'Testgatan', description: 'En testgata.', source: 'https://example.com/street', verified: false }] };
  const areaLedger = { version: 1, areas: [{ name: 'Centrum', source_urls: ['https://example.com/area'], access_date: '2026-12-14', geometry_source: { kind: 'generated-district', name: 'Centrum' }, license_reuse_status: 'confirmed', license_reuse_basis: 'fixture', attribution: { text: 'Fixture', license: 'ODbL', url: 'https://www.openstreetmap.org/copyright', placement: 'review' }, editorial_decision: 'review' }] };
  writeFileSync(join(controller, 'cities/lund/learn/pending.json'), JSON.stringify(pending)); writeFileSync(join(controller, 'cities/lund/learn/about.json'), JSON.stringify(about)); writeFileSync(join(controller, 'cities/lund/learn/streets.json'), JSON.stringify(streets)); writeFileSync(join(controller, 'cities/lund/editorial/area-review.json'), JSON.stringify(areaLedger));
  mkdirSync(join(workspace, 'build/lund/data'), { recursive: true }); mkdirSync(join(workspace, 'build/lund/site/vendor'), { recursive: true }); mkdirSync(join(workspace, 'build/lund/site/sprite'), { recursive: true }); mkdirSync(join(workspace, 'build/lund/site/glyphs/Roboto Regular'), { recursive: true }); mkdirSync(join(workspace, '.cache/lund'), { recursive: true });
  const districts = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Centrum' }, geometry: areaGeometry }] }; writeFileSync(join(workspace, 'build/lund/data/districts.geojson'), JSON.stringify(districts));
  const map = Buffer.concat([pmtiles('Testgatan', 14, 8792, 5125, options.streetGeometryOutside === true), Buffer.alloc(150000, 7)]); writeFileSync(join(workspace, 'build/lund/site/map.pmtiles'), map); writeFileSync(join(workspace, '.cache/lund/map.pmtiles'), map); const pieces = streetPieces(join(workspace, 'build/lund/site/map.pmtiles')); const lines = pieces.get('Testgatan'); const point = lines[0][Math.floor(lines[0].length / 2)]; const otherPoint = lines[1][Math.floor(lines[1].length / 2)]; streets.streets[0].near = point; writeFileSync(join(controller, 'cities/lund/learn/streets.json'), JSON.stringify(streets));
  const streetIndex = [{ name: 'Testgatan', point, rank: 2 }, { name: 'Testgatan', point: otherPoint, rank: 3 }]; writeFileSync(join(workspace, '.cache/lund/streets.json'), JSON.stringify(streetIndex)); const streetLedger = { version: 1, streets: [{ name: 'Testgatan', source_urls: ['https://example.com/street'], access_date: '2026-12-14', selection_source: { kind: 'generated-street-index', ...streetIndex[0] }, license_reuse_status: 'confirmed', license_reuse_basis: 'fixture', attribution: { text: 'Fixture', license: 'ODbL', url: 'https://www.openstreetmap.org/copyright', placement: 'review' }, editorial_decision: 'review' }] }; writeFileSync(join(controller, 'cities/lund/editorial/street-review.json'), JSON.stringify(streetLedger));
  const revision = commit(controller); const areaItem = { ...areaItems(districts, about)[0], streetview: { heading: 120 }, neighbours: ['Norr'], beside: ['Park'] }; const failures = []; const streetItem = { ...streetItems(streets, streetIndex, pieces, (message) => failures.push(message))[0], streetview: { heading: 30 } }; if (failures.length) throw new Error(failures.join('\n'));
  const city = JSON.parse(readFileSync(join(controller, 'cities/lund/city.json'))); const bbox = JSON.parse(readFileSync(join(controller, 'cities/lund/bbox.json'))).bbox; const quiz = { city: { id: city.id, productName: city.productName, seedNamespace: city.seedNamespace, dates: city.dates, cityName: city.cityName, domain: city.domain, repository: city.repository, storageNamespace: city.storageNamespace }, items: [areaItem, streetItem], decoys: [], made: {} }; const style = { version: 8, name: city.cityName, sources: { openmaptiles: { type: 'vector', url: 'pmtiles://map.pmtiles', bounds: [bbox.west, bbox.south, bbox.east, bbox.north] } }, sprite: '/sprite/osm-liberty', glyphs: '/glyphs/{fontstack}/{range}.pbf', layers: [] };
  writeFileSync(join(workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(quiz)); writeFileSync(join(workspace, 'build/lund/site/style.json'), JSON.stringify(style)); writeFileSync(join(workspace, 'build/lund/site/vendor/maplibre-gl.mjs'), options.browserAssets ? FAKE_MAPLIBRE : 'export class Map {}'); writeFileSync(join(workspace, 'build/lund/site/vendor/maplibre-gl.css'), ''); writeFileSync(join(workspace, 'build/lund/site/vendor/pmtiles.js'), 'globalThis.pmtiles = { Protocol: class { tile() {} } };'); writeFileSync(join(workspace, 'build/lund/site/sprite/osm-liberty.json'), '{}'); writeFileSync(join(workspace, 'build/lund/site/sprite/osm-liberty.png'), 'png'); writeFileSync(join(workspace, 'build/lund/site/glyphs/Roboto Regular/0-255.pbf'), 'glyph');
  const fixture = { root, controller, workspace, revision, pending, about, streets, areaLedger, streetLedger, districts, streetIndex, quiz, style, map }; writeFileSync(join(workspace, '.lundodle-unreleased-preview.json'), JSON.stringify({ version: 1, city: 'lund', workspace, controllerRevision: revision, mode: 'unreleased-local-preview' })); refreshManifest(fixture); refreshAttestation(fixture);
  if (existsSync(join(controller, 'build')) || existsSync(join(controller, '.cache'))) throw new Error('controller fixture contains generated assets');
  return fixture;
}
