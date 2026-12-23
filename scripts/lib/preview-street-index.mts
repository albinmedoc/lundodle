import { bboxOf, clusterByGap, distance, lineLength, representativePoint, roundPoint } from './geo.mjs';

const SKIP = new Set(['platform', 'construction', 'proposed', 'raceway']);
const RANK: Record<string, number> = {
  motorway: 1, trunk: 1, motorway_link: 1, trunk_link: 1,
  primary: 2, primary_link: 2,
  secondary: 3, secondary_link: 3,
  tertiary: 4, tertiary_link: 4,
  residential: 5, unclassified: 5, living_street: 5, pedestrian: 5,
  service: 6, busway: 6, road: 6,
  cycleway: 7, path: 7, footway: 7, track: 7, steps: 7
};
const CLUSTER_GAP_M = 500;
const rankOf = (highway: string): number => RANK[highway] ?? 8;

type Coordinate = [number, number];
type Bounds = { west: number, south: number, east: number, north: number };
type StreetWay = { name: string, highway: string, coords: Coordinate[] };
export type PreviewStreet = { name: string, point: Coordinate, rank: number };

function coordinate(value: unknown): value is Coordinate {
  return Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

function inBounds(point: Coordinate, bounds: Bounds): boolean {
  return point[0] >= bounds.west && point[0] <= bounds.east && point[1] >= bounds.south && point[1] <= bounds.north;
}

export function previewStreetIndex(features: unknown[], bounds: Bounds, locale = 'sv-SE'): PreviewStreet[] {
  const kept: StreetWay[] = [];
  for (const feature of features) {
    if (!feature || typeof feature !== 'object') continue;
    const value = feature as { properties?: unknown, geometry?: unknown };
    const properties = value.properties && typeof value.properties === 'object' ? value.properties as Record<string, unknown> : {};
    const geometry = value.geometry && typeof value.geometry === 'object' ? value.geometry as { type?: unknown, coordinates?: unknown } : {};
    if (typeof properties.name !== 'string' || !properties.name || typeof properties.highway !== 'string' || SKIP.has(properties.highway)) continue;
    if (geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2 || !geometry.coordinates.every(coordinate)) continue;
    const coords = geometry.coordinates as Coordinate[];
    if (!inBounds(coords[Math.floor(coords.length / 2)], bounds)) continue;
    kept.push({ name: properties.name, highway: properties.highway, coords });
  }

  const byName = new Map<string, StreetWay[]>();
  for (const way of kept) byName.set(way.name, [...(byName.get(way.name) ?? []), way]);
  const streets: PreviewStreet[] = [];
  for (const [name, ways] of byName) {
    const boxes = ways.map((way) => bboxOf(way.coords));
    for (const indices of clusterByGap(boxes, CLUSTER_GAP_M)) {
      const group = indices.map((index) => ways[index]);
      const point = representativePoint(group.map((way) => way.coords));
      if (!point) continue;
      const candidates = group.flatMap((way) => way.coords).filter((candidate) => inBounds(candidate, bounds));
      if (!candidates.length) continue;
      const selected = inBounds(point as Coordinate, bounds)
        ? point as Coordinate
        : candidates.reduce((best, candidate) => distance(candidate, point) < distance(best, point) ? candidate : best);
      const byClass = new Map<string, number>();
      for (const way of group) byClass.set(way.highway, (byClass.get(way.highway) ?? 0) + lineLength(way.coords));
      const highway = [...byClass.entries()].sort((a, b) => b[1] - a[1] || rankOf(a[0]) - rankOf(b[0]))[0][0];
      streets.push({ name, point: roundPoint(selected) as Coordinate, rank: rankOf(highway) });
    }
  }
  return streets.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, locale));
}
