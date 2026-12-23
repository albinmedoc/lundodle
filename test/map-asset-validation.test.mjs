import assert from 'node:assert/strict';
import test from 'node:test';
import { validateDevAsset } from '../scripts/lib/map-asset-validation.mts';

const bytes = (value) => Buffer.from(JSON.stringify(value));
const emptyDistricts = bytes({ type: 'FeatureCollection', features: [] });
const emptyStreets = bytes([]);
const emptyShapes = bytes({ shapes: {}, streets: {} });

test('development assets remain non-empty by default', () => {
  assert.throws(() => validateDevAsset('build/staffanstorp/data/districts.geojson', emptyDistricts), /non-empty FeatureCollection/);
  assert.throws(() => validateDevAsset('.cache/staffanstorp/streets.json', emptyStreets), /non-empty array/);
  assert.throws(() => validateDevAsset('.cache/staffanstorp/shapes.json', emptyShapes), /non-empty shapes/);
});

test('unreleased landmark-only preview validation accepts only valid empty geography assets', () => {
  assert.doesNotThrow(() => validateDevAsset('build/staffanstorp/data/districts.geojson', emptyDistricts, { allowEmpty: true }));
  assert.doesNotThrow(() => validateDevAsset('.cache/staffanstorp/streets.json', emptyStreets, { allowEmpty: true }));
  assert.doesNotThrow(() => validateDevAsset('.cache/staffanstorp/shapes.json', emptyShapes, { allowEmpty: true }));
  assert.throws(
    () => validateDevAsset('build/staffanstorp/data/districts.geojson', bytes({ type: 'NotAFeatureCollection', features: [] }), { allowEmpty: true }),
    /FeatureCollection/,
  );
  assert.throws(
    () => validateDevAsset('build/staffanstorp/data/districts.geojson', bytes({ type: 'FeatureCollection', features: '' }), { allowEmpty: true }),
    /FeatureCollection/,
  );
  assert.throws(
    () => validateDevAsset('.cache/staffanstorp/streets.json', bytes({ length: 0 }), { allowEmpty: true }),
    /array/,
  );
});
