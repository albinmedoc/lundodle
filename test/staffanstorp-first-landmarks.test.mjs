import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = new URL('..', import.meta.url).pathname;
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'));

const expected = [
  ['Brågarps kyrka', 'kyrka', 'way/53089477', 55.6457151, 13.2145083, 'Brågarps kyrka ligger i Staffanstorp och uppfördes under 1100-talet.', 'https://www.svenskakyrkan.se/platser/3262-st-staffans-forsamling-bragarps-kyrka'],
  ['Rådhuset', 'byggnad', 'way/53119571', 55.6443268, 13.2086574, 'Staffanstorps kommun har sin besöksadress i Rådhuset på Torget 1.', 'https://staffanstorp.se/kommun-och-politik/kontakt/'],
  ['Bråhögsbadet', 'bad', 'way/53119721', 55.6426781, 13.2076953, 'Bråhögsbadet är Staffanstorps kommunala badanläggning i centrala Staffanstorp.', 'https://staffanstorp.se/uppleva-och-gora/natur-kultur-och-sevart/badet/'],
  ['Staffansvallen', 'idrott', 'way/30074585', 55.6330782, 13.2133829, 'Staffansvallen är ett idrottsområde med fotbollsplaner och friidrottsanläggning.', 'https://staffanstorp.se/uppleva-och-gora/natur-kultur-och-sevart/hallar-och-idrottsanlaggningar/'],
  ['Staffanshallen', 'idrott', 'way/53089545', 55.6349751, 13.215758, 'Staffanshallen är en idrottshall i Staffanstorp med en plan som mäter 20 gånger 40 meter.', 'https://staffanstorp.se/uppleva-och-gora/natur-kultur-och-sevart/hallar-och-idrottsanlaggningar/'],
  ['Balders hage', 'park', 'way/303729158', 55.6431184, 13.2120993, 'Balders hage finns med i Staffanstorps kommuns lista över parker och grönområden.', 'https://staffanstorp.se/trafik-och-resor/park-torg-och-vag/parker/'],
  ['Gullåkra mosse', 'vatten', 'way/37517325', 55.6562178, 13.207692, 'Gullåkra mosse är en våtmark strax norr om Staffanstorp med dokumenterade kulturhistoriska spår.', 'https://staffanstorp.se/uppleva-och-gora/kulturarv/l1-gullakra-mosse/'],
  ['Åstradsgården', 'museum', 'way/53092385', 55.6458191, 13.2158705, 'Åstradsgården är ett hembygdsmuseum nära Brågarps kyrka, och en del av gården används som skolmuseum.', 'https://staffanstorp.se/uppleva-och-gora/sevart/'],
];

const expectedSourceUrls = {
  'Brågarps kyrka': [
    'https://www.svenskakyrkan.se/platser/3262-st-staffans-forsamling-bragarps-kyrka',
    'https://nominatim.openstreetmap.org/search?q=Br%C3%A5garps+kyrka%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/53089477',
    'https://www.openstreetmap.org/copyright',
  ],
  Rådhuset: [
    'https://staffanstorp.se/kommun-och-politik/kontakt/',
    'https://nominatim.openstreetmap.org/search?q=R%C3%A5dhuset%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/53119571',
    'https://www.openstreetmap.org/copyright',
  ],
  Bråhögsbadet: [
    'https://staffanstorp.se/uppleva-och-gora/natur-kultur-och-sevart/badet/',
    'https://nominatim.openstreetmap.org/search?q=Br%C3%A5h%C3%B6gsbadet%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/53119721',
    'https://www.openstreetmap.org/copyright',
  ],
  Staffansvallen: [
    'https://staffanstorp.se/uppleva-och-gora/natur-kultur-och-sevart/hallar-och-idrottsanlaggningar/',
    'https://nominatim.openstreetmap.org/search?q=Staffansvallen%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/30074585',
    'https://www.openstreetmap.org/copyright',
  ],
  Staffanshallen: [
    'https://staffanstorp.se/uppleva-och-gora/natur-kultur-och-sevart/hallar-och-idrottsanlaggningar/',
    'https://nominatim.openstreetmap.org/search?q=Staffanshallen%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/53089545',
    'https://www.openstreetmap.org/copyright',
  ],
  'Balders hage': [
    'https://staffanstorp.se/trafik-och-resor/park-torg-och-vag/parker/',
    'https://nominatim.openstreetmap.org/search?q=Balders+hage%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/303729158',
    'https://www.openstreetmap.org/copyright',
  ],
  'Gullåkra mosse': [
    'https://staffanstorp.se/uppleva-och-gora/kulturarv/l1-gullakra-mosse/',
    'https://nominatim.openstreetmap.org/search?q=Gull%C3%A5kra+mosse%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/37517325',
    'https://www.openstreetmap.org/copyright',
    'https://www.lansstyrelsen.se/skane/besoksmal/kulturmiljoprogram/kulturmiljoprogram-omraden/kulturmiljoprogram-gullakra.html',
  ],
  Åstradsgården: [
    'https://staffanstorp.se/uppleva-och-gora/sevart/',
    'https://nominatim.openstreetmap.org/search?q=%C3%85stradsg%C3%A5rden%2C+Staffanstorp&format=jsonv2&limit=5',
    'https://www.openstreetmap.org/way/53092385',
    'https://www.openstreetmap.org/copyright',
  ],
};

test('Staffanstorp first landmark batch is pending-only and provenance-bound', () => {
  const pending = readJson('cities/staffanstorp/learn/pending.json');
  const ledger = readJson('cities/staffanstorp/editorial/landmark-review.json');
  const core = readJson('cities/staffanstorp/learn/core.json');
  const released = readJson('cities/released.json');

  assert.deepEqual(Object.keys(pending), ['areas', 'streets', 'bridges', 'landmarks']);
  assert.deepEqual(pending.areas, []);
  assert.deepEqual(pending.streets, []);
  assert.deepEqual(pending.bridges, []);
  assert.equal(pending.landmarks.length, expected.length);
  assert.deepEqual(Object.keys(ledger), ['version', 'landmarks']);
  assert.equal(ledger.version, 1);
  assert.equal(ledger.landmarks.length, expected.length);

  for (const [index, [name, category, osm, lat, lon, description, source]] of expected.entries()) {
    assert.deepEqual(pending.landmarks[index], {
      name,
      category,
      osm: [osm],
      lat,
      lon,
      description,
      source,
      verified: false,
    });

    const provenance = ledger.landmarks[index];
    assert.deepEqual(Object.keys(provenance), [
      'name',
      'source_urls',
      'access_date',
      'identity_source',
      'coordinate_source',
      'odbl_attribution',
      'license_reuse_status',
      'license_reuse_basis',
      'redistribution_mode',
      'attribution_placement',
      'editorial_decision',
    ]);
    assert.deepEqual(Object.keys(provenance.identity_source), ['url', 'use']);
    assert.deepEqual(Object.keys(provenance.coordinate_source), [
      'provider',
      'query_url',
      'osm_element_url',
      'osm_id',
      'returned_lat',
      'returned_lon',
      'method',
    ]);
    assert.deepEqual(Object.keys(provenance.odbl_attribution), ['text', 'license', 'url']);
    assert.equal(provenance.name, name);
    assert.equal(provenance.access_date, '2026-12-22');
    assert.equal(provenance.identity_source.url, source);
    assert.equal(provenance.coordinate_source.osm_id, osm);
    assert.equal(provenance.coordinate_source.returned_lat, lat);
    assert.equal(provenance.coordinate_source.returned_lon, lon);
    assert.deepEqual(provenance.source_urls, expectedSourceUrls[name]);
    assert.equal(provenance.license_reuse_status, 'unresolved');
    assert.match(provenance.redistribution_mode, /original structured factual record/);
    assert.match(provenance.attribution_placement, /OpenStreetMap/);
    assert.match(provenance.editorial_decision, /pending/i);
  }

  assert.deepEqual(core, { core: { areas: [], streets: [], bridges: [], landmarks: [] } });
  assert.equal(released.includes('staffanstorp'), false);
});
