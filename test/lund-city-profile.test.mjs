import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertCityCoreContent, cityContext } from '../scripts/lib/city.mts';

const identity = {
  id: 'lund',
  productName: 'Lundodle',
  cityName: 'Lund',
  domain: 'lundodle.example',
  repository: 'albinmedoc/lundodle',
  storageNamespace: 'lundodle',
  locale: 'sv-SE',
  seedNamespace: 'lund',
  ogImageAlt: 'Stiliserat vitt torn mot mörkröd bakgrund',
  dates: { epoch: '2027-01-01', launch: '2027-01-15', spaced: '2027-01-26' },
  map: { minZoom: 6, maxZoom: 16, builderCenter: [13.2, 55.71] },
  features: { handmadeDays: false },
};

const firstBatchLandmarkNames = [
  'Lunds domkyrka',
  'Stortorget',
  'Clemenstorget',
  'Bantorget',
  'Lundagård',
  'Stadsparken',
  'Botaniska trädgården',
  'Kulturen',
  'Historiska museet',
  'Skissernas Museum',
  'Lund centralstation',
  'AF-borgen',
  'Universitetshuset',
  'Mejeriet',
  'Vattenhallen Science Center',
  'Livets museum',
  'Lunds stadsbibliotek',
  'Lunds konsthall',
  'Lunds Allhelgonakyrka',
  'Klosterkyrkan',
  'Universitetsbiblioteket',
  'Högevallsbadet',
  'Katedralskolan',
  'Rådhuset',
  'Lunds stadsteater',
];

const firstBatchLandmarkDescriptions = {
  'Lunds domkyrka': 'Katedralen har anor från 1100-talet och rymmer bland annat ett astronomiskt ur och den sägenomspunne jätten Finn.',
  Stortorget: 'Lunds stadsbild växte under 1000-talet fram kring stråket mellan Stora Södergatan och Stortorget, där torget senare blev centrum för både handel och förvaltning.',
  Clemenstorget: 'Torget växte fram nordväst om den tidigare stadsvallen under 1890-talet. Stenläggningen tillkom 1913, medan dagens karaktär med plataner har rötter i 1940-talet.',
  Bantorget: 'Järnvägen öppnade 1856. Några år senare anlades torget med träd. Grand Hotel från 1899 präglar bebyggelsen.',
  Lundagård: 'Kunglig makt präglade länge området. Som park blev det tillgängligt först efter att murarna tagits bort.',
  Stadsparken: 'Parken samlar lekplats, utegym, skejtpark och parkour kring den medeltida stadsvallen.',
  'Botaniska trädgården': 'En universitetsanknuten trädgård med växthus, utomhusväxter samt verksamhet för utbildning och forskning.',
  Kulturen: 'Historiska byggnader möter utställningar och aktiviteter för flera åldrar på detta kulturhistoriska museum, som har tagit emot besökare sedan 1892.',
  'Historiska museet': 'Samlingarna omfattar kyrklig konst, mynt och arkeologiska fynd. Museets historia sträcker sig tillbaka till 1700-talet.',
  'Skissernas Museum': 'Museet visar skisser och andra förarbeten som hör till skapandet av offentlig konst.',
  'Lund centralstation': 'Stationen har haft tågtrafik sedan 1856 och bytesmöjligheter till både stadsbussar och regionbussar.',
  'AF-borgen': 'Sedan 1851 har huset varit studenternas mötesplats för bland annat spex, konserter, baler och fester.',
  Universitetshuset: 'Huvudbyggnaden invigdes 1882 och ritades av Helgo Zettervall.',
  Mejeriet: 'En kulturscen för konserter, ståuppkomik och bio som också driver musikskola.',
  'Vattenhallen Science Center': 'Här möter besökare vetenskap genom interaktiva upplevelser, utställningar, shower och planetarievisningar.',
  'Livets museum': 'Det medicinhistoriska museet berättar om kroppens funktioner. Lokalen är 130 meter lång och 3 meter bred.',
  'Lunds stadsbibliotek': 'Lundasamlingen dokumenterar stadens historia med bland annat böcker, fotografier och tidningsklipp.',
  'Lunds konsthall': 'Konsthallen vid Mårtenstorget visar utställningar och arbetar med både offentlig konst och visningar.',
  'Lunds Allhelgonakyrka': 'Det 72 meter höga tornet reser sig över röda och svarta tegelband samt djurformade vattenkastare.',
  Klosterkyrkan: 'Kyrkan nära centralstationen används för gudstjänster och konserter. På kyrkogården finns en vandring för meditation.',
  Universitetsbiblioteket: 'Universitetsbiblioteket är en gemensam resurs för universitetet och ansvarar för att bevara och tillgängliggöra flera slags samlingar.',
  Högevallsbadet: 'Badanläggningen har äventyrsbad, hopptorn, en 50-metersbassäng och två undervisningsbassänger.',
  Katedralskolan: 'Gymnasiet erbjuder ekonomiprogram, naturvetenskapsprogram, samhällsvetenskapsprogram, IB och spetsutbildning i historia.',
  Rådhuset: 'Rådhuset togs i bruk 1837 och har senare använts av hotell, polis och brandkår. Byggnadsminne blev det 1973.',
  'Lunds stadsteater': 'Stadsteatern tar emot lokala och internationella gästproduktioner inom ett brett scenkonstutbud.',
};

const reviewedDescriptionDecision = 'original Swedish description independently fact-checked and reviewed; ready for later promotion review';
const revisedDescriptionDecision = 'description revised after manual rejection; pending fresh preview and evidence review';
const outlineGeometryDecision = 'OSM relation retained; generated quiz geometry uses explicit outer-ring projection after manual rejection; pending fresh preview and evidence review';

const secondBatchLandmarkNames = [
  'Stadshallen',
  'Palaestra et Odeum',
  'Gamla Kirurgen',
  'Kungshuset',
  'MAX IV',
  'Polhemskolan',
  'Spyken',
  'Gymnasieskolan Vipan',
  'Sparbanken Skåne Arena',
  'Stenkrossen',
  'Helgeandskyrkan',
  'Sankt Hans kyrka',
  'Sankt Knuts kyrka',
  'Norra Nöbbelövs kyrka',
  'Stora Råby kyrka',
  'Tunaparken',
  'Monumentparken',
  'Nobelparken',
  'Kunskapsparken',
  'Sankt Jörgens park',
  'Eoshallen',
  'Kårhuset',
  'Forum Medicum',
  'Juridicum',
];

const secondBatchLandmarkDescriptions = {
  Stadshallen: 'Stadshallen invigdes 1968 efter att Klas Anshelm vunnit arkitekttävlingen med förslaget Lunda Torg. Den triangulära formen gav entrén ett soligt läge.',
  'Palaestra et Odeum': 'Byggnaden uppfördes 1883 efter Helgo Zettervalls ritningar. Ursprungligen rymde den gymnastiksal och konsertsal.',
  'Gamla Kirurgen': 'Huset tillkom under 1860-talet. Det tjänade först universitetssjukhuset och blev utbildningslokaler på 1980-talet.',
  Kungshuset: 'Kungligt residens från 1500-talet som under 1600-talet blev universitetets första huvudbyggnad.',
  'MAX IV': 'MAX IV är ett nationellt synkrotronlaboratorium där intensivt röntgenljus används för forskning om material och livsvetenskap.',
  Polhemskolan: 'Skolan har funnits sedan 1862, flyttade till Trollebergsvägen 1961 och fick namnet Polhemskolan 1966.',
  Spyken: 'Skolan startade 1848 som Realskolan i Lund och fick 1986 det officiella namnet Gymnasieskolan Spyken.',
  'Gymnasieskolan Vipan': 'Skolan startade 1988, blev en egen skolenhet 1989 och fick namnet Gymnasieskolan Vipan den 1 juli 2006.',
  'Sparbanken Skåne Arena': 'Arenan öppnade 2008.',
  Stenkrossen: 'Området var industriellt under 1900-talets första hälft. Senare rymde byggnaderna gatukontorets fordonsservice, följt av skolverksamheten Spyken Södra.',
  Helgeandskyrkan: 'Kyrkan invigdes 1968 för stadsdelen Klostergården. Funkisarkitekturen utfördes med tegel från Höganäs.',
  'Sankt Hans kyrka': 'På Norra Fäladen finns kyrkan intill Fäladstorget och kännetecknas av ett leende kors.',
  'Sankt Knuts kyrka': 'Kyrkan togs i bruk 1973. Den ritades av Sten Samuelson Arkitektkontor och kännetecknas av ett 13 meter högt tak.',
  'Norra Nöbbelövs kyrka': 'Den nuvarande nygotiska kyrkan invigdes 1901 och ritades av arkitektfirman Lundwall & Boklund.',
  'Stora Råby kyrka': 'De äldsta delarna härrör från 1200-talet. Kyrkan står i en oskiftad by som är känd sedan 1100-talet.',
  Tunaparken: 'Tunaparken har sitt ursprung i Tuna slott från 1868. Slottet revs 1948, parken blev allmän 1955 och de slingrande gångarna minner om 1800-talets romantiska park.',
  Monumentparken: 'Parken rymmer bronsåldershögen Lerbäckshög och en obelisk över den dansk-svenska striden 1676. Cementmonumentet ersattes senare av en granitkopia.',
  Nobelparken: 'Nobelparkens ovala form omger en svagt skålad gräsyta som samlar upp dagvatten från Brunnshög.',
  Kunskapsparken: 'Kunskapsparken omfattar 21 hektar. Parkens vattensystem med två bäckar och två dammar hanterar dagvatten från Brunnshög.',
  'Sankt Jörgens park': 'Parken började anläggas som beredskapsarbete på 1940-talet. Åren 1948–49 införlivades lämningar efter Sankt Jörgens hospital.',
  Eoshallen: 'Dubbelhallen byggdes för basket och invigdes 1989.',
  Kårhuset: 'Efter teknologernas insamling tog bygget fart, och Kårhuset invigdes i maj 1994.',
  'Forum Medicum': 'Forum Medicum stod klart för inflyttning 2023. De tre huskropparna ansluter till det äldre BMC-komplexet.',
  Juridicum: 'Juridiska fakulteten har sedan 1990-talet funnits i Kungliga Telegrafverkets tegelbyggnad från 1915.',
};

const landmarkNames = [...firstBatchLandmarkNames, ...secondBatchLandmarkNames];

const firstBatchRepairedIdentitySourceUrls = {
  Bantorget: 'https://bevaringsprogram.lund.se/wiki/Mellan_Stortorget_och_Bantorget',
  Clemenstorget: 'https://lund.se/download/18.5bab3b6419b3567c2641961e/1766985364408/BN-Ramprogram-Lund-C.pdf',
  Stortorget: 'https://bevaringsprogram.lund.se/wiki/Stora_S%C3%B6dergatan',
  Stadsparken: 'https://lund.se/uppleva-och-gora/natur-lekplatser-och-parker/parker/stadsparken',
  'Lunds stadsbibliotek': 'https://folkbiblioteken.lund.se/sv_SE/-/lunds-stadsbibliotek',
  'Lunds Allhelgonakyrka': 'https://www.svenskakyrkan.se/lund/allhelgona/byggnaden',
  Klosterkyrkan: 'https://www.svenskakyrkan.se/lund/sanktpeterskloster/klosterkyrkan',
  Universitetsbiblioteket: 'https://www.ub.lu.se/om-universitetsbiblioteket/organisation/styrdokument/uppdrag',
  Högevallsbadet: 'https://lund.se/hogevall',
  Rådhuset: 'https://lund.se/stadsutveckling-och-trafik/byggprojekt/ovriga-byggprojekt/2026-03-16-radhuset-far-ett-ansiktslyft',
  'Lunds stadsteater': 'https://lund.se/uppleva-och-gora/kultur/lunds-stadsteater',
};

const secondBatchIdentitySourceUrls = {
  Stadshallen: 'https://lund.se/uppleva-och-gora/kultur/stadshallen/om-stadshallen',
  'Palaestra et Odeum': 'https://www.odeum.lu.se/en/about-odeum/facilities',
  'Gamla Kirurgen': 'https://www.sam.lu.se/node/3808',
  Kungshuset: 'https://www.sfv.se/vara-fastigheter/sverige/skane-lan/lundagard-och-kungshuset',
  'MAX IV': 'https://www.maxiv.lu.se/about-us/',
  Polhemskolan: 'https://lund.se/gymnasiewebbar/polhemskolan/om-polhemskolan/polhemskolans-historia',
  Spyken: 'https://lund.se/gymnasiewebbar/spyken/om-spyken/spyken-en-pigg-175-are',
  'Gymnasieskolan Vipan': 'https://lund.se/gymnasiewebbar/vipan/om-vipan/skolans-historia',
  'Sparbanken Skåne Arena': 'https://lund.se/sparbanken-skane-arena/sparbanken-skane-arena-in-english/about-the-arena',
  Stenkrossen: 'https://lund.se/uppleva-och-gora/kultur/stenkrossen/om-stenkrossen',
  Helgeandskyrkan: 'https://www.svenskakyrkan.se/lund/helgeand/helgeandskyrkan',
  'Sankt Hans kyrka': 'https://www.svenskakyrkan.se/lund/lunds-ostra-stadsforsamling/vara-kyrkor',
  'Sankt Knuts kyrka': 'https://www.svenskakyrkan.se/lund/lunds-ostra-stadsforsamling/sankt-knuts-kyrka',
  'Norra Nöbbelövs kyrka': 'https://www.svenskakyrkan.se/lund/nobbelov/norra-nobbelovs-kyrka',
  'Stora Råby kyrka': 'https://www.svenskakyrkan.se/lund/lunds-ostra-stadsforsamling/vara-kyrkor',
  Tunaparken: 'https://lund.se/uppleva-och-gora/natur-lekplatser-och-parker/parker/tunaparken',
  Monumentparken: 'https://lund.se/uppleva-och-gora/natur-lekplatser-och-parker/parker/monumentparken',
  Nobelparken: 'https://lund.se/uppleva-och-gora/natur-lekplatser-och-parker/parker/nobelparken',
  Kunskapsparken: 'https://lund.se/uppleva-och-gora/natur-lekplatser-och-parker/parker/kunskapsparken',
  'Sankt Jörgens park': 'https://lund.se/uppleva-och-gora/natur-lekplatser-och-parker/parker/sankt-jorgens-park',
  Eoshallen: 'https://www.eoslund.se/om-eoshallen',
  Kårhuset: 'https://www.lth.se/article/kaarhuset-firar-25-aar-med-nya-visioner/',
  'Forum Medicum': 'https://www.akademiskahus.se/campus--fastigheter/vara-byggnader/forum-medicum/',
  Juridicum: 'https://www.jur.lu.se/kontakt/hitta-pa-juridiska-fakulteten',
};

const expectedIdentitySourceUrls = {
  ...firstBatchRepairedIdentitySourceUrls,
  ...secondBatchIdentitySourceUrls,
};

const pendingLandmarkFields = ['category', 'description', 'lat', 'lon', 'name', 'osm', 'source', 'verified'];
const outlineOnlyNames = new Set(['Stortorget', 'Clemenstorget', 'Bantorget']);
const coordinateSourceFields = ['method', 'osm_element_url', 'osm_id', 'provider', 'query_url', 'returned_lat', 'returned_lon'];
const reviewFields = [
  'access_date',
  'attribution_placement',
  'coordinate_source',
  'editorial_decision',
  'identity_source',
  'license_reuse_basis',
  'license_reuse_status',
  'name',
  'odbl_attribution',
  'redistribution_mode',
  'source_urls',
];

const emptySources = {
  'learn/core.json': { core: { areas: [], streets: [], bridges: [], landmarks: [] } },
  'learn/bridges.json': { bridges: [] },
  'learn/days.json': { days: {} },
  'learn/played.json': { days: {} },
  'learn/regions.json': { regions: {} },
  'learn/sources.json': { sources: {}, unlinked: [] },
  'learn/declined.json': { declined: [] },
  'places/places.json': { places: [] },
  'places/longlist.json': { categories: {} },
  'places/discovery-landmarks.json': { landmarks: [] },
};

function filesBelow(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    assert.equal(entry.isSymbolicLink(), false, child);
    return entry.isDirectory() ? filesBelow(child) : [child];
  });
}

function treeSnapshot(path) {
  if (!existsSync(path)) return null;
  const scan = (current) => {
    const stat = lstatSync(current, { bigint: true });
    if (!stat.isDirectory()) return { type: 'file', mtimeNs: stat.mtimeNs, body: readFileSync(current) };
    return {
      type: 'directory',
      mtimeNs: stat.mtimeNs,
      entries: Object.fromEntries(readdirSync(current).sort().map((name) => [name, scan(join(current, name))])),
    };
  };
  return scan(path);
}

test('Lund has exactly the first and second reviewed landmarks pending while all other city-shell content stays isolated', () => {
  const context = cityContext('lund');
  assert.deepEqual(context.config, identity);
  const cityBbox = JSON.parse(readFileSync(context.cityPath('bbox.json'), 'utf8'));
  assert.deepEqual(cityBbox, {
    name: 'lund',
    description: 'Fastställd cityyta för Lund med marginal runt nuvarande innehåll; används för kartklippning och innehållsvalidering.',
    bbox: { west: 13.15, south: 55.675, east: 13.265, north: 55.745 },
  });
  assert.deepEqual(JSON.parse(readFileSync('cities/released.json', 'utf8')), ['malmo']);
  assert.equal(existsSync(context.cityPath('wrangler.jsonc')), false);
  assert.equal(lstatSync(context.cityPath('learn')).isDirectory(), true);
  assert.equal(lstatSync(context.cityPath('places')).isDirectory(), true);
  const lundBrand = JSON.parse(readFileSync(context.cityPath('assets/brand.json'), 'utf8'));
  assert.deepEqual(lundBrand, {
    version: 1,
    canvas: { size: 24, cornerRadius: 5 },
    colors: { background: '#6f1d2c', light: '#ffffff', shade: '#e8c7ce' },
    tower: { floors: 5, top: 4, bottom: 20, gap: 0.65, centerX: 10.8, twist: 0.18, twistOffset: 0.08, halfWidth: 2.4, taper: 0.7, mastOffset: 3, mastTopOffset: 0.5, strokeWidth: 0.5 },
    render: { maskableScale: 0.78, ogScale: 0.82 },
  });
  const malmoBrand = JSON.parse(readFileSync('cities/malmo/assets/brand.json', 'utf8'));
  assert.notDeepEqual(lundBrand, malmoBrand);
  assert.notEqual(lundBrand.colors.background, malmoBrand.colors.background);
  for (const [relative, expected] of Object.entries(emptySources)) {
    assert.deepEqual(JSON.parse(readFileSync(context.cityPath(relative), 'utf8')), expected, relative);
  }

  const pending = JSON.parse(readFileSync(context.cityPath('learn/pending.json'), 'utf8'));
  for (const landmark of pending.landmarks) {
    assert.ok(landmark.lon >= cityBbox.bbox.west && landmark.lon <= cityBbox.bbox.east, `${landmark.name} longitude`);
    assert.ok(landmark.lat >= cityBbox.bbox.south && landmark.lat <= cityBbox.bbox.north, `${landmark.name} latitude`);
  }
  assert.deepEqual(Object.keys(pending).sort(), ['areas', 'bridges', 'landmarks', 'streets']);
  assert.equal(pending.areas.length, 25);
  for (const name of ['Gunnesbo', 'Norränga', 'Pilsåker', 'Stångby', 'Vallkärra']) assert.equal(pending.areas.includes(name), false, name);
  assert.equal(pending.streets.length, 72);
  assert.deepEqual(pending.bridges, []);
  assert.equal(pending.landmarks.length, 49);
  assert.equal(pending.landmarks.some(({ name }) => name === 'Domkyrkoforum'), false);
  assert.deepEqual(pending.landmarks.map(({ name }) => name), landmarkNames);
  assert.deepEqual(Object.keys(firstBatchLandmarkDescriptions), firstBatchLandmarkNames);
  assert.deepEqual(Object.keys(secondBatchLandmarkDescriptions), secondBatchLandmarkNames);
  assert.deepEqual(
    pending.landmarks.map(({ name, description }) => [name, description]),
    Object.entries({ ...firstBatchLandmarkDescriptions, ...secondBatchLandmarkDescriptions }),
  );
  for (const landmark of pending.landmarks) {
    const expectsOutline = outlineOnlyNames.has(landmark.name);
    const expectedFields = expectsOutline ? [...pendingLandmarkFields, 'outlineOnly'].sort() : pendingLandmarkFields;
    assert.deepEqual(Object.keys(landmark).sort(), expectedFields, landmark.name);
    assert.equal(landmark.outlineOnly, expectsOutline ? true : undefined, landmark.name);
    assert.equal(landmark.verified, false, landmark.name);
  }
  assert.deepEqual(
    Object.fromEntries(
      pending.landmarks
        .filter(({ name }) => ['Stortorget', 'Clemenstorget'].includes(name))
        .map(({ name, osm }) => [name, osm]),
    ),
    {
      Stortorget: ['relation/2531171'],
      Clemenstorget: ['relation/1858421'],
    },
  );

  const streetEvidenceRelative = 'editorial/street-review-evidence/2026-12-17-batch-1-72.json';
  const identityFiles = filesBelow(context.cityRoot).filter((file) => ![
    'learn/about.json', 'learn/pending.json', 'learn/streets.json', 'editorial/street-review.json', streetEvidenceRelative,
  ].some((relative) => file === context.cityPath(relative)));
  const text = identityFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.doesNotMatch(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), /malmo/);

  const streetEvidence = JSON.parse(readFileSync(context.cityPath(streetEvidenceRelative), 'utf8'));
  assert.equal(streetEvidence.batch.names[7], 'Malmövägen');
  assert.equal(streetEvidence.decisions[7].name, 'Malmövägen');
  assert.deepEqual(streetEvidence.decisions[7].evidenceRefs.filter(({ name }) => name).map(({ name }) => name), [
    'Malmövägen', 'Malmövägen', 'Malmövägen',
  ]);
  assert.equal(JSON.stringify(streetEvidence).match(/Malmövägen/g)?.length, 5);
  const evidenceWithoutExpectedStreet = JSON.stringify(streetEvidence, (_key, value) => value === 'Malmövägen' ? '' : value);
  assert.doesNotMatch(evidenceWithoutExpectedStreet.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), /malmo/);
});

test('every pending Lund landmark has a durable city-owned provenance review record', () => {
  const context = cityContext('lund');
  const pending = JSON.parse(readFileSync(context.cityPath('learn/pending.json'), 'utf8'));
  const review = JSON.parse(readFileSync(context.cityPath('editorial/landmark-review.json'), 'utf8'));
  assert.deepEqual(Object.keys(review).sort(), ['landmarks', 'version']);
  assert.equal(review.version, 1);
  assert.equal(review.landmarks.length, 49);
  assert.equal(review.landmarks.some(({ name }) => name === 'Domkyrkoforum'), false);
  assert.deepEqual(review.landmarks.map(({ name }) => name), pending.landmarks.map(({ name }) => name));

  const pendingByName = new Map(pending.landmarks.map((landmark) => [landmark.name, landmark]));
  assert.deepEqual(Object.keys(secondBatchIdentitySourceUrls), secondBatchLandmarkNames);
  const expectedDecision = (name) => outlineOnlyNames.has(name) ? outlineGeometryDecision
    : name === 'MAX IV' ? revisedDescriptionDecision
      : reviewedDescriptionDecision;
  for (const [name, expectedUrl] of Object.entries(expectedIdentitySourceUrls)) {
    assert.equal(pendingByName.get(name)?.source, expectedUrl, name);
  }
  for (const record of review.landmarks) {
    const landmark = pendingByName.get(record.name);
    assert.ok(landmark, record.name);
    const isSecondBatch = secondBatchLandmarkNames.includes(record.name);
    assert.deepEqual(Object.keys(record).sort(), reviewFields, record.name);
    assert.ok(record.source_urls.includes(landmark.source), record.name);
    const revised = ['Stortorget', 'Clemenstorget', 'Bantorget', 'MAX IV'].includes(record.name);
    assert.equal(record.access_date, revised ? '2026-12-15' : isSecondBatch ? '2026-12-12' : '2026-12-11', record.name);
    assert.equal(record.identity_source.url, landmark.source, record.name);
    if (record.name in expectedIdentitySourceUrls) {
      assert.equal(record.identity_source.url, expectedIdentitySourceUrls[record.name], record.name);
    }
    assert.match(record.identity_source.use, /current identity(?:\/existence)? reference;.*no source prose copied/, record.name);
    assert.deepEqual(Object.keys(record.coordinate_source).sort(), coordinateSourceFields, record.name);
    assert.equal(record.coordinate_source.osm_id, landmark.osm[0], record.name);
    assert.equal(record.coordinate_source.returned_lat, landmark.lat, record.name);
    assert.equal(record.coordinate_source.returned_lon, landmark.lon, record.name);
    assert.ok(record.source_urls.includes(record.coordinate_source.query_url), record.name);
    assert.ok(record.source_urls.includes(record.coordinate_source.osm_element_url), record.name);
    assert.deepEqual(record.odbl_attribution, {
      text: '© OpenStreetMap contributors',
      license: 'ODbL 1.0',
      url: 'https://www.openstreetmap.org/copyright',
    }, record.name);
    assert.ok(record.source_urls.includes(record.odbl_attribution.url), record.name);
    assert.equal(record.license_reuse_status, 'confirmed', record.name);
    assert.ok(record.license_reuse_basis.length > 0, record.name);
    assert.ok(record.redistribution_mode.length > 0, record.name);
    if (outlineOnlyNames.has(record.name)) assert.match(record.redistribution_mode, /outer rings.*interior rings/i);
    assert.ok(record.attribution_placement.length > 0, record.name);
    assert.equal(record.editorial_decision, expectedDecision(record.name), record.name);
  }
});

test('the real Lund build fails before any asset or network work when core content is empty', () => {
  const generated = [resolve('build/lund'), resolve('.cache/lund')];
  const before = generated.map(treeSnapshot);
  const run = spawnSync(process.execPath, [resolve('scripts/build.mjs'), '--city', 'lund'], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.equal(run.stderr.trim(), 'prepare: city lund has no core content; add editorial data before building');
  assert.equal(run.stdout, '');
  assert.doesNotMatch(run.stderr, /unknown city|ENOENT|missing|map|dev-assets|fetch|network|malm[oö]/i);
  assert.deepEqual(generated.map(treeSnapshot), before);
});

test('the core content preflight is generic and reports malformed collections clearly', () => {
  const root = mkdtempSync(join(tmpdir(), 'city-content-preflight-'));
  try {
    mkdirSync(join(root, 'cities'), { recursive: true });
    cpSync(resolve('cities/lund'), join(root, 'cities/alpha'), { recursive: true });
    const cityFile = join(root, 'cities/alpha/city.json');
    const city = JSON.parse(readFileSync(cityFile, 'utf8'));
    writeFileSync(cityFile, JSON.stringify({ ...city, id: 'alpha', domain: 'alpha.example', storageNamespace: 'alphadle', seedNamespace: 'alpha' }));
    const context = cityContext('alpha', root);
    assert.throws(() => assertCityCoreContent(context), /prepare: city alpha has no core content; add editorial data before building/);
    writeFileSync(context.cityPath('learn/core.json'), JSON.stringify({ core: { areas: {}, streets: [], bridges: [], landmarks: [] } }));
    assert.throws(() => assertCityCoreContent(context), /prepare: city alpha learn\/core\.json areas must be an array/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
