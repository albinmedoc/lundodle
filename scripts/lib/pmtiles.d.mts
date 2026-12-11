import type { Geometry } from '../../src/types/game.ts';

type At = { z: number, x: number, y: number };
type Properties = Record<string, any>;

export function layerFeatures(tile: Buffer, wanted: string, at: At): { properties: Properties, geometry: Geometry }[];
export function layerFeatures(tile: Buffer, wanted: string): Properties[];
export function tiles(file: string, options?: { minZoom?: number, zoom?: number | null }): Generator<At & { zoom: number, data: Buffer }>;
