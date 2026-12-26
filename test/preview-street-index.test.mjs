import test from "node:test";
import assert from "node:assert/strict";
import { previewStreetIndex } from "../scripts/lib/preview-street-index.mts";

const bounds = { west: 13.18, south: 55.62, east: 13.24, north: 55.66 };
const feature = (name, highway, coordinates) => ({
  type: "Feature",
  properties: { name, highway },
  geometry: { type: "LineString", coordinates }
});

test("previewStreetIndex builds ranked named street clusters inside the city bbox", () => {
  const result = previewStreetIndex([
    feature("Bostadsgatan", "residential", [[13.19, 55.63], [13.20, 55.64]]),
    feature("Huvudgatan", "primary", [[13.20, 55.64], [13.22, 55.65]]),
    feature("Huvudgatan", "residential", [[13.22, 55.65], [13.23, 55.65]]),
    feature("Utanför", "secondary", [[13.30, 55.70], [13.31, 55.71]])
  ], bounds);

  assert.deepEqual(result.map(({ name, rank }) => ({ name, rank })), [
    { name: "Huvudgatan", rank: 2 },
    { name: "Bostadsgatan", rank: 5 }
  ]);
  for (const { point } of result) {
    assert.ok(point[0] >= bounds.west && point[0] <= bounds.east);
    assert.ok(point[1] >= bounds.south && point[1] <= bounds.north);
  }
});

test("previewStreetIndex keeps boundary-crossing representative points inside the city bbox", () => {
  const result = previewStreetIndex([
    feature("Gränsgatan", "secondary", [[10, 50], [13.2, 55.64]])
  ], bounds);

  assert.equal(result.length, 1);
  assert.equal(result[0].name, "Gränsgatan");
  assert.equal(result[0].rank, 3);
  assert.ok(result[0].point[0] >= bounds.west && result[0].point[0] <= bounds.east);
  assert.ok(result[0].point[1] >= bounds.south && result[0].point[1] <= bounds.north);
});

test("previewStreetIndex keeps ways whose coordinate-array midpoint is outside the bbox", () => {
  const result = previewStreetIndex([
    feature("Långgatan", "secondary", [[13.10, 55.60], [13.12, 55.61], [13.14, 55.615], [13.19, 55.63], [13.20, 55.64]])
  ], bounds);

  assert.deepEqual(result, [{ name: "Långgatan", point: [13.19, 55.63], rank: 3 }]);
});

test("previewStreetIndex keeps a segment that crosses the bbox without an interior vertex", () => {
  const result = previewStreetIndex([
    feature("Korsar", "secondary", [[13.10, 55.64], [13.30, 55.64]])
  ], bounds);

  assert.equal(result.length, 1);
  assert.equal(result[0].name, "Korsar");
  assert.equal(result[0].rank, 3);
  assert.ok(result[0].point[0] >= bounds.west && result[0].point[0] <= bounds.east);
  assert.ok(result[0].point[1] >= bounds.south && result[0].point[1] <= bounds.north);
});

test("previewStreetIndex rejects unusable and fully outside features", () => {
  assert.deepEqual(previewStreetIndex([
    feature("Byggväg", "construction", [[13.20, 55.64], [13.21, 55.64]]),
    feature("", "residential", [[13.20, 55.64], [13.21, 55.64]]),
    { type: "Feature", properties: { name: "Punkt", highway: "residential" }, geometry: { type: "Point", coordinates: [13.20, 55.64] } },
    feature("Utanför", "secondary", [[13.30, 55.70], [13.31, 55.71]])
  ], bounds), []);
});
