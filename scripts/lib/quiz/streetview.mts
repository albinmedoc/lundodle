import { closest, contains } from '../../../src/app/geo.mjs';
import { bboxOf } from '../geo.mjs';
import { layerLines } from './streets.mts';
import type { Geometry, Item, Position } from '../../../src/types/game.ts';
import type { Pieces } from './streets.mts';

type Segment = [Position, Position];
type Hit = { point: Position | null, distance: number };

const ROAD_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']);
const PATH_SUBCLASSES = new Set(['path', 'footway', 'cycleway', 'pedestrian']);
const OPEN_SPACE = new Set(['bad', 'vatten', 'torg', 'konst', 'omrade']);
const ROAD_REACH_M = 300;
const PATH_REACH_M = 150;

function roadsAndPaths(archive: string): { roads: Segment[], paths: Segment[] } {
  const roads: Segment[] = [];
  const paths: Segment[] = [];
  for (const { properties, lines } of layerLines(archive, 'transportation')) {
    const { class: kind, subclass } = properties;
    const into = ROAD_CLASSES.has(kind) ? roads : kind === 'path' && PATH_SUBCLASSES.has(subclass) ? paths : null;
    if (!into) continue;
    for (const line of lines) for (let i = 1; i < line.length; i++) into.push([line[i - 1], line[i]]);
  }
  return { roads, paths };
}

function nearest(segments: Segment[], point: Position, within?: Geometry | null): Hit {
  let best: Hit = { point: null, distance: Infinity };
  for (const segment of segments) {
    const c = closest({ type: 'LineString', coordinates: segment }, point);
    if (c.distance < best.distance && (!within || contains(within, c.point))) best = c;
  }
  return best;
}

const reached = (hit: Hit | null, reach: number): Position | null => (hit?.point && hit.distance <= reach ? hit.point : null);

function streetMiddle(geometry: Extract<Geometry, { type: 'MultiLineString' }>): Position {
  const [minX, minY, maxX, maxY] = bboxOf(geometry.coordinates.flat());
  return closest(geometry, [(minX + maxX) / 2, (minY + maxY) / 2]).point;
}

function inTheOpen(it: Item, roads: Segment[], paths: Segment[]): Position | null | undefined {
  const tries: [Hit, number][] = [[nearest(roads, it.point), ROAD_REACH_M], [nearest(paths, it.point), PATH_REACH_M]];
  const hits = tries.filter(([hit, reach]) => reached(hit, reach)).map(([hit]) => hit);
  return hits.reduce((a, b) => (b.distance < a.distance ? b : a), hits[0])?.point;
}

export function streetviews(archive: string, pieces: Pieces, addresses?: Record<string, string>): (it: Item) => Position | null | undefined {
  const { roads, paths } = roadsAndPaths(archive);
  const onAddressStreet = (it: Item): Hit | null => {
    const lines = pieces.get(addresses?.[`place:${it.name}`]!);
    return lines ? closest({ type: 'MultiLineString', coordinates: lines }, it.point) : null;
  };
  return (it) => {
    if (it.kind === 'street') return streetMiddle(it.geometry as Extract<Geometry, { type: 'MultiLineString' }>);
    if (it.kind === 'bridge') return it.point;
    if (it.kind === 'area') return nearest(roads, it.point, it.geometry).point ?? nearest(roads, it.point).point;
    if (it.category === 'park') {
      const outline = it.geometry.type.endsWith('Polygon') ? it.geometry : null;
      return reached(nearest(paths, it.point, outline), PATH_REACH_M);
    }
    if (OPEN_SPACE.has(it.category!)) return inTheOpen(it, roads, paths);
    return reached(onAddressStreet(it), ROAD_REACH_M) ?? reached(nearest(roads, it.point), ROAD_REACH_M);
  };
}
