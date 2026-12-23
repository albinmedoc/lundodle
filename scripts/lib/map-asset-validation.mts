type JsonObject = Record<string, unknown>;
type Position = [number, number];

function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`invalid ${label}: expected an object`);
  return value as JsonObject;
}

function json(data: Buffer, label: string): unknown {
  try { return JSON.parse(data.toString('utf8')); } catch {
    throw new Error(`invalid ${label}: expected JSON`);
  }
}

function position(value: unknown, label: string): Position {
  if (!Array.isArray(value) || value.length !== 2 || value.some((coordinate) => typeof coordinate !== 'number' || !Number.isFinite(coordinate))) {
    throw new Error(`invalid ${label}: expected a finite coordinate pair`);
  }
  return value as Position;
}

function line(value: unknown, label: string, minimum = 2): Position[] {
  if (!Array.isArray(value) || value.length < minimum) throw new Error(`invalid ${label}: expected at least ${minimum} positions`);
  return value.map((point, index) => position(point, `${label}[${index}]`));
}

function ring(value: unknown, label: string): Position[] {
  const points = line(value, label, 4);
  const first = points[0];
  const last = points.at(-1)!;
  if (first[0] !== last[0] || first[1] !== last[1]) throw new Error(`invalid ${label}: polygon ring is not closed`);
  return points;
}

function geometry(value: unknown, label: string, allowed: Set<string>): void {
  const found = object(value, label);
  if (typeof found.type !== 'string' || !allowed.has(found.type)) throw new Error(`invalid ${label}: unsupported geometry type`);
  if (found.type === 'Point') position(found.coordinates, `${label}.coordinates`);
  else if (found.type === 'MultiLineString') {
    if (!Array.isArray(found.coordinates) || !found.coordinates.length) throw new Error(`invalid ${label}.coordinates`);
    found.coordinates.forEach((entry, index) => line(entry, `${label}.coordinates[${index}]`));
  } else if (found.type === 'Polygon') {
    if (!Array.isArray(found.coordinates) || !found.coordinates.length) throw new Error(`invalid ${label}.coordinates`);
    found.coordinates.forEach((entry, index) => ring(entry, `${label}.coordinates[${index}]`));
  } else if (found.type === 'MultiPolygon') {
    if (!Array.isArray(found.coordinates) || !found.coordinates.length) throw new Error(`invalid ${label}.coordinates`);
    found.coordinates.forEach((polygon, polygonIndex) => {
      if (!Array.isArray(polygon) || !polygon.length) throw new Error(`invalid ${label}.coordinates[${polygonIndex}]`);
      polygon.forEach((entry, ringIndex) => ring(entry, `${label}.coordinates[${polygonIndex}][${ringIndex}]`));
    });
  }
}

function validateDistricts(data: Buffer, allowEmpty: boolean): void {
  const collection = object(json(data, 'districts GeoJSON'), 'districts GeoJSON');
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('invalid districts GeoJSON: expected a FeatureCollection');
  if (!collection.features.length && !allowEmpty) throw new Error('invalid districts GeoJSON: expected a non-empty FeatureCollection');
  collection.features.forEach((value, index) => {
    const feature = object(value, `districts feature ${index}`);
    const properties = object(feature.properties, `districts feature ${index} properties`);
    if (feature.type !== 'Feature' || typeof properties.name !== 'string' || !properties.name) throw new Error(`invalid districts feature ${index}`);
    geometry(feature.geometry, `districts feature ${index} geometry`, new Set(['Polygon', 'MultiPolygon']));
  });
}

function validateStreets(data: Buffer, allowEmpty: boolean): void {
  const streets = json(data, 'streets');
  if (!Array.isArray(streets)) throw new Error('invalid streets: expected an array');
  if (!streets.length && !allowEmpty) throw new Error('invalid streets: expected a non-empty array');
  streets.forEach((value, index) => {
    const street = object(value, `streets[${index}]`);
    if (typeof street.name !== 'string' || !street.name) throw new Error(`invalid streets[${index}].name`);
    position(street.point, `streets[${index}].point`);
    if (!Number.isInteger(street.rank) || (street.rank as number) < 1 || (street.rank as number) > 8) throw new Error(`invalid streets[${index}].rank`);
  });
}

function stringRecord(value: unknown, label: string): void {
  const record = object(value, label);
  for (const [key, entry] of Object.entries(record)) {
    if (!key || typeof entry !== 'string' || !entry) throw new Error(`invalid ${label}.${key}`);
  }
}

function validateShapes(data: Buffer, allowEmpty: boolean): void {
  const document = object(json(data, 'shapes'), 'shapes');
  const shapes = object(document.shapes, 'shapes.shapes');
  const streets = document.streets === undefined ? {} : object(document.streets, 'shapes.streets');
  if (!Object.keys(shapes).length && !Object.keys(streets).length && !allowEmpty) throw new Error('invalid shapes: expected non-empty shapes');
  const allowed = new Set(['Point', 'MultiLineString', 'Polygon', 'MultiPolygon']);
  for (const [key, shape] of Object.entries(shapes)) {
    if (!key) throw new Error('invalid shapes.shapes key');
    geometry(shape, `shapes.shapes.${key}`, allowed);
  }
  if (document.streets !== undefined) stringRecord(streets, 'shapes.streets');
}

function validatePmtiles(data: Buffer): void {
  if (data.length < 127 || data.subarray(0, 7).toString() !== 'PMTiles' || data[7] !== 3) throw new Error('invalid PMTiles v3 header');
  const u64 = (offset: number): number => {
    const value = data.readBigUInt64LE(offset);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('invalid PMTiles header offset');
    return Number(value);
  };
  for (const [offsetField, lengthField, label] of [[8, 16, 'root'], [24, 32, 'metadata'], [40, 48, 'leaf'], [56, 64, 'tile data']] as const) {
    const offset = u64(offsetField);
    const length = u64(lengthField);
    if (offset < 127 || length < 0 || offset + length > data.length) throw new Error(`invalid PMTiles ${label} section`);
  }
  if (u64(16) === 0) throw new Error('invalid PMTiles root directory');
  if (![1, 2, 3, 4].includes(data[97]) || ![1, 2, 3, 4].includes(data[98]) || ![1, 2, 3, 4, 5].includes(data[99])) {
    throw new Error('invalid PMTiles compression or tile type');
  }
  if (data[100] > data[101] || data[101] > 24) throw new Error('invalid PMTiles zoom range');
}

export function validateDevAsset(relative: string, data: Buffer, options: { allowEmpty?: boolean } = {}): void {
  const allowEmpty = options.allowEmpty === true;
  if (relative.endsWith('/districts.geojson')) validateDistricts(data, allowEmpty);
  else if (relative.endsWith('/map.pmtiles')) validatePmtiles(data);
  else if (relative.endsWith('/streets.json')) validateStreets(data, allowEmpty);
  else if (relative.endsWith('/shapes.json')) validateShapes(data, allowEmpty);
  else throw new Error(`invalid development asset path: ${relative}`);
}
