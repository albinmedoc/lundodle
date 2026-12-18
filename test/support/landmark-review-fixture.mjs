import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');

const FAKE_MAPLIBRE = String.raw`
const sources = () => ({ data: null, setData(data) { this.data = data; } });
export class NavigationControl {}
export function addProtocol() {}
export class Map {
  constructor(options) {
    this.container = typeof options.container === 'string' ? document.getElementById(options.container) : options.container;
    this.sources = new globalThis.Map();
    this.layers = [];
    this.canvas = document.createElement('canvas');
    this.canvas.width = 900; this.canvas.height = 700;
    this.canvas.style.width = '100%'; this.canvas.style.height = '100%';
    this.container.append(this.canvas);
    this.draw();
    globalThis.__landmarkReviewFakeMap = this;
  }
  draw() {
    const context = this.canvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, this.canvas.width, this.canvas.height);
    gradient.addColorStop(0, '#2f6f89'); gradient.addColorStop(.5, '#d7c58c'); gradient.addColorStop(1, '#6f1d2c');
    context.fillStyle = gradient; context.fillRect(0, 0, this.canvas.width, this.canvas.height);
    context.fillStyle = '#ffffff';
    for (let x = 20; x < this.canvas.width; x += 45) for (let y = 20; y < this.canvas.height; y += 45) context.fillRect(x, y, 12, 12);
  }
  on(event, callback) { if (event === 'load') setTimeout(callback, 0); return this; }
  addControl() { this.controlCount = (this.controlCount ?? 0) + 1; return this; }
  addSource(id) { this.sources.set(id, sources()); return this; }
  getSource(id) { return this.sources.get(id); }
  addLayer(layer) { this.layers.push(layer); return this; }
  easeTo(options) {
    this.lastEaseTo = options;
    this.draw();
    if (options.zoom < 16) {
      void fetch('/map.pmtiles', { headers: { Range: 'bytes=0-31' } });
      void fetch('/map.pmtiles', { headers: { Range: 'bytes=32-63' } });
    }
    return this;
  }
}
`;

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

export function landmarkReviewFixture(options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'landmark-review-'));
  const controller = join(root, 'controller');
  const workspace = join(root, 'preview');
  const evidenceRevision = JSON.parse(readFileSync(join(ROOT, 'cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json'))).preview.marker.controllerRevision;
  const revision = options.revision ?? evidenceRevision;
  cpSync(join(ROOT, 'cities/lund'), join(controller, 'cities/lund'), { recursive: true });
  for (const relative of ['city.json', 'bbox.json', 'learn/pending.json', 'editorial/landmark-review.json']) {
    writeFileSync(join(controller, 'cities/lund', relative), execFileSync('git', ['show', `${revision}:cities/lund/${relative}`], { cwd: ROOT }));
  }
  const pendingPath = join(controller, 'cities/lund/learn/pending.json');
  writeFileSync(pendingPath, readFileSync(pendingPath, 'utf8').replaceAll('"verified": true', '"verified": false'));
  cpSync(join(ROOT, 'cities/released.json'), join(controller, 'cities/released.json'));
  mkdirSync(join(controller, 'dev'), { recursive: true });
  for (const file of ['landmark-review.html', 'landmark-review.js', 'landmark-review-model.js']) cpSync(join(ROOT, 'dev', file), join(controller, 'dev', file));
  mkdirSync(join(workspace, 'build/lund/site/vendor'), { recursive: true });
  mkdirSync(join(workspace, 'build/lund/site/sprite'), { recursive: true });
  mkdirSync(join(workspace, 'build/lund/site/glyphs/Roboto Regular'), { recursive: true });
  const pending = JSON.parse(readFileSync(pendingPath));
  const city = JSON.parse(readFileSync(join(controller, 'cities/lund/city.json')));
  const cityBbox = JSON.parse(readFileSync(join(controller, 'cities/lund/bbox.json'))).bbox;
  const quiz = { city: { id: city.id, productName: city.productName, seedNamespace: city.seedNamespace, dates: city.dates, cityName: city.cityName, domain: city.domain, repository: city.repository, storageNamespace: city.storageNamespace }, items: pending.landmarks.map(previewItem), decoys: [], made: {} };
  const style = { version: 8, name: 'Lund', sources: { openmaptiles: { type: 'vector', url: 'pmtiles://map.pmtiles', bounds: [cityBbox.west, cityBbox.south, cityBbox.east, cityBbox.north] } }, sprite: '/sprite/osm-liberty', glyphs: '/glyphs/{fontstack}/{range}.pbf', layers: [] };
  writeFileSync(join(workspace, 'build/lund/data-quiz-all.json'), JSON.stringify(quiz));
  mkdirSync(join(workspace, 'build/lund/data'), { recursive: true });
  writeFileSync(join(workspace, 'build/lund/data/quiz-all.json'), JSON.stringify(quiz));
  writeFileSync(join(workspace, 'build/lund/site/style.json'), JSON.stringify(style));
  writeFileSync(join(workspace, 'build/lund/site/map.pmtiles'), Buffer.alloc(128, 42));
  writeFileSync(join(workspace, 'build/lund/site/vendor/maplibre-gl.mjs'), options.browserAssets ? FAKE_MAPLIBRE : 'export class Map {}');
  writeFileSync(join(workspace, 'build/lund/site/vendor/maplibre-gl.css'), '');
  writeFileSync(join(workspace, 'build/lund/site/vendor/pmtiles.js'), options.browserAssets ? 'globalThis.pmtiles = { Protocol: class { tile() {} } };' : 'export class Protocol {}');
  writeFileSync(join(workspace, 'build/lund/site/sprite/osm-liberty.json'), '{}');
  writeFileSync(join(workspace, 'build/lund/site/sprite/osm-liberty.png'), 'png');
  writeFileSync(join(workspace, 'build/lund/site/glyphs/Roboto Regular/0-255.pbf'), 'glyph');
  writeFileSync(join(workspace, '.lundodle-unreleased-preview.json'), JSON.stringify({ version: 1, city: 'lund', workspace, controllerRevision: revision, mode: 'unreleased-local-preview' }));
  return { root, controller, workspace, pending, quiz, style };
}

export function snapshots(paths) {
  const visit = (path, out = []) => {
    if (!existsSync(path)) return out.concat({ path, missing: true });
    const stat = lstatSync(path, { bigint: true });
    out.push({ path, mode: stat.mode, mtimeNs: stat.mtimeNs, bytes: stat.isFile() ? readFileSync(path).toString('base64') : null });
    if (stat.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name), out);
    return out;
  };
  return paths.flatMap((path) => visit(path));
}
