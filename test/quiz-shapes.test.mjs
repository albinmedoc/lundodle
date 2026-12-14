import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapeOr } from '../scripts/lib/quiz/shapes.mts';
import { placeItems } from '../scripts/lib/quiz/places.mts';

const outer = [[13.18, 55.70], [13.19, 55.70], [13.19, 55.71], [13.18, 55.71], [13.18, 55.70]];
const hole = [[13.184, 55.704], [13.186, 55.704], [13.186, 55.706], [13.184, 55.706], [13.184, 55.704]];
const geometry = { type: 'MultiPolygon', coordinates: [[outer, hole], [outer, hole]] };

test('an outline-only place keeps each polygon outer ring without mutating source geometry', () => {
  const shapes = { 'place:Bantorget': structuredClone(geometry) };
  const result = shapeOr(shapes, 'place', 'Bantorget', [13.185, 55.705], true);
  assert.deepEqual(result, { type: 'MultiPolygon', coordinates: [[outer], [outer]] });
  assert.deepEqual(shapes['place:Bantorget'], geometry);
  assert.deepEqual(shapeOr(shapes, 'place', 'Bantorget', [13.185, 55.705]), geometry);
});

test('place items apply outline-only geometry only when the city record requests it', () => {
  const entry = { name: 'Bantorget', category: 'torg', osm: ['relation/2531627'], lat: 55.705, lon: 13.185, outlineOnly: true };
  const world = {
    shapes: { 'place:Bantorget': structuredClone(geometry) },
    districtByName: new Map(),
    regions: [],
    everything: true,
    fail(problem) { throw new Error(problem); },
  };
  const { landmarks } = placeItems({ places: [entry] }, { landmarks: [] }, world);
  assert.deepEqual(landmarks[0].geometry, { type: 'MultiPolygon', coordinates: [[outer], [outer]] });
});

test('outline-only place input is boolean and requires polygonal source geometry', () => {
  const base = { name: 'Bantorget', category: 'torg', osm: ['relation/2531627'], lat: 55.705, lon: 13.185 };
  const makeWorld = (shape) => ({
    shapes: shape ? { 'place:Bantorget': shape } : {},
    districtByName: new Map(),
    regions: [],
    everything: true,
    fail(problem) { throw new Error(problem); },
  });
  assert.throws(() => placeItems({ places: [{ ...base, outlineOnly: 'yes' }] }, { landmarks: [] }, makeWorld(geometry)), /outlineOnly must be boolean/);
  assert.throws(() => placeItems({ places: [{ ...base, outlineOnly: true }] }, { landmarks: [] }, makeWorld(null)), /outlineOnly requires polygonal geometry/);
  assert.throws(() => placeItems({ places: [{ ...base, outlineOnly: true, branches: [{ lat: 55.705, lon: 13.185 }] }] }, { landmarks: [] }, makeWorld(geometry)), /outlineOnly requires cached polygonal geometry/);
  const districtWorld = { ...makeWorld(geometry), districtByName: new Map([['Centrum', { name: 'Centrum', geometry }]]) };
  assert.throws(() => placeItems({ places: [{ ...base, outlineOnly: true, district: 'Centrum' }] }, { landmarks: [] }, districtWorld), /outlineOnly requires cached polygonal geometry/);
});
