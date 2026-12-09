import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { arg, cityArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';
import { mapAssets } from './lib/map-assets.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const assets = mapAssets(context);
const rooted = (value) => isAbsolute(value) ? value : context.path(value);
const outFile = rooted(arg('--out', assets.districts));
const pbf = rooted(arg('--pbf', assets.clip));
mkdirSync(dirname(outFile), { recursive: true });
mkdirSync(assets.cache, { recursive: true });
const tmp = mkdtempSync(join(assets.cache, '.districts-'));

try {
  const filtered = join(tmp, 'districts.osm.pbf');
  const rawFile = join(tmp, 'districts-raw.geojson');
  execFileSync('osmium', ['tags-filter', pbf, 'r/admin_level=10', '-o', filtered, '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  execFileSync('osmium', ['export', filtered, '-o', rawFile, '-f', 'geojson', '--geometry-types=polygon', '--overwrite'], { cwd: context.root, stdio: 'inherit' });

  const raw = JSON.parse(readFileSync(rawFile, 'utf8'));
  const features = [];
  for (const f of raw.features) {
    const p = f.properties ?? {};
    if (p.boundary !== 'administrative') continue;
    if (p.admin_level !== '10') continue;
    if (!p.name || !f.geometry || !/Polygon/.test(f.geometry.type)) continue;
    features.push({ type: 'Feature', geometry: f.geometry, properties: { name: p.name } });
  }
  const staged = join(dirname(outFile), `.${process.pid}.districts.geojson.tmp`);
  writeFileSync(staged, JSON.stringify({ type: 'FeatureCollection', features }));
  renameSync(staged, outFile);
  const kb = (statSync(outFile).size / 1024).toFixed(0);
  console.log(`-> ${outFile}   ${features.length} delområden, ${kb} KB`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
