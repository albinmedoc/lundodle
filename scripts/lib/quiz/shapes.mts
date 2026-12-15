import { closest } from '../../../src/app/geo.mjs';
import { interiorPoint } from '../geo.mjs';
import type { Geometry, Position } from '../../../src/types/game.ts';
import type { Polygonal, Shape } from '../../../src/types/data.ts';

type Coords = Position | Coords[];

const OFF_SHAPE_M = 20;

const round = (v: number): number => Math.round(v * 1e5) / 1e5;

export function roundCoords<T extends Coords>(c: T): T {
  return (typeof c[0] === 'number' ? [round(c[0]), round(c[1] as number)] : (c as Coords[]).map(roundCoords)) as T;
}

export function simplifyLine(points: Position[], tolerance: number): Position[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i], points[a], points[b]);
      if (d > worst) { worst = d; index = i; }
    }
    if (worst > tolerance) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function segmentDistance(p: Position, a: Position, b: Position): number {
  const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
  const ky = 111320;
  const px = (p[0] - a[0]) * kx;
  const py = (p[1] - a[1]) * ky;
  const bx = (b[0] - a[0]) * kx;
  const by = (b[1] - a[1]) * ky;
  const len = bx * bx + by * by;
  const t = len ? Math.max(0, Math.min(1, (px * bx + py * by) / len)) : 0;
  return Math.hypot(px - t * bx, py - t * by);
}

export function simplifyPolygonal(geometry: Polygonal, tolerance = 4): Polygonal {
  const ring = (r: Position[]) => {
    const s = simplifyLine(r, tolerance);
    return s.length >= 4 ? s : r;
  };
  if (geometry.type === 'Polygon') return { type: 'Polygon', coordinates: roundCoords(geometry.coordinates.map(ring)) };
  return { type: 'MultiPolygon', coordinates: roundCoords(geometry.coordinates.map((p) => p.map(ring))) };
}

export function shapeOr(shapes: Record<string, Shape>, kind: 'place' | 'bridge', name: string, point: Position, outlineOnly = false): Shape {
  const shape = shapes[`${kind}:${name}`];
  if (!shape) return { type: 'Point', coordinates: roundCoords(point) };
  if (shape.type === 'Point') return { type: 'Point', coordinates: roundCoords(shape.coordinates) };
  if (shape.type === 'MultiLineString') {
    return { type: 'MultiLineString', coordinates: shape.coordinates.map((line) => roundCoords(simplifyLine(line, 3))) };
  }
  const polygonal = simplifyPolygonal(shape);
  if (!outlineOnly) return polygonal;
  return polygonal.type === 'Polygon'
    ? { type: 'Polygon', coordinates: [polygonal.coordinates[0]] }
    : { type: 'MultiPolygon', coordinates: polygonal.coordinates.map((polygon) => [polygon[0]]) };
}

export function onShape(geometry: Geometry, point: Position): Position {
  if (geometry.type === 'Point') return geometry.coordinates;
  const near = closest(geometry, point);
  if (near.distance <= OFF_SHAPE_M) return point;
  return roundCoords(geometry.type.endsWith('LineString') ? near.point : interiorPoint(geometry as Polygonal));
}
