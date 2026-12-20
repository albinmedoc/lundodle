import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const ROOT = new URL('../', import.meta.url);
const load = async (path) => JSON.parse(await readFile(new URL(path, ROOT), 'utf8'));

const expectedNames = [
  'Autostradan',
  'Dalbyvägen',
  'Norra Ringen',
  'Fjelievägen',
  'Getingevägen',
  'Kung Oskars väg',
  'Kävlingevägen',
  'Malmövägen',
  'Odarslövsvägen',
  'Ruben Rausings gata',
  'Sandbyvägen',
  'Solbjersvägen',
  'Solvägen',
  'Spelmansvägen',
  'Svenshögsvägen',
  'Södra vägen',
  'Tornavägen',
  'Tunavägen',
  'Västra Ringen',
  'Bangatan',
  'Bankgatan',
  'Biskopsgatan',
  'Brunnsgatan',
  'Ideongatan',
  'Klostergårdsvägen',
  'Linerovägen',
  'Magistratsvägen',
  'Nöbbelövsvägen',
  'Scheelevägen',
  'Södra Esplanaden',
  'Trollebergsvägen',
  'Öresundsvägen',
  'Östra Vallgatan',
  'Allhelgona kyrkogata',
  'Gyllenkroks allé',
  'Sölvegatan',
  'Stora Råby byaväg',
  'Stora Södergatan',
  'Lilla Fiskaregatan',
  'Bredgatan',
  'Kyrkogatan',
  'Sankt Petri kyrkogata',
  'Klostergatan',
  'Kiliansgatan',
  'Skomakaregatan',
  'Stora Algatan',
  'Tomegapsgatan',
  'Adelgatan',
  'Hjortgatan',
  'Winstrupsgatan',
  'Sankt Annegatan',
  'Lilla Algatan',
  'Paradisgatan',
  'Sandgatan',
  'Arkivgatan',
  'Östra Mårtensgatan',
  'Västra Mårtensgatan',
  'Stora Tvärgatan',
  'Lilla Tvärgatan',
  'Prennegatan',
  'Råbygatan',
  'Sankt Laurentiigatan',
  'Botulfsgatan',
  'Bytaregatan',
  'Stora Gråbrödersgatan',
  'Lilla Gråbrödersgatan',
  'Kattesund',
  'Drottensgatan',
  'Nygatan',
  'Stålbrogatan',
  'Lilla Södergatan',
  'Stora Tomegatan',
];

const excludedNames = [
  'Ringvägen',
  'Norra Gränsvägen',
  'Spolegatan',
  'Grönegatan',
  'Professorsgatan',
  'Finngatan',
  'Vegagatan',
  'Norra Vallgatan',
];

function matchingStrings(value, path = '') {
  if (typeof value === 'string') {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes('malmo') ? [[path, value]] : [];
  }
  if (Array.isArray(value)) return value.flatMap((entry, index) => matchingStrings(entry, `${path}[${index}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, entry]) => matchingStrings(entry, path ? `${path}.${key}` : key));
  }
  return [];
}

test('Lund keeps the curated 72-street batch in core and verified', async () => {
  const [pending, canonical, provenance, core, released] = await Promise.all([
    load('cities/lund/learn/pending.json'),
    load('cities/lund/learn/streets.json'),
    load('cities/lund/editorial/street-review.json'),
    load('cities/lund/learn/core.json'),
    load('cities/released.json'),
  ]);

  assert.deepEqual(pending.streets, []);
  assert.deepEqual(core.core.streets, expectedNames);
  assert.deepEqual(canonical.streets.map(({ name }) => name), expectedNames);
  assert.deepEqual(provenance.streets.map(({ name }) => name), expectedNames);
  assert.equal(new Set(expectedNames).size, 72);
  assert.equal(provenance.version, 1);

  for (const [index, record] of canonical.streets.entries()) {
    assert.deepEqual(Object.keys(record).sort(), ['description', 'name', 'source', 'verified']);
    assert.equal(record.verified, true, `${record.name} must remain verified`);
    assert.ok(record.description.length >= 35, `${record.name} needs a substantive description`);
    assert.match(record.source, /^https:\/\//);

    const proof = provenance.streets[index];
    assert.deepEqual(Object.keys(proof).sort(), [
      'access_date',
      'attribution',
      'editorial_decision',
      'license_reuse_basis',
      'license_reuse_status',
      'name',
      'selection_source',
      'source_urls',
    ]);
    assert.equal(proof.access_date, '2026-12-17');
    assert.equal(proof.license_reuse_status, 'confirmed');
    assert.ok(proof.source_urls.includes(record.source));
    assert.deepEqual(Object.keys(proof.selection_source).sort(), ['kind', 'name', 'point', 'rank']);
    assert.equal(proof.selection_source.kind, 'generated-street-index');
    assert.equal(proof.selection_source.name, record.name);
    assert.equal(proof.selection_source.point.length, 2);
    assert.ok(Number.isInteger(proof.selection_source.rank));
    assert.deepEqual(proof.attribution, {
      text: '© OpenStreetMap contributors',
      license: 'ODbL 1.0',
      url: 'https://www.openstreetmap.org/copyright',
      placement: 'map and review interface',
    });
  }

  for (const name of excludedNames) {
    assert.ok(!pending.streets.includes(name), `${name} must remain excluded`);
    assert.ok(!canonical.streets.some((record) => record.name === name), `${name} canonical record must remain excluded`);
    assert.ok(!provenance.streets.some((record) => record.name === name), `${name} provenance record must remain excluded`);
  }

  assert.deepEqual(
    [
      ...matchingStrings(pending, 'pending'),
      ...matchingStrings(canonical, 'canonical'),
      ...matchingStrings(provenance, 'provenance'),
    ],
    [
      ['canonical.streets[7].name', 'Malmövägen'],
      ['canonical.streets[7].description', 'Malmövägen är en av Lunds södra infarter och går genom stadens södra delar mot trafikplats Lund Södra.'],
      ['provenance.streets[7].name', 'Malmövägen'],
      ['provenance.streets[7].selection_source.name', 'Malmövägen'],
    ],
  );

  assert.equal(core.core.areas.length, 25);
  assert.deepEqual(core.core.streets, expectedNames);
  assert.deepEqual(core.core.bridges, []);
  assert.equal(core.core.landmarks.length, 49);
  assert.deepEqual(released, ['malmo', 'lund']);
});
