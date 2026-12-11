export const identityExceptions = [
  { file: 'src/app/storage.mts', reason: 'Malmö browser storage and cache keys are a byte-compatible legacy contract.', lines: [
    "const legacy = id === 'malmo' && storageNamespace === 'malmodle';",
    "mapCache: id === 'malmo' && legacy ? 'malmo-map' : `city:${id}:${storageNamespace}:map`,",
    "const code = identity.id === 'malmo' ? new RegExp(`^malmo-code-${VERSION}$`) : new RegExp(`^city:${identity.id}:code:${VERSION}$`);",
    "const steady = identity.id === 'malmo' ? 'malmo-steady' : `city:${identity.id}:steady`;",
    "const LEGACY_BUILDER_PREFIX = 'malmodle-bygg';",
  ] },
  { file: 'src/app/sw.js', reason: 'The service worker must recognize already-installed Malmö cache names.', lines: [
    "const ownedCode = (name) => CITY === 'malmo' ? new RegExp(`^malmo-code-${version}$`).test(name) : new RegExp(`^city:${CITY}:code:${version}$`).test(name);",
    "const ownedMap = (name) => CITY === 'malmo' ? new RegExp(`^malmo-map-${version}$`).test(name) : new RegExp(`^city:${CITY}:map:${version}$`).test(name);",
  ] },
  { file: 'src/day-builder/send.ts', reason: 'Existing submitted drafts use the Malmö player identity.', lines: [
    "const LEGACY_MALMO_IDENTITY = { id: 'malmo', storageNamespace: 'malmodle' };",
    'const body = draft(playerId(LEGACY_MALMO_IDENTITY));',
  ] },
  { file: 'scripts/deploy-config.mjs', reason: 'Malmö stamped service-worker cache bytes remain backward compatible.', lines: [
    "const prefix = city === 'malmo' ? 'malmo' : `city:${city}`;",
    "const separator = city === 'malmo' ? '-' : ':';",
  ] },
  { file: 'scripts/facts-collect.mjs', reason: 'These inputs are legacy Malmö editorial sources and are not a generic city-data fallback.', lines: [
    "if (context.config.id !== 'malmo') {",
    'console.error(`facts-collect: city ${context.config.id} is not supported; external sources and caches are Malmö-specific`);',
    "readJson(context.path('data/cache/places/malmo-konst.geojson')), readJson(context.path('data/cache/places/whiteguide.json')),",
    "if (art) add('konst', 'https://malmo.se/konst', [`title: ${art.title}`, art.creator && `artist: ${art.creator}`, art.created && `year: ${art.created}`].filter(Boolean).join('\\n'));",
  ] },
  { file: 'scripts/handmade.mjs', reason: 'The legacy remote D1 database name is an external production resource identity.', lines: [
    "const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'malmodle', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });",
  ] },
  { file: 'scripts/lib/args.mts', reason: 'Malmö remains the documented transitional CLI default.', lines: [
    "warn('Omitting --city is deprecated; use --city malmo.');",
    "return 'malmo';",
  ] },
  { file: 'scripts/lib/git-city.mts', reason: 'History migration reads pre-profile Malmö source paths only for the transitional city.', lines: [
    "if (context.config.id !== 'malmo') return [];",
    "if (context.config.id === 'malmo') pathspecs.push('config/bbox.json', 'learn', 'places', 'landmarks');",
    "} else if (context.config.id === 'malmo') {",
  ] },
  { file: 'scripts/lib/stamp.mts', reason: 'Malmö service-worker stamp bytes remain backward compatible.', lines: [
    "const prefix = city === 'malmo' ? 'malmo' : `city:${city}`;",
    "CODE: `const CODE = '${prefix}${city === 'malmo' ? '-' : ':'}code${city === 'malmo' ? '-' : ':'}${code}';`,",
    "MAP: `const MAP = '${prefix}${city === 'malmo' ? '-' : ':'}map${city === 'malmo' ? '-' : ':'}${map}';`,",
    "STEADY: `const STEADY = '${prefix}${city === 'malmo' ? '-' : ':'}steady';`,",
  ] },
  { file: 'scripts/places-collect.mjs', reason: 'The collector still consumes explicit Malmö-only external editorial sources.', lines: [
    "if (context.config.id !== 'malmo') {",
    'console.error(`places-collect: city ${context.config.id} is not supported; external sources and caches are Malmö-specific`);',
    "const STOP = new Set(['restaurang', 'restaurant', 'bar', 'cafe', 'kafe', 'café', 'the', 'och', 'and', 'malmo', 'krog', 'pub', 'och', 'i', 'pa', 'vid', 'kyrka', 'kyrkan']);",
    "html = await cached(`michelin-${i + 1}.html`, `https://guide.michelin.com/se/en/skane/malmo/restaurants${path}`, { agent: BROWSER_AGENT });",
    'async function visitMalmo() {',
    "const html = await cached(`visitmalmo-${page}.html`, `https://www.visitmalmo.se/${page}/`, { agent: BROWSER_AGENT });",
    "if (t) out.push({ source: 'visitmalmo', name: decode(t[1].trim()), note });",
    'async function malmoKonst() {',
    "const url = 'https://opendata-api.malmo.se/dataset/cf5f830c-0216-43c0-af60-e8385dfef4e2/resource/01c13bc1-861c-4486-85a3-15d50ac6584e/download/offentlig_konst.geojson';",
    "const features = JSON.parse(await cached('malmo-konst.geojson', url)).features;",
    "source: 'malmo-konst',",
    'const [elements, wd, wg, mi, wv, vm, konst] = await Promise.all([overpass(), wikidata(), whiteGuide(), michelin(), wikivoyage(), visitMalmo(), malmoKonst()]);',
    'console.log(`  osm ${elements.length}, wikidata ${wd.size}, whiteguide ${wg.length}, michelin ${mi.length}, wikivoyage ${wv.listings.length}, visitmalmo ${vm.length}, malmö konst ${konst.length}`);',
    "const guides = p.sources.filter((s) => s.source !== 'malmo-konst').length;",
  ] },
];

export const pathExceptions = [
  { file: 'scripts/deploy-config.mjs', reason: 'Deployment selection must enumerate city-owned configs and emit validated workflow paths.', lines: [
    "const cities = join(root, 'cities');",
    "try { released = JSON.parse(readFileSync(join(root, 'cities/released.json'), 'utf8')); } catch { fail('cities/released.json must be valid JSON'); }",
    'config: `cities/${city}/wrangler.jsonc`,',
  ] },
  { file: 'scripts/lib/city.mts', reason: 'This is the central authority that resolves and validates city source roots.', lines: [
    'const cityRoot = generatedPath(root, `cities/${id}`);',
    'const candidate = safePath(root, `cities/${id}/city.json`);',
  ] },
  { file: 'scripts/lib/dev-assets.mts', reason: 'Map build orchestration maps validated city paths into a reproducible source manifest.', lines: [
    'const cityPrefix = `cities/${context.config.id}/`;',
  ], count: 2 },
  { file: 'scripts/released-cities.mjs', reason: 'Release discovery intentionally reads the authoritative city enrollment file.', lines: [
    "const source = readFileSync(resolve(root, 'cities/released.json'), 'utf8');",
  ] },
];
