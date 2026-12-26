import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const root = new URL('..', import.meta.url).pathname;
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'));

const newLandmarks = [
  ['Torget', 'torg', 'relation/8077990', 55.6439231, 13.2084619, 'Torget ligger i centrala Staffanstorp utanför Rådhuset och har en fontän.', 'https://staffanstorp.se/nyheter/arbete-vid-fontan-pa-torget-i-staffanstorp/'],
  ['Prästaparken', 'park', 'way/258452448', 55.6465206, 13.2113857, 'Prästaparken är en namngiven park norr om Staffanstorps centrum, nära Brågarps kyrka.', 'https://staffanstorp.se/nyheter/forandrade-allmanna-ordningsregler/'],
  ['Sockerbruksparken', 'park', 'way/330361603', 55.643147, 13.2174034, 'Sockerbruksparken anlades 1885 som en del av miljön kring Staffanstorps sockerbruk.', 'https://staffanstorp.se/bygga-bo-och-miljo/plan-och-byggprojekt/staffanstorp/sockerstan/planeringsprocess-ny/'],
  ['Staffanstorps Gästis', 'byggnad', 'way/53090613', 55.6410892, 13.2147207, 'Stanstorpa Kru var en föregångare till Staffanstorps Gästis och finns omnämnd redan på 1700-talet.', 'https://staffanstorp.se/app/uploads/2021/11/kulturmiljoprogram-staffanstorp-web.pdf'],
  ['Bråhögsplatsen', 'torg', 'way/23612895', 55.642237, 13.2047542, 'Bråhögsplatsen är en allmän försäljningsplats i centrala Staffanstorp där torghandel får bedrivas.', 'https://staffanstorp.se/jobb-och-foretagande/tillstandreglerochtillsyn/torghandel/'],
  ['Norra Lundavägens fickpark', 'park', 'way/556236593', 55.6455033, 13.2071141, 'Norra Lundavägens fickpark är en av kommunens namngivna parker i Staffanstorp.', 'https://staffanstorp.se/trafik-och-resor/park-torg-och-vag/parker/'],
  ['Roos damm', 'vatten', 'relation/19739653', 55.6431846, 13.1999313, 'Roos damm är en namngiven damm väster om Staffanstorps centrum.', 'https://staffanstorp.se/nyheter/forandrade-allmanna-ordningsregler/'],
  ['Stanstorpsskolan', 'skola', 'way/166198828', 55.6381988, 13.2027707, 'Stanstorpsskolan är en kommunal grundskola på Rättsvägen i Staffanstorp.', 'https://staffanstorp.se/utbildning/grundskola/grundskolor/stanstorpsskolan/'],
  ['Mellanvångsskolan', 'skola', 'way/30073613', 55.6369966, 13.1956869, 'Mellanvångsskolan är en kommunal grundskola på Tingsvägen 2 i Staffanstorp.', 'https://staffanstorp.se/utbildning/grundskola/grundskolor/mellanvangsskolan/'],
  ['Gullåkraskolan', 'skola', 'way/1312314996', 55.6495007, 13.2024467, 'Gullåkraskolan är en kommunal grundskola på Genvägen 2A i Staffanstorp.', 'https://staffanstorp.se/utbildning/grundskola/grundskolor/gullakraskolan/'],
];

const areas = [
  ['Trekanten', 'osm-way', 'way/306534570'],
  ['Polonäsbyn', 'osm-way', 'way/249020908'],
  ['Brågarps Industriområde', 'osm-way', 'way/238919149'],
  ['Rondellen', 'osm-way', 'way/238919181'],
  ['Sockerstan', 'official-vector', 3, 5, 'map/reviewed-area-evidence/municipal/stp-pub-planering-layer-3-objectid-5.geojson', '0685353d73b8f85f306fa08360bfcd00fdece5e7019ff4afcade7729f1d6725f'],
  ['Vikhem', 'official-vector', 3, 6, 'map/reviewed-area-evidence/municipal/stp-pub-detaljplanering-layer-3-objectid-6.geojson', '0c870cb1e37a4cb6e31ab7b986e2eb8dd9bab1fcdd8b244d9e0fb6a0cbbd8f1e'],
  ['Åkershus', 'official-vector', 10, 21, 'map/reviewed-area-evidence/municipal/stp-pub-detaljplanering-layer-10-objectid-21.geojson', 'd1fa216b72d2c75ae51bdcf4e2ae956307a260133b52596101d4e94d57e0031a'],
  ['Nevishögs kyrkby', 'official-vector', 10, 200, 'map/reviewed-area-evidence/municipal/stp-pub-detaljplanering-layer-10-objectid-200.geojson', 'a43681cbd573e26d22ca8e32e691b03bcc5ae44fed1691171bdc76983ffe3d43'],
];

const streets = [
  ['Storgatan', 'Storgatan går genom centrala Staffanstorp och möter både Malmövägen och Valhallavägen i cirkulationsplatser.', 'https://staffanstorp.se/nyheter/se-vara-fina-hostdekorationer-3/'],
  ['Malmövägen', 'Malmövägen går genom Staffanstorp och möter Storgatan samt Södra Lundavägen i den centrala delen av tätorten.', 'https://staffanstorp.se/nyheter/se-vara-fina-hostdekorationer-3/'],
  ['Dalbyvägen', 'Dalbyvägen passerar Sockerstan i östra Staffanstorp, där kommunen har förbättrat gång- och cykelstråket längs vägen.', 'https://staffanstorp.se/nyheter/forbattring-av-gang-och-cykelvag-langs-dalbyvagen/'],
  ['Norra Lundavägen', 'Norra Lundavägen löper genom centrala Staffanstorp; vid korsningen med Skolgatan finns en fickpark som anlades 2010.', 'https://staffanstorp.se/trafik-och-resor/park-torg-och-vag/parker/'],
  ['Valhallavägen', 'Valhallavägen går genom centrala Staffanstorp och korsar både Storgatan och Järnvägsgatan.', 'https://staffanstorp.se/nyheter/se-vara-fina-hostdekorationer-3/'],
  ['Järnvägsgatan', 'Järnvägsgatan löper på östra sidan av centrum och ansluter till Valhallavägen, med Dalbyvägen nära den södra delen.', 'https://staffanstorp.se/nyheter/jarnvagsgatan-stangs-av-for-genomfart-vid-valhallavagen/'],
  ['Industrivägen', 'Industrivägen avgränsar Brågarps verksamhetsområde i östra Staffanstorp tillsammans med väg 108.', 'https://staffanstorp.se/jobb-och-foretagande/mark-och-lokaler/'],
  ['Genvägen', 'Genvägen löper norr om Åkershus och Gullåkraskolan i centrala Staffanstorp.', 'https://staffanstorp.se/bygga-bo-och-miljo/plan-och-byggprojekt/staffanstorp/akershus/'],
  ['Södra Lundavägen', 'Södra Lundavägen är en äldre gatumiljö med bebyggelse på båda sidor, där flera hus är från omkring sekelskiftet 1900.', 'https://staffanstorp.se/app/uploads/2021/11/kulturmiljoprogram-staffanstorp-web.pdf'],
  ['Lagerlöfs väg', 'Lagerlöfs väg kantas av villor från Staffanstorps 1960-talsutbyggnad, bland annat i Sydvästra Borggård som planlades 1965.', 'https://staffanstorp.se/app/uploads/2021/11/kulturmiljoprogram-staffanstorp-web.pdf'],
  ['Västanvägen', 'Västanvägen avgränsar Staffanstorps västra bostadsområden; öster om vägen ligger Polonäsbyn, planlagd 1972–73.', 'https://staffanstorp.se/app/uploads/2021/11/kulturmiljoprogram-staffanstorp-web.pdf'],
  ['Gullåkravägen', 'Vid Gullåkravägen ligger Staffanstorps stora avloppsreningsverk.', 'https://staffanstorp.se/bygga-bo-och-miljo/vatten-och-avlopp/'],
];

test('Staffanstorp final-review source and prose remediations stay atomic', () => {
  const pending = readJson('cities/staffanstorp/learn/pending.json');
  const about = readJson('cities/staffanstorp/learn/about.json');
  const landmarkLedger = readJson('cities/staffanstorp/editorial/landmark-review.json');
  const streetLedger = readJson('cities/staffanstorp/editorial/street-review.json');
  const gästis = pending.landmarks.find(({ name }) => name === 'Staffanstorps Gästis');
  const gästisLedger = landmarkLedger.landmarks.find(({ name }) => name === 'Staffanstorps Gästis');
  const durableSource = 'https://staffanstorp.se/app/uploads/2021/11/kulturmiljoprogram-staffanstorp-web.pdf';

  assert.equal(gästis.description, 'Stanstorpa Kru var en föregångare till Staffanstorps Gästis och finns omnämnd redan på 1700-talet.');
  assert.equal(gästis.source, durableSource);
  assert.equal(gästisLedger.identity_source.url, durableSource);
  assert.equal(gästisLedger.source_urls.includes(durableSource), true);
  assert.equal(gästisLedger.source_urls.includes('https://staffanstorpsgastis.se/'), false);
  assert.equal(about.areas['Brågarps Industriområde'].text, 'Brågarps Industriområde ligger i östra Staffanstorp, mellan väg 108 och Industrivägen.');
  assert.equal(about.areas.Åkershus.text, 'Åkershus ligger i centrala Staffanstorp, söder om Genvägen och Gullåkraskolan; den granskade ytan motsvarar detaljplanen för Stanstorp 1:26 med flera.');

  const serializedSources = JSON.stringify({ streetDocs: readJson('cities/staffanstorp/learn/streets.json'), streetLedger });
  assert.doesNotMatch(serializedSources, /cms[.]staffanstorp[.]se/);
  assert.equal(serializedSources.match(new RegExp(durableSource.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))?.length, 6);
});

test('Staffanstorp has 38 pending questions including eight reviewed areas without release promotion', () => {
  const pending = readJson('cities/staffanstorp/learn/pending.json');
  const streetDocs = readJson('cities/staffanstorp/learn/streets.json');
  const landmarkLedger = readJson('cities/staffanstorp/editorial/landmark-review.json');
  const streetLedger = readJson('cities/staffanstorp/editorial/street-review.json');
  const areaSourcePath = 'cities/staffanstorp/map/reviewed-areas.v1.json';
  const areaSourceBytes = readFileSync(join(root, areaSourcePath));
  const areaSource = JSON.parse(areaSourceBytes);
  const areaLedger = readJson('cities/staffanstorp/editorial/area-review.json');
  const about = readJson('cities/staffanstorp/learn/about.json');

  assert.equal(pending.landmarks.length, 18);
  assert.deepEqual(pending.streets, streets.map(([name]) => name));
  assert.equal(pending.landmarks.length + pending.streets.length, 30);
  assert.deepEqual(pending.areas, areas.map(([name]) => name));
  assert.equal(pending.areas.length, 8);
  assert.equal(pending.landmarks.length + pending.streets.length + pending.areas.length, 38);
  assert.deepEqual(pending.bridges, []);
  assert.deepEqual(pending.landmarks.slice(8).map((item) => [item.name, item.category, item.osm[0], item.lat, item.lon, item.description, item.source]), newLandmarks);
  assert.ok(pending.landmarks.every(({ verified }) => verified === false));
  const foodLandmarks = pending.landmarks.filter(({ category, apart }) => category === 'krog' && !apart);
  assert.ok(foodLandmarks.length === 0 || foodLandmarks.length >= 5, `singleton or undersized food deck: ${foodLandmarks.map(({ name }) => name).join(', ')}`);
  assert.equal(new Set(pending.landmarks.map(({ name }) => name)).size, pending.landmarks.length);
  assert.equal(new Set(pending.landmarks.flatMap(({ osm }) => osm)).size, pending.landmarks.flatMap(({ osm }) => osm).length);
  assert.equal(new Set(pending.streets).size, pending.streets.length);

  assert.deepEqual(streetDocs.streets, streets.map(([name, description, source]) => ({ name, description, source, verified: false })));
  assert.equal(landmarkLedger.version, 1);
  assert.deepEqual(landmarkLedger.landmarks.map(({ name }) => name), pending.landmarks.map(({ name }) => name));
  assert.ok(landmarkLedger.landmarks.slice(8).every(({ name, access_date }) => access_date === (name === 'Staffanstorps Gästis' ? '2026-12-24' : '2026-12-23')));
  assert.equal(streetLedger.version, 1);
  assert.deepEqual(streetLedger.streets.map(({ name }) => name), pending.streets);
  for (const [index, record] of streetLedger.streets.entries()) {
    assert.equal(record.source_urls.includes(streets[index][2]), true);
    assert.equal(record.selection_source.kind, 'generated-street-index');
    assert.equal(record.selection_source.name, streets[index][0]);
    assert.match(record.license_reuse_status, /^(confirmed|unresolved)$/);
  }

  assert.equal(areaSource.version, 1);
  assert.deepEqual(areaSource.areas.map(({ name }) => name), areas.map(([name]) => name));
  assert.deepEqual(areaSource.areas.slice(0, 4).map(({ name, geometry_source }) => [name, geometry_source.kind, geometry_source.element]), areas.slice(0, 4).map(([name, kind, element]) => [name, kind, element]));
  assert.deepEqual(areaLedger.areas.map(({ name }) => name), pending.areas);
  assert.deepEqual(Object.keys(about.areas), pending.areas);
  assert.match(about.areas.Sockerstan.text, /blandstad|blandad stadsdel/);
  assert.match(areaSource.areas.find(({ name }) => name === 'Sockerstan').editorial_decision, /plan-?program/i);
  assert.equal(about.areas['Nevishögs kyrkby'].text.includes('Nevishögs kyrkby'), true);
  assert.equal(Object.hasOwn(about.areas, 'Nevishög'), false);
  const sourceHash = createHash('sha256').update(areaSourceBytes).digest('hex');
  for (const [index, record] of areaLedger.areas.entries()) {
    const source = areaSource.areas[index];
    assert.equal(record.geometry_source.document_sha256, sourceHash);
    assert.equal(record.geometry_source.name, source.name);
    assert.equal(record.geometry_source.geometry_sha256, source.geometry_sha256);
    assert.equal(record.license_reuse_status, 'confirmed');
    assert.equal(about.areas[source.name].verified, false);
    const evidenceFile = source.geometry_source.evidence_file ?? source.geometry_source.snapshot_file;
    assert.equal(existsSync(join(root, 'cities/staffanstorp', evidenceFile)), true);
  }
  for (const [index, [name, kind, layerId, featureId, snapshotFile, snapshotSha256]] of areas.slice(4).entries()) {
    const source = areaSource.areas[index + 4];
    assert.equal(source.name, name);
    assert.equal(source.geometry_source.kind, kind);
    assert.equal(source.geometry_source.authority, 'Staffanstorps kommun');
    assert.equal(source.geometry_source.layer_id, layerId);
    assert.equal(source.geometry_source.feature_id, featureId);
    assert.equal(source.geometry_source.snapshot_file, snapshotFile);
    assert.equal(source.geometry_source.snapshot_sha256, snapshotSha256);
    const snapshotBytes = readFileSync(join(root, 'cities/staffanstorp', snapshotFile));
    assert.equal(createHash('sha256').update(snapshotBytes).digest('hex'), snapshotSha256);
    const snapshot = JSON.parse(snapshotBytes);
    assert.equal(snapshot.features.length, 1);
    assert.equal(snapshot.features[0].id, featureId);
    assert.deepEqual(source.geometry, snapshot.features[0].geometry, `${name} geometry must be byte-derived without coordinate transformation`);
  }
  assert.equal(existsSync(join(root, 'cities/staffanstorp/map/reviewed-area-evidence/osm/way-194486135.json')), false);
  assert.equal(existsSync(join(root, 'cities/staffanstorp/map/reviewed-area-evidence/osm/way-249020907.json')), false);

  assert.deepEqual(readJson('cities/staffanstorp/learn/core.json'), { core: { areas: [], streets: [], bridges: [], landmarks: [] } });
  assert.deepEqual(readJson('cities/staffanstorp/places/places.json'), { places: [] });
  assert.equal(readJson('cities/staffanstorp/city.json').features.handmadeDays, false);
  assert.equal(readJson('cities/released.json').includes('staffanstorp'), false);
  assert.equal(existsSync(join(root, 'cities/staffanstorp/wrangler.jsonc')), false);
  const serialized = JSON.stringify({ pending, about, areaSource, areaLedger, streetDocs, landmarkLedger, streetLedger });
  for (const excluded of ['Skolvägen', 'Hjärup', 'Trubadurbyn', '"name":"Skolgatan"']) assert.equal(serialized.includes(excluded), false, excluded);
});

test('Staffanstorp reviewed areas are accepted by the production builder', () => {
  const cityRoot = mkdtempSync(join(tmpdir(), 'staffanstorp-reviewed-areas-'));
  try {
    cpSync(join(root, 'cities/staffanstorp'), join(cityRoot, 'cities/staffanstorp'), { recursive: true });
    const result = spawnSync(process.execPath, [join(root, 'scripts/build-reviewed-areas.mjs'), '--city', 'staffanstorp', '--city-root', cityRoot], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const districts = JSON.parse(readFileSync(join(cityRoot, 'build/staffanstorp/data/districts.geojson'), 'utf8'));
    assert.deepEqual(districts.features.map(({ properties }) => properties.name), areas.map(([name]) => name));
  } finally {
    rmSync(cityRoot, { recursive: true, force: true });
  }
});
