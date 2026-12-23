import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { relative, join } from 'node:path';
import { arg, cityArg } from './lib/args.mts';
import { readCityBbox } from './lib/bbox.mts';
import { cityContext, generatedOrExplicitPath, writeGeneratedFiles } from './lib/city.mts';
import { mapAssets } from './lib/map-assets.mts';
import { previewStreetIndex } from './lib/preview-street-index.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const assets = mapAssets(context);
const pbfOverride = arg('--pbf', undefined);
const pbf = () => generatedOrExplicitPath(context, pbfOverride, assets.clip);
const tmp = mkdtempSync(context.cachePath('.preview-streets-'));
const tmpRelative = relative(context.root, tmp);
const temp = (name) => context.generatedPath(join(tmpRelative, name));

try {
  execFileSync('osmium', ['tags-filter', pbf(), 'w/highway', '-o', temp('streets.osm.pbf'), '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  execFileSync('osmium', ['export', temp('streets.osm.pbf'), '-o', temp('streets-raw.geojson'), '-f', 'geojson', '--geometry-types=linestring', '--overwrite'], { cwd: context.root, stdio: 'inherit' });
  const raw = JSON.parse(readFileSync(temp('streets-raw.geojson'), 'utf8'));
  if (!raw || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) throw new Error('preview street export must be a FeatureCollection');
  const bbox = readCityBbox(context);
  const streets = previewStreetIndex(raw.features, bbox.bbox, context.config.locale);
  writeGeneratedFiles(context, [{ relative: relative(context.root, context.cachePath('streets.json')), data: JSON.stringify(streets) }]);
  console.log(`\n-> ${context.cachePath('streets.json')}`);
  console.log(`   bbox street entries: ${streets.length}`);
} finally {
  rmSync(context.generatedPath(tmpRelative), { recursive: true, force: true });
}
