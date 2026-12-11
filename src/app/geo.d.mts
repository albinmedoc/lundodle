import type { Box, Geometry, Position } from '../types/game.ts';

type Shape = { type: Geometry['type'], coordinates: unknown };

export function metersBetween(a: Position, b: Position): number;
export function offset(from: Position, to: Position): { east: number, north: number };
export function contains(geometry: Geometry, point: Position): boolean;
export function closest(geometry: Geometry, point: Position): { point: Position, distance: number };
export function distanceTo(geometry: Geometry, point: Position): number;
export function along(geometry: Geometry, count: number): Position[];
export function meanDistance(from: Geometry, to: Geometry, count?: number): number;
export function radius(geometry: Geometry, centre: Position, count?: number): number;
export function gap(a: Geometry, b: Geometry): number;
export function bounds(geometries: Shape[]): Box;
export function around(center: Position, meters: number): Box;
export function union(a: Box, b: Box): Box;
