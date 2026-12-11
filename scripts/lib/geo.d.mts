import type { Position } from '../../src/types/game.ts';
import type { Polygonal } from '../../src/types/data.ts';

type Bbox = [number, number, number, number];

export function distance(a: Position, b: Position): number;
export function lineLength(coords: Position[]): number;
export function bboxOf(coords: Position[]): Bbox;
export function bboxGap(a: Bbox, b: Bbox): number;
export class PolygonIndex<F extends { geometry: Polygonal }> {
  constructor(features: F[]);
  find(point: Position): F | null;
}
export function flatCoords(geometry: Polygonal): Position[];
export function representativePoint(lines: Position[][]): Position | null;
export function interiorPoint(geometry: Polygonal): Position;
export function clusterByGap(boxes: Bbox[], gapM: number): number[][];
export function dissolve(geometries: Polygonal[]): Polygonal;
export function roundPoint(point: Position): Position;
