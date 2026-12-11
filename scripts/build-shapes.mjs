import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { distanceTo } from '../src/app/geo.mjs';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, explicitPath, generatedOrExplicitPath, readCityJson } from './lib/city.mts';
import { mapAssets } from './lib/map-assets.mts';
import { projectMapGeometry } from './lib/map-geometry.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const assets = mapAssets(context);
const pbfOverride = arg('--pbf', undefined);
const outOverride = arg('--out', undefined);
const pbf = () => generatedOrExplicitPath(context, pbfOverride, assets.clip);
const outFile = () => generatedOrExplicitPath(context, outOverride, assets.shapes);
const NEAR_M = 250;
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const geometry = projectMapGeometry({
  bridges: readCityJson(context, 'learn/bridges.json').bridges,
  places: readCityJson(context, 'places/places.json').places,
});
const places = [
  ...geometry.bridges
    .map((bridge) => ({ name: bridge.name, kind: 'bridge', ids: bridge.osm, point: [bridge.lon, bridge.lat] })),
  ...geometry.places
    .map((place) => ({ name: place.name, kind: 'place', ids: place.osm, point: place.lat != null ? [place.lon, place.lat] : null })),
];

mkdirSync(context.generatedPath(assets.cache), { recursive: true });
const tmp = mkdtempSync(join(context.generatedPath(assets.cache), '.shapes-'));
const tmpRelative = relative(context.root, tmp);
const temp = (name) => context.generatedPath(join(tmpRelative, name));
try {
  const short = (id) => { const [type, number] = id.split('/'); return `${type[0]}${number}`; };
  writeFileSync(temp('shapes-ids.txt'), `${[...new Set(places.flatMap((place) => place.ids.map(short)))].join('\n')}\n`);
  execFileSync('osmium', ['getid', '-r', pbf(), '-i', temp('shapes-ids.txt'), '-o', temp('shapes.osm.pbf'), '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  execFileSync('osmium', ['export', temp('shapes.osm.pbf'), '-o', temp('shapes-raw.geojson'), '-f', 'geojson', '-a', 'type,id', '--overwrite'], { cwd: context.root, stdio: 'inherit' });

  const byId = new Map();
  const streetOf = new Map();
  for (const feature of json(temp('shapes-raw.geojson')).features) {
    const id = `${feature.properties['@type']}/${feature.properties['@id']}`;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(feature.geometry);
    if (feature.properties['addr:street'] && !streetOf.has(id)) streetOf.set(id, feature.properties['addr:street']);
  }
  function shapeOf(place) {
    const found = place.ids.flatMap((id) => byId.get(id) ?? []);
    const polygons = found.flatMap((geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : []));
    if (polygons.length) {
      const near = place.point ? polygons.filter((polygon) => distanceTo({ type: 'Polygon', coordinates: polygon }, place.point) <= NEAR_M) : polygons;
      return near.length ? { type: 'MultiPolygon', coordinates: near } : null;
    }
    const lines = found.flatMap((geometry) => (geometry.type === 'LineString' ? [geometry.coordinates] : []));
    if (lines.length) return { type: 'MultiLineString', coordinates: lines };
    const points = found.filter((geometry) => geometry.type === 'Point');
    return points.length ? points[0] : null;
  }

  const shapes = {};
  const streets = {};
  const missing = [];
  for (const place of places) {
    const shape = shapeOf(place);
    if (shape) shapes[`${place.kind}:${place.name}`] = shape;
    else missing.push(place.name);
    const street = place.ids.map((id) => streetOf.get(id)).find(Boolean);
    if (street) streets[`${place.kind}:${place.name}`] = street;
  }
  mkdirSync(dirname(outFile()), { recursive: true });
  const staged = join(dirname(outFile()), `.${process.pid}.shapes.json.tmp`);
  writeFileSync(explicitPath(context, staged), JSON.stringify({ shapes, streets }));
  renameSync(explicitPath(context, staged), outFile());
  const outlined = Object.values(shapes).filter((shape) => shape.type !== 'Point').length;
  console.log(`build-shapes → ${outFile()}: ${outlined} of ${places.length} places have a shape, ${Object.keys(streets).length} a street address`);
  if (missing.length) console.log(`  not found: ${missing.join(', ')}`);
} finally {
  try { rmSync(context.generatedPath(tmpRelative), { recursive: true, force: true }); } catch {}
}
