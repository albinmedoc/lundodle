import { geocode } from './lib/nominatim.mjs';
import { arg, args, cityArg } from './lib/args.mts';
import { readCityBbox } from './lib/bbox.mts';
import { cityContext, readCityJson, writeCityText } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const refresh = args.includes('--refresh');
const srcFile = 'places/discovery-landmarks.json';

const src = readCityJson(context, srcFile);
const { bbox } = readCityBbox(context);
const viewbox = [bbox.west, bbox.south, bbox.east, bbox.north];

const pending = src.landmarks.filter((l) => typeof l.lat !== 'number' || typeof l.lon !== 'number');
console.log(`resolving ${pending.length} landmarks without coordinates`);

for (const l of pending) {
  const query = l.query ?? `${l.name}, ${context.config.cityName}`;
  let results;
  try {
    results = await geocode(query, { viewbox, refresh });
  } catch (err) {
    console.log(`  ✗ ${l.name}: ${err.message}`);
    continue;
  }
  if (!results.length) {
    console.log(`  ✗ ${l.name}: nothing in the bbox for "${query}"`);
    continue;
  }
  const hit = results[0];
  l.lat = Number(Number(hit.lat).toFixed(5));
  l.lon = Number(Number(hit.lon).toFixed(5));
  l.verified = false;
  l._resolved = { display_name: hit.display_name, type: hit.type, osm: `${hit.osm_type}/${hit.osm_id}` };
  console.log(`  · ${l.name}: ${hit.display_name}`);
}

writeCityText(context, srcFile, `${JSON.stringify(src, null, 2)}\n`);

const unverified = src.landmarks.filter((l) => l.verified !== true).map((l) => l.name);
if (unverified.length) {
  console.log('\nnot yet checked by hand (set "verified": true once checked on the map):');
  for (const n of unverified) console.log(`  · ${n}`);
}
