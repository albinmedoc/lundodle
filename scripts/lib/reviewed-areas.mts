import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { isDeepStrictEqual } from 'node:util';
import polygonClipping from 'polygon-clipping';
import { orient2d } from 'robust-predicates';
import type { CityContext } from './city.mts';
import { readCityFile, readCityJson } from './city.mts';
import { readCityBbox } from './bbox.mts';

type Position = [number, number];
type Ring = Position[];
type PolygonCoordinates = Ring[];
type Geometry = { type: 'Polygon', coordinates: PolygonCoordinates } | { type: 'MultiPolygon', coordinates: PolygonCoordinates[] };
type Bounds = { west: number, south: number, east: number, north: number };
type Mode = { version: 1, enabled: true, municipal_authorities: string[], evidence_root: string };
type ParseOptions = { mode: Mode, readEvidence(path: string): Buffer };
type Area = { name: string, geometry: Geometry, geometry_sha256: string, identity_sources: any[], geometry_source: any, license_reuse_status: string, license_reuse_basis: string, attribution: any, editorial_decision: string };
export type ReviewedAreas = { version: 1, areas: Area[] };

const MAX_AREAS = 50;
const MAX_RINGS = 256;
const MAX_POSITIONS = 512;
const MAX_COORDINATES = 20_000;
const MAX_EDGES = 20_000;
const AREA = ['name', 'geometry', 'geometry_sha256', 'identity_sources', 'geometry_source', 'license_reuse_status', 'license_reuse_basis', 'attribution', 'editorial_decision'];
const ATTRIBUTION = ['text', 'license', 'url', 'placement'];
const IDENTITY = ['authority', 'url', 'access_date', 'claim'];
const OSM = ['kind', 'element', 'version', 'retrieved_at', 'url', 'evidence_file', 'raw_geometry_sha256', 'transformation'];
const MANUAL = ['kind', 'authority', 'document_title', 'document_url', 'document_file', 'document_sha256', 'retrieved_at', 'pages', 'digitization_method', 'digitized_by'];
const VECTOR = ['kind', 'authority', 'service_name', 'service_url', 'layer_id', 'layer_name', 'feature_id', 'retrieved_at', 'snapshot_file', 'snapshot_sha256'];
const REVIEW = ['name', 'source_urls', 'access_date', 'license_reuse_status', 'license_reuse_basis', 'attribution', 'editorial_decision', 'geometry_source'];
const HASH = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const decoder = new TextDecoder('utf-8', { fatal: true });

function strictJson(input: string | Buffer): unknown {
  let source: string;
  try { source = Buffer.isBuffer(input) ? decoder.decode(input) : input; } catch { throw new Error('invalid UTF-8 in JSON'); }
  if (Buffer.byteLength(source) > 5_000_000) throw new Error('reviewed-area JSON exceeds size limit');
  let index = 0;
  const space = () => { while ([' ', '\t', '\r', '\n'].includes(source[index] ?? '')) index++; };
  const string = (): string => {
    const start = index++;
    while (index < source.length) {
      if (source[index] === '\\') index += 2;
      else if (source[index++] === '"') return JSON.parse(source.slice(start, index));
    }
    throw new Error('invalid JSON string');
  };
  const value = (depth: number): any => {
    if (depth > 100) throw new Error('reviewed-area JSON exceeds depth limit');
    space();
    if (source[index] === '"') return string();
    if (source[index] === '{') return objectValue(depth + 1);
    if (source[index] === '[') return arrayValue(depth + 1);
    const match = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(source.slice(index));
    if (!match) throw new Error(`invalid JSON at byte ${index}`);
    index += match[0].length;
    return JSON.parse(match[0]);
  };
  const objectValue = (depth: number): Record<string, unknown> => {
    index++;
    const out: Record<string, unknown> = {}, keys = new Set<string>();
    space();
    if (source[index] === '}') { index++; return out; }
    while (true) {
      space();
      if (source[index] !== '"') throw new Error(`invalid JSON object key at byte ${index}`);
      const key = string();
      if (keys.has(key)) throw new Error(`duplicate JSON key: ${key}`);
      keys.add(key);
      space();
      if (source[index++] !== ':') throw new Error(`invalid JSON object at byte ${index - 1}`);
      out[key] = value(depth);
      space();
      const token = source[index++];
      if (token === '}') return out;
      if (token !== ',') throw new Error(`invalid JSON object at byte ${index - 1}`);
    }
  };
  const arrayValue = (depth: number): unknown[] => {
    index++;
    const out: unknown[] = [];
    space();
    if (source[index] === ']') { index++; return out; }
    while (true) {
      out.push(value(depth));
      space();
      const token = source[index++];
      if (token === ']') return out;
      if (token !== ',') throw new Error(`invalid JSON array at byte ${index - 1}`);
    }
  };
  const out = value(0);
  space();
  if (index !== source.length) throw new Error(`invalid trailing JSON at byte ${index}`);
  return out;
}

function object(value: unknown, path: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} must be an object`);
  return value as Record<string, any>;
}

function exact(value: unknown, path: string, fields: readonly string[], optional: readonly string[] = []): Record<string, any> {
  const found = object(value, path);
  for (const key of Object.keys(found)) if (!fields.includes(key) && !optional.includes(key)) throw new Error(`unknown field: ${path}.${key}`);
  for (const key of fields) if (!Object.hasOwn(found, key)) throw new Error(`missing field: ${path}.${key}`);
  return found;
}

function text(value: unknown, path: string, maximum = Infinity): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum) throw new Error(`${path} must be a non-empty string`);
  if (value !== value.normalize('NFC')) throw new Error(`${path} must be NFC-normalized`);
  if (CONTROL.test(value) || /[\u202a-\u202e\u2066-\u2069]/u.test(value)) throw new Error(`${path} contains control characters`);
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) { const next = value.charCodeAt(++index); if (!Number.isInteger(next) || next < 0xdc00 || next > 0xdfff) throw new Error(`${path} contains invalid Unicode`); }
    else if (code >= 0xdc00 && code <= 0xdfff) throw new Error(`${path} contains invalid Unicode`);
  }
  return value;
}

function url(value: unknown, path: string): string {
  const found = text(value, path);
  let parsed: URL;
  try { parsed = new URL(found); } catch { throw new Error(`${path} must be an absolute URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`${path} must be an HTTP(S) URL`);
  return found;
}

function date(value: unknown, path: string): string {
  if (typeof value !== 'string' || !DATE.test(value)) throw new Error(`${path} must be an ISO calendar date`);
  const [year, month, day] = value.split('-').map(Number), parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) throw new Error(`${path} must be an ISO calendar date`);
  return value;
}

function sha(value: unknown, path: string): string {
  if (typeof value !== 'string' || !HASH.test(value)) throw new Error(`${path} must be a lowercase SHA-256`);
  return value;
}

function relativePath(value: unknown, path: string): string {
  const found = text(value, path);
  if (found.startsWith('/') || found.includes('\\') || found.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error(`${path} must be a strict city-relative path`);
  return found;
}

export function parseReviewedAreasMode(bytes: string | Buffer): Mode {
  const found = exact(strictJson(bytes), 'reviewed-area mode', ['version', 'enabled', 'municipal_authorities', 'evidence_root']);
  if (found.version !== 1 || found.enabled !== true) throw new Error('reviewed-area mode must have version 1 and enabled true');
  if (!Array.isArray(found.municipal_authorities) || found.municipal_authorities.length < 1 || found.municipal_authorities.length > 20) throw new Error('reviewed-area mode municipal_authorities must contain 1 to 20 entries');
  const municipalAuthorities = found.municipal_authorities.map((authority: unknown, index: number) => text(authority, `reviewed-area mode.municipal_authorities[${index}]`));
  if (new Set(municipalAuthorities).size !== municipalAuthorities.length) throw new Error('reviewed-area mode municipal_authorities must be unique');
  const evidenceRoot = relativePath(found.evidence_root, 'reviewed-area mode.evidence_root');
  if (!evidenceRoot.startsWith('map/') || evidenceRoot.endsWith('/')) throw new Error('reviewed-area mode evidence_root must be a strict path below map');
  return { version: 1, enabled: true, municipal_authorities: municipalAuthorities, evidence_root: evidenceRoot };
}

export function canonicalGeometryBytes(geometry: unknown): Buffer {
  return Buffer.from(JSON.stringify(geometry), 'utf8');
}

function position(value: unknown, path: string, bounds?: Bounds): Position {
  if (!Array.isArray(value) || value.length !== 2 || value.some((coordinate) => typeof coordinate !== 'number' || !Number.isFinite(coordinate))) throw new Error(`${path} must be a finite longitude-latitude pair`);
  const point = value as Position;
  if (point[0] < -180 || point[0] > 180) throw new Error(`${path} longitude is outside global limits`);
  if (point[1] < -90 || point[1] > 90) throw new Error(`${path} latitude is outside global limits`);
  if (bounds && (point[0] < bounds.west || point[0] > bounds.east || point[1] < bounds.south || point[1] > bounds.north)) throw new Error(`${path} lies outside the city bbox`);
  return point;
}

function polygonsOf(value: Record<string, any>, path: string): unknown[][] {
  if (value.type === 'Polygon') {
    if (!Array.isArray(value.coordinates) || value.coordinates.length < 1) throw new Error(`${path}.coordinates must contain a polygon`);
    return [value.coordinates];
  }
  if (value.type === 'MultiPolygon') {
    if (!Array.isArray(value.coordinates) || value.coordinates.length < 1) throw new Error(`${path}.coordinates must contain polygons`);
    return value.coordinates;
  }
  throw new Error(`${path}.type must be Polygon or MultiPolygon`);
}

function preflightGeometry(value: unknown, path: string, bounds: Bounds, totals: { rings: number, coordinates: number, edges: number }): void {
  const geometry = exact(value, path, ['type', 'coordinates']);
  for (const [polygonIndex, polygon] of polygonsOf(geometry, path).entries()) {
    if (!Array.isArray(polygon) || polygon.length < 1) throw new Error(`${path} polygon ${polygonIndex} must contain rings`);
    for (const [ringIndex, ring] of polygon.entries()) {
      totals.rings++;
      if (totals.rings > MAX_RINGS) throw new Error(`reviewed-area source exceeds ${MAX_RINGS} rings`);
      if (!Array.isArray(ring) || ring.length < 4) throw new Error(`${path} ring ${ringIndex} must contain at least four positions`);
      if (ring.length > MAX_POSITIONS) throw new Error(`${path} ring ${ringIndex} exceeds ${MAX_POSITIONS} positions`);
      totals.coordinates += ring.length;
      totals.edges += ring.length - 1;
      if (totals.coordinates > MAX_COORDINATES) throw new Error(`reviewed-area source exceeds ${MAX_COORDINATES.toLocaleString('en-US')} total coordinates`);
      if (totals.edges > MAX_EDGES) throw new Error(`reviewed-area source exceeds ${MAX_EDGES.toLocaleString('en-US')} total edges`);
      ring.forEach((point, index) => position(point, `${path}.coordinates[${polygonIndex}][${ringIndex}][${index}]`, bounds));
    }
  }
}

type Projector = (point: Position) => Position;

function projector(bounds: Bounds): Projector {
  const radius = 6_371_008.8, radians = Math.PI / 180, latitude = (bounds.south + bounds.north) / 2 * radians, scale = Math.cos(latitude);
  return ([longitude, northing]) => [radius * longitude * radians * scale, radius * northing * radians];
}

const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];
const between = (a: number, b: number, c: number) => c >= Math.min(a, b) && c <= Math.max(a, b);
const orientation = (a: Position, b: Position, c: Position) => orient2d(a[0], a[1], b[0], b[1], c[0], c[1]);
const onSegment = (a: Position, b: Position, point: Position) => orientation(a, b, point) === 0 && between(a[0], b[0], point[0]) && between(a[1], b[1], point[1]);

function segmentRelation(a: Position, b: Position, c: Position, d: Position): 'none' | 'touch' | 'cross' {
  const abC = orientation(a, b, c), abD = orientation(a, b, d), cdA = orientation(c, d, a), cdB = orientation(c, d, b);
  if (Math.sign(abC) !== Math.sign(abD) && Math.sign(cdA) !== Math.sign(cdB) && abC && abD && cdA && cdB) return 'cross';
  if ((abC === 0 && onSegment(a, b, c)) || (abD === 0 && onSegment(a, b, d)) || (cdA === 0 && onSegment(c, d, a)) || (cdB === 0 && onSegment(c, d, b))) return 'touch';
  return 'none';
}

function ringArea(ring: Ring): number {
  let area = 0;
  for (let index = 0; index < ring.length - 1; index++) area += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1];
  return area / 2;
}

function pointInRing(point: Position, ring: Ring): 'outside' | 'boundary' | 'inside' {
  let inside = false;
  for (let index = 0; index < ring.length - 1; index++) {
    const a = ring[index], b = ring[index + 1];
    if (onSegment(a, b, point)) return 'boundary';
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}

function ringsIntersect(a: Ring, b: Ring): boolean {
  const leftBounds = ringBounds(a), rightBounds = ringBounds(b);
  if (leftBounds.east < rightBounds.west || rightBounds.east < leftBounds.west || leftBounds.north < rightBounds.south || rightBounds.north < leftBounds.south) return false;
  for (let left = 0; left < a.length - 1; left++) for (let right = 0; right < b.length - 1; right++) if (segmentRelation(a[left], a[left + 1], b[right], b[right + 1]) !== 'none') return true;
  return false;
}

function ringBounds(ring: Ring): Bounds {
  const longitude = ring.map((point) => point[0]), latitude = ring.map((point) => point[1]);
  return { west: Math.min(...longitude), south: Math.min(...latitude), east: Math.max(...longitude), north: Math.max(...latitude) };
}

function validateRing(value: unknown, path: string, project: Projector): Ring {
  const source = value as Position[], ring = source.map(project);
  if (!same(source[0], source.at(-1)!)) throw new Error(`${path} must be exactly closed`);
  if (new Set(source.slice(0, -1).map((point) => `${point[0]}\0${point[1]}`)).size < 3 || ringArea(ring) === 0) throw new Error(`${path} must have at least three distinct nondegenerate non-collinear vertices`);
  const edges = new Set<string>();
  for (let index = 0; index < source.length - 1; index++) {
    const key = [`${source[index][0]},${source[index][1]}`, `${source[index + 1][0]},${source[index + 1][1]}`].sort().join('|');
    if (edges.has(key)) throw new Error(`${path} has a repeated edge`);
    edges.add(key);
  }
  const count = ring.length - 1;
  for (let left = 0; left < count; left++) for (let right = left + 1; right < count; right++) {
    if (right === left + 1 || (left === 0 && right === count - 1)) continue;
    if (segmentRelation(ring[left], ring[left + 1], ring[right], ring[right + 1]) !== 'none') throw new Error(`${path} has a self-intersection`);
  }
  return ring;
}

function validatePolygon(value: unknown, path: string, project: Projector): PolygonCoordinates {
  const source = value as Ring[], metric = source.map((ring, index) => validateRing(ring, `${path}[${index}]`, project));
  for (let index = 1; index < metric.length; index++) {
    if (ringsIntersect(metric[0], metric[index]) || metric[index].slice(0, -1).some((point) => pointInRing(point, metric[0]) !== 'inside')) throw new Error(`${path} hole ${index} must lie strictly inside its outer ring`);
    for (let other = 1; other < index; other++) if (ringsIntersect(metric[index], metric[other]) || pointInRing(metric[index][0], metric[other]) === 'inside' || pointInRing(metric[other][0], metric[index]) === 'inside') throw new Error(`${path} holes overlap or contain one another`);
  }
  return source;
}

function metricGeometry(geometry: Geometry, project: Projector): polygonClipping.MultiPolygon {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map((polygon) => polygon.map((ring) => ring.map(project)));
}

function multiPolygonArea(value: polygonClipping.MultiPolygon): number {
  let area = 0;
  for (const polygon of value) {
    if (!polygon.length) continue;
    area += Math.abs(ringArea(polygon[0] as Ring));
    for (const hole of polygon.slice(1)) area -= Math.abs(ringArea(hole as Ring));
  }
  return Math.max(0, area);
}

function intersectionArea(left: Geometry, right: Geometry, project: Projector): number {
  return multiPolygonArea(polygonClipping.intersection(metricGeometry(left, project), metricGeometry(right, project)));
}

function polygonsTouch(left: PolygonCoordinates, right: PolygonCoordinates, project: Projector): boolean {
  const leftRings = left.map((ring) => ring.map(project)), rightRings = right.map((ring) => ring.map(project));
  return leftRings.some((leftRing) => rightRings.some((rightRing) => ringsIntersect(leftRing, rightRing)));
}

function validateGeometry(value: unknown, path: string, project: Projector): Geometry {
  const geometry = value as Record<string, any>;
  if (geometry.type === 'Polygon') return { type: 'Polygon', coordinates: validatePolygon(geometry.coordinates, `${path}.coordinates`, project) };
  const polygons = geometry.coordinates.map((polygon: unknown, index: number) => validatePolygon(polygon, `${path}.coordinates[${index}]`, project));
  const candidate: Geometry = { type: 'MultiPolygon', coordinates: polygons };
  for (let left = 0; left < polygons.length; left++) for (let right = left + 1; right < polygons.length; right++) {
    if (polygonsTouch(polygons[left], polygons[right], project)) throw new Error(`${path} MultiPolygon components must be disjoint and must not touch`);
    const area = intersectionArea({ type: 'Polygon', coordinates: polygons[left] }, { type: 'Polygon', coordinates: polygons[right] }, project);
    if (area > 0) throw new Error(`${path} MultiPolygon components overlap or contain one another`);
  }
  return candidate;
}

function evidencePath(value: unknown, path: string, mode: Mode): string {
  const found = relativePath(value, path);
  if (!found.startsWith(`${mode.evidence_root}/`)) throw new Error(`${path} must be below mode evidence_root`);
  return found;
}

function evidenceHash(file: string, expected: unknown, path: string, options: ParseOptions): void {
  const digest = sha(expected, path);
  let bytes: Buffer;
  try { bytes = options.readEvidence(file); } catch { throw new Error(`${path} evidence file is missing or unsafe: ${file}`); }
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error(`${path} does not match evidence SHA-256 for ${file}`);
}

function validateIdentity(value: unknown, path: string, mode: Mode): any[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) throw new Error(`${path} must contain identity sources`);
  const sources = value.map((entry, index) => {
    const source = exact(entry, `${path}[${index}]`, IDENTITY);
    return { authority: text(source.authority, `${path}[${index}].authority`), url: url(source.url, `${path}[${index}].url`), access_date: date(source.access_date, `${path}[${index}].access_date`), claim: text(source.claim, `${path}[${index}].claim`) };
  });
  if (!sources.some(({ authority }) => mode.municipal_authorities.includes(authority))) throw new Error(`${path} must include an exact allowed municipal authority`);
  return sources;
}

function validateGeometrySource(value: unknown, path: string, geometry: Geometry, options: ParseOptions): any {
  const source = object(value, path), mode = options.mode;
  if (source.kind === 'osm-way' || source.kind === 'osm-relation') {
    const found = exact(source, path, OSM, ['transformation_reason']), expected = source.kind === 'osm-way' ? 'way' : 'relation';
    if (typeof found.element !== 'string' || !new RegExp(`^${expected}/[1-9][0-9]*$`).test(found.element)) throw new Error(`${path}.element does not match kind ${source.kind}`);
    if (!Number.isInteger(found.version) || found.version < 1) throw new Error(`${path}.version must be a positive integer`);
    date(found.retrieved_at, `${path}.retrieved_at`); url(found.url, `${path}.url`);
    const file = evidencePath(found.evidence_file, `${path}.evidence_file`, mode); evidenceHash(file, found.raw_geometry_sha256, `${path}.raw_geometry_sha256`, options);
    if (!['none', 'outer-rings-only'].includes(found.transformation)) throw new Error(`${path}.transformation is invalid`);
    if (found.transformation === 'outer-rings-only' && found.transformation_reason === undefined) throw new Error(`${path}.transformation_reason is required for outer-rings-only`);
    if (found.transformation === 'outer-rings-only' && (source.kind !== 'osm-relation' || geometry.type !== 'MultiPolygon')) throw new Error(`${path} outer-rings-only requires an OSM relation MultiPolygon`);
    if (found.transformation === 'outer-rings-only' && geometry.coordinates.some((polygon) => polygon.length !== 1)) throw new Error(`${path} outer-rings-only stored geometry must contain no holes`);
    if (found.transformation_reason !== undefined) text(found.transformation_reason, `${path}.transformation_reason`);
    return found;
  }
  if (source.kind === 'manual-plan') {
    const found = exact(source, path, MANUAL, ['control_points']);
    const authority = text(found.authority, `${path}.authority`); if (!mode.municipal_authorities.includes(authority)) throw new Error(`${path}.authority is not allowed by mode`);
    text(found.document_title, `${path}.document_title`); url(found.document_url, `${path}.document_url`); date(found.retrieved_at, `${path}.retrieved_at`);
    const file = evidencePath(found.document_file, `${path}.document_file`, mode); evidenceHash(file, found.document_sha256, `${path}.document_sha256`, options);
    if (!Array.isArray(found.pages) || found.pages.length < 1 || found.pages.some((page: unknown) => !Number.isInteger(page) || (page as number) < 1)) throw new Error(`${path}.pages must contain positive page numbers`);
    text(found.digitization_method, `${path}.digitization_method`); text(found.digitized_by, `${path}.digitized_by`);
    if (found.control_points !== undefined) {
      if (!Array.isArray(found.control_points)) throw new Error(`${path}.control_points must be an array`);
      found.control_points.forEach((entry: unknown, index: number) => { const point = exact(entry, `${path}.control_points[${index}]`, ['label', 'point']); text(point.label, `${path}.control_points[${index}].label`); position(point.point, `${path}.control_points[${index}].point`); });
    }
    return found;
  }
  if (source.kind === 'official-vector') {
    const found = exact(source, path, VECTOR), authority = text(found.authority, `${path}.authority`);
    if (!mode.municipal_authorities.includes(authority)) throw new Error(`${path}.authority is not allowed by mode`);
    text(found.service_name, `${path}.service_name`); url(found.service_url, `${path}.service_url`); text(found.layer_name, `${path}.layer_name`); date(found.retrieved_at, `${path}.retrieved_at`);
    if (!Number.isInteger(found.layer_id) || found.layer_id < 0) throw new Error(`${path}.layer_id must be a non-negative integer`);
    if (!Number.isInteger(found.feature_id) || found.feature_id < 0) throw new Error(`${path}.feature_id must be a non-negative integer`);
    const file = evidencePath(found.snapshot_file, `${path}.snapshot_file`, mode); evidenceHash(file, found.snapshot_sha256, `${path}.snapshot_sha256`, options);
    return found;
  }
  throw new Error(`${path}.kind is invalid`);
}

export function parseReviewedAreas(bytes: string | Buffer, bounds: Bounds, options: ParseOptions): ReviewedAreas {
  const root = exact(strictJson(bytes), 'reviewed-areas', ['version', 'areas']);
  if (root.version !== 1) throw new Error('reviewed-areas.version must be 1');
  if (!Array.isArray(root.areas) || root.areas.length > MAX_AREAS) throw new Error(`reviewed-areas.areas must contain at most ${MAX_AREAS} records`);
  const totals = { rings: 0, coordinates: 0, edges: 0 };
  root.areas.forEach((entry: unknown, index: number) => preflightGeometry(exact(entry, `reviewed-areas.areas[${index}]`, AREA).geometry, `reviewed-areas.areas[${index}].geometry`, bounds, totals));
  const names = new Set<string>(), hashes = new Set<string>(), project = projector(bounds);
  const areas = root.areas.map((value: unknown, index: number) => {
    const path = `reviewed-areas.areas[${index}]`, found = exact(value, path, AREA), name = text(found.name, `${path}.name`, 120);
    if (names.has(name)) throw new Error(`duplicate area name: ${name}`); names.add(name);
    const geometry = validateGeometry(found.geometry, `${path}.geometry`, project), geometryHash = sha(found.geometry_sha256, `${path}.geometry_sha256`);
    if (geometryHash !== createHash('sha256').update(canonicalGeometryBytes(geometry)).digest('hex')) throw new Error(`${path}.geometry_sha256 does not match canonical geometry`);
    if (hashes.has(geometryHash)) throw new Error(`duplicate geometry hash: ${geometryHash}`); hashes.add(geometryHash);
    const identitySources = validateIdentity(found.identity_sources, `${path}.identity_sources`, options.mode), geometrySource = validateGeometrySource(found.geometry_source, `${path}.geometry_source`, geometry, options);
    if (!['confirmed', 'unresolved', 'release-blocking'].includes(found.license_reuse_status)) throw new Error(`${path}.license_reuse_status is invalid`);
    const attribution = exact(found.attribution, `${path}.attribution`, ATTRIBUTION);
    for (const field of ['text', 'license', 'placement']) text(attribution[field], `${path}.attribution.${field}`); url(attribution.url, `${path}.attribution.url`);
    return { name, geometry, geometry_sha256: geometryHash, identity_sources: identitySources, geometry_source: geometrySource, license_reuse_status: found.license_reuse_status, license_reuse_basis: text(found.license_reuse_basis, `${path}.license_reuse_basis`), attribution, editorial_decision: text(found.editorial_decision, `${path}.editorial_decision`) };
  });
  for (let left = 0; left < areas.length; left++) for (let right = left + 1; right < areas.length; right++) {
    const area = intersectionArea(areas[left].geometry, areas[right].geometry, project);
    if (area > 0.5) throw new Error(`positive-area overlap between ${areas[left].name} and ${areas[right].name}: ${area} square metres exceeds 0.5`);
    if (area > 0) throw new Error(`unproven sliver overlap between ${areas[left].name} and ${areas[right].name} at or below 0.5 square metres`);
  }
  return { version: 1, areas };
}

export function reviewedAreasFeatureCollection(source: ReviewedAreas): string {
  return `${JSON.stringify({ type: 'FeatureCollection', features: source.areas.map(({ name, geometry }) => ({ type: 'Feature', properties: { name }, geometry })) })}\n`;
}

function contentNames(context: CityContext): { ordered: string[], pending: string[] } {
  const core = readCityJson(context, 'learn/core.json')?.core, pending = readCityJson(context, 'learn/pending.json');
  if (!core || !pending || typeof core !== 'object' || typeof pending !== 'object') throw new Error('core and pending content must be objects');
  const seen = new Map<string, string>();
  for (const section of ['areas', 'streets', 'bridges', 'landmarks']) for (const [scope, value] of [['core', core[section]], ['pending', pending[section]]] as const) {
    if (!Array.isArray(value)) throw new Error(`${scope}.${section} must be an array`);
    for (const entry of value) {
      const name = section === 'landmarks' && entry && typeof entry === 'object' ? entry.name : entry;
      if (typeof name !== 'string') throw new Error(`${scope}.${section} must contain names`);
      const earlier = seen.get(name); if (earlier && earlier.split('.')[1] !== section) throw new Error(`cross-kind duplicate name ${name}: ${earlier} and ${scope}.${section}`);
      seen.set(name, `${scope}.${section}`);
    }
  }
  return { ordered: [...core.areas, ...pending.areas], pending: [...pending.areas] };
}

function sourceUrls(area: Area): string[] {
  const sourceUrl = area.geometry_source.url ?? area.geometry_source.document_url ?? area.geometry_source.service_url;
  return [...new Set([...area.identity_sources.map(({ url }) => url), sourceUrl, area.attribution.url])];
}

function sourceAccessDate(area: Area): string {
  return [area.geometry_source.retrieved_at, ...area.identity_sources.map(({ access_date }) => access_date)].toSorted().at(-1)!;
}

export function loadReviewedAreas(context: CityContext): { source: ReviewedAreas, output: string, mode: Mode } {
  const mode = parseReviewedAreasMode(readCityFile(context, 'map/reviewed-areas.mode.json'));
  const sourceBytes = readCityFile(context, 'map/reviewed-areas.v1.json');
  const source = parseReviewedAreas(sourceBytes, readCityBbox(context).bbox, { mode, readEvidence: (path) => readCityFile(context, path) });
  const names = contentNames(context);
  if (!isDeepStrictEqual(names.ordered, source.areas.map(({ name }) => name))) throw new Error('core areas followed by pending areas must equal reviewed source order');
  const about = readCityJson(context, 'learn/about.json')?.areas;
  if (!about || typeof about !== 'object' || Array.isArray(about) || !isDeepStrictEqual(Object.keys(about), names.ordered)) throw new Error('learn/about.json areas must exactly match reviewed source names and order');
  for (const name of names.pending) if (about[name]?.verified !== false) throw new Error(`pending area ${name} must remain verified:false`);
  const review = exact(readCityJson(context, 'editorial/area-review.json'), 'area-review', ['version', 'areas']);
  if (review.version !== 1 || !Array.isArray(review.areas) || review.areas.length !== source.areas.length) throw new Error('area-review provenance must exactly match reviewed source records');
  const documentHash = createHash('sha256').update(sourceBytes).digest('hex');
  source.areas.forEach((area, index) => {
    const path = `area-review.areas[${index}]`, record = exact(review.areas[index], path, REVIEW);
    const geometrySource = { kind: 'reviewed-area', source: 'map/reviewed-areas.v1.json', document_sha256: documentHash, name: area.name, geometry_sha256: area.geometry_sha256, source_kind: area.geometry_source.kind };
    const expected = { name: area.name, source_urls: sourceUrls(area), access_date: sourceAccessDate(area), license_reuse_status: area.license_reuse_status, license_reuse_basis: area.license_reuse_basis, attribution: area.attribution, editorial_decision: area.editorial_decision, geometry_source: geometrySource };
    if (!isDeepStrictEqual(record, expected)) throw new Error(`${path} must retain complete area-review parity with reviewed source URLs, dates, license, attribution, decision, and geometry identity`);
  });
  return { source, output: reviewedAreasFeatureCollection(source), mode };
}
