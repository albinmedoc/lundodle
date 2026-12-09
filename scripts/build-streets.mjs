import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { PolygonIndex, bboxOf, clusterByGap, lineLength, representativePoint, roundPoint } from './lib/geo.mjs';
import { arg, cityArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';
import { mapAssets } from './lib/map-assets.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const assets = mapAssets(context);
const rooted = (value) => isAbsolute(value) ? value : context.path(value);
const pbf = rooted(arg('--pbf', assets.clip));
const districtsFile = rooted(arg('--districts', assets.districts));
const outFile = rooted(arg('--out', assets.streets));

const SKIP = new Set(['platform', 'construction', 'proposed', 'raceway']);
const RANK = {
  motorway: 1, trunk: 1, motorway_link: 1, trunk_link: 1,
  primary: 2, primary_link: 2,
  secondary: 3, secondary_link: 3,
  tertiary: 4, tertiary_link: 4,
  residential: 5, unclassified: 5, living_street: 5, pedestrian: 5,
  service: 6, busway: 6, road: 6,
  cycleway: 7, path: 7, footway: 7, track: 7, steps: 7,
};
const rankOf = (h) => RANK[h] ?? 8;
const CLUSTER_GAP_M = 500;

mkdirSync(assets.cache, { recursive: true });
const tmp = mkdtempSync(join(assets.cache, '.streets-'));
try {
  const filtered = join(tmp, 'streets.osm.pbf');
  const rawFile = join(tmp, 'streets-raw.geojson');
  execFileSync('osmium', ['tags-filter', pbf, 'w/highway', '-o', filtered, '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  execFileSync('osmium', ['export', filtered, '-o', rawFile, '-f', 'geojson', '--geometry-types=linestring', '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  const raw = JSON.parse(readFileSync(rawFile, 'utf8'));
  const districts = JSON.parse(readFileSync(districtsFile, 'utf8'));
  if (!districts.features.length) throw new Error(`no delområden in ${districtsFile}`);
  const index = new PolygonIndex(districts.features);

  const kept = [];
  let named = 0, outside = 0;
  for (const f of raw.features) {
    const p = f.properties ?? {};
    if (!p.name || SKIP.has(p.highway)) continue;
    if (f.geometry?.type !== 'LineString' || f.geometry.coordinates.length < 2) continue;
    named++;
    const coords = f.geometry.coordinates;
    const district = index.find(coords[Math.floor(coords.length / 2)]);
    if (!district) { outside++; continue; }
    kept.push({ name: p.name, highway: p.highway, coords });
  }

  const byName = new Map();
  for (const way of kept) {
    if (!byName.has(way.name)) byName.set(way.name, []);
    byName.get(way.name).push(way);
  }
  const streets = [];
  for (const [name, ways] of byName) {
    const boxes = ways.map((way) => bboxOf(way.coords));
    for (const indices of clusterByGap(boxes, CLUSTER_GAP_M)) {
      const group = indices.map((index) => ways[index]);
      const point = representativePoint(group.map((way) => way.coords));
      if (!point) continue;
      const byClass = new Map();
      for (const way of group) byClass.set(way.highway, (byClass.get(way.highway) ?? 0) + lineLength(way.coords));
      const highway = [...byClass.entries()].sort((a, b) => b[1] - a[1] || rankOf(a[0]) - rankOf(b[0]))[0][0];
      streets.push({ name, point: roundPoint(point), rank: rankOf(highway) });
    }
  }
  streets.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, context.config.locale));

  mkdirSync(dirname(outFile), { recursive: true });
  const staged = join(dirname(outFile), `.${process.pid}.streets.json.tmp`);
  writeFileSync(staged, JSON.stringify(streets));
  renameSync(staged, outFile);
  const uniqueNames = new Set(streets.map((street) => street.name)).size;
  const split = streets.length - uniqueNames;
  const kb = (statSync(outFile).size / 1024).toFixed(0);
  console.log(`\n-> ${outFile}`);
  console.log(`   named highway ways:          ${named}`);
  console.log(`   dropped (outside ${assets.cityName}): ${outside}`);
  console.log(`   unique names:                ${uniqueNames}`);
  console.log(`   entries (name×cluster):      ${streets.length}  (+${split} from same-name splits)`);
  console.log(`   ${kb} KB`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
