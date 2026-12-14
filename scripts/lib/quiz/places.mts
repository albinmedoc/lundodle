import { contains, metersBetween } from '../../../src/app/geo.mjs';
import { interiorPoint } from '../geo.mjs';
import { PLACE_LABEL } from '../place-categories.mts';
import { isOsmId } from '../osm-id.mts';
import { roundCoords, shapeOr, simplifyPolygonal } from './shapes.mts';
import type { Geometry, Item, Position, Region } from '../../../src/types/game.ts';
import type { District, Pending, PlaceEntry, Places, Shapes, Spot } from '../../../src/types/data.ts';
import type { Fail } from './inputs.mts';

export type Version = { on: string, item: Item, osm: string[] };
type World = { shapes: Shapes['shapes'], districtByName: Map<string, District>, regions: Region[], everything: boolean, fail: Fail };
type Where = { geometry: Geometry, point: Position };

export { PLACE_LABEL };

export const DATE = /^\d{4}-\d{2}-\d{2}$/;

const CHANGEABLE = new Set(['asked', 'osm', 'lat', 'lon', 'branches', 'district', 'description', 'source']);
const REGION_MOST = 3;

function branchGeometry(name: string, branches: Spot[], fail: Fail): Where {
  const spots = branches.map((b) => roundCoords([b.lon, b.lat]));
  if (spots.length < 2) fail(`${name}: a place with branches needs at least two`);
  const spread = (c: Position) => spots.reduce((sum, o) => sum + metersBetween(c, o), 0);
  const point = spots.reduce((a, b) => (spread(b) < spread(a) ? b : a));
  return { geometry: { type: 'MultiPoint', coordinates: spots }, point };
}

function regionsFor(regions: Region[], geometry: Extract<Geometry, { type: 'MultiPoint' }>): { regions?: Region[] } {
  const within = regions.filter((r) => {
    const n = geometry.coordinates.filter((c) => contains(r.geometry, c)).length;
    return n >= 1 && n <= REGION_MOST;
  });
  return within.length ? { regions: within } : {};
}

function placeGeometry(p: PlaceEntry, { shapes, districtByName, fail }: World): Where | null {
  if (p.outlineOnly !== undefined && typeof p.outlineOnly !== 'boolean') {
    fail(`${p.name}: outlineOnly must be boolean`);
    return null;
  }
  if (p.outlineOnly && (p.branches || p.district)) {
    fail(`${p.name}: outlineOnly requires cached polygonal geometry, not branches or a district`);
    return null;
  }
  if (p.branches) return branchGeometry(p.name, p.branches, fail);
  if (p.district) {
    const f = districtByName.get(p.district);
    if (!f) { fail(`${p.name}: no district ${p.district}`); return null; }
    return { geometry: simplifyPolygonal(f.geometry), point: interiorPoint(f.geometry) };
  }
  const shape = shapes[`place:${p.name}`];
  const middle = (line: Position[]) => line[Math.floor(line.length / 2)];
  const point: Position | null = p.lat != null ? [p.lon!, p.lat]
    : shape?.type === 'Point' ? shape.coordinates
    : shape?.type === 'MultiLineString' ? middle(shape.coordinates.reduce((a, b) => (b.length > a.length ? b : a)))
    : shape ? interiorPoint(shape) : null;
  if (p.outlineOnly && shape?.type !== 'Polygon' && shape?.type !== 'MultiPolygon') {
    fail(`${p.name}: outlineOnly requires polygonal geometry`);
    return null;
  }
  if (!point) { fail(`${p.name}: no point or shape`); return null; }
  return { geometry: shapeOr(shapes, 'place', p.name, point, p.outlineOnly), point };
}

function placeItem(p: PlaceEntry, world: World): Item | null {
  if (!PLACE_LABEL[p.category]) world.fail(`${p.name}: unknown category ${p.category}`);
  const where = placeGeometry(p, world);
  if (!where) return null;
  return {
    name: p.name,
    kind: 'landmark',
    label: PLACE_LABEL[p.category],
    category: p.category,
    ...(p.apart && { apart: p.apart }),
    ...(p.asked && { asked: p.asked }),
    ...(world.everything && { osm: p.osm }),
    point: roundCoords(where.point),
    geometry: where.geometry,
    ...(where.geometry.type === 'MultiPoint' && regionsFor(world.regions, where.geometry)),
    about: p.description ?? null,
    source: p.source ?? null,
  };
}

function versionsOf(p: PlaceEntry, curated: Set<string>, world: World): Version[] {
  const { fail } = world;
  if (!curated.has(p.name)) { fail(`pending.json: ${p.name} is not live yet, so change it instead of dating it`); return []; }
  let entry = p;
  return Object.entries(p.changes!).sort(([a], [b]) => (a < b ? -1 : 1)).map(([on, change]) => {
    if (!DATE.test(on)) fail(`${p.name}: change ${on} is not a date`);
    for (const field of Object.keys(change)) if (!CHANGEABLE.has(field)) fail(`${p.name}: ${field} cannot change on a date`);
    entry = Object.fromEntries(Object.entries({ ...entry, ...change }).filter(([, v]) => v !== null)) as PlaceEntry;
    return { on, item: placeItem(entry, world), osm: entry.osm ?? [] };
  }).filter((v): v is Version => Boolean(v.item));
}

function checkIds(all: PlaceEntry[], fail: Fail): void {
  for (const p of all) {
    for (const id of [p.osm, ...Object.values(p.changes ?? {}).map((c) => c.osm)].flat().filter(Boolean) as string[]) {
      if (!isOsmId(id)) fail(`${p.name}: ${id} is not an OpenStreetMap id`);
    }
  }
}

function checkApart(all: PlaceEntry[], fail: Fail): void {
  const byName = new Map(all.map((p) => [p.name, p]));
  for (const p of all.filter((x) => x.apart)) {
    const partner = byName.get(p.apart!);
    if (!partner) fail(`${p.name}: apart names ${p.apart}, which is not a place`);
    else if (partner.apart && partner.apart !== partner.name) fail(`${p.name}: apart names ${p.apart}, which belongs with ${partner.apart}`);
    else if (partner.category === 'krog') fail(`${p.name}: apart names ${p.apart}, a krog, which is dealt with the krogar and not with the places that belong with it`);
  }
}

export const placesOf = (placesDoc: Places, pendingDoc: Pending): PlaceEntry[] => [...placesDoc.places, ...pendingDoc.landmarks!];
export const curatedOf = (placesDoc: Places): Set<string> => new Set(placesDoc.places.map((p) => p.name));

export function placeItems(placesDoc: Places, pendingDoc: Pending, world: World): { landmarks: Item[], versions: Map<string, Version[]> } {
  const curated = curatedOf(placesDoc);
  const all = placesOf(placesDoc, pendingDoc);
  const versions = new Map<string, Version[]>();
  const landmarks = all.map((p) => {
    const it = placeItem(p, world);
    if (it && p.changes) versions.set(p.name, versionsOf(p, curated, world));
    return it;
  }).filter((it): it is Item => Boolean(it));
  checkIds(all, world.fail);
  checkApart(all, world.fail);
  return { landmarks, versions };
}
