import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, explicitPath, generatedOrExplicitPath } from './lib/city.mts';
import { mapAssets } from './lib/map-assets.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const assets = mapAssets(context);
const outOverride = arg('--out', undefined);
const pbfOverride = arg('--pbf', undefined);
const outFile = () => generatedOrExplicitPath(context, outOverride, assets.districts);
const pbf = () => generatedOrExplicitPath(context, pbfOverride, assets.clip);
const cache = () => context.generatedPath(assets.cache);
mkdirSync(dirname(outFile()), { recursive: true });
mkdirSync(cache(), { recursive: true });
const tmp = mkdtempSync(join(cache(), '.districts-'));
const tmpRelative = relative(context.root, tmp);
const temp = (name) => context.generatedPath(join(tmpRelative, name));

try {
  execFileSync('osmium', ['tags-filter', pbf(), 'r/admin_level=10', '-o', temp('districts.osm.pbf'), '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  execFileSync('osmium', ['export', temp('districts.osm.pbf'), '-o', temp('districts-raw.geojson'), '-f', 'geojson', '--geometry-types=polygon', '--overwrite'], { cwd: context.root, stdio: 'inherit' });

  const raw = JSON.parse(readFileSync(temp('districts-raw.geojson'), 'utf8'));
  const features = [];
  for (const f of raw.features) {
    const p = f.properties ?? {};
    if (p.boundary !== 'administrative') continue;
    if (p.admin_level !== '10') continue;
    if (!p.name || !f.geometry || !/Polygon/.test(f.geometry.type)) continue;
    features.push({ type: 'Feature', geometry: f.geometry, properties: { name: p.name } });
  }
  const staged = join(dirname(outFile()), `.${process.pid}.districts.geojson.tmp`);
  writeFileSync(explicitPath(context, staged), JSON.stringify({ type: 'FeatureCollection', features }));
  renameSync(explicitPath(context, staged), outFile());
  const published = outFile();
  const kb = (statSync(published).size / 1024).toFixed(0);
  console.log(`-> ${published}   ${features.length} delområden, ${kb} KB`);
} finally {
  try { rmSync(context.generatedPath(tmpRelative), { recursive: true, force: true }); } catch {}
}
