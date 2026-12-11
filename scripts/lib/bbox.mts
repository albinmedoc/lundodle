import type { CityContext } from './city.mts';
import { readCityJson } from './city.mts';

type Bounds = { west: number, south: number, east: number, north: number };
type CityBbox = { name: string, description: string, bbox: Bounds };

const FIELDS = ['name', 'description', 'bbox'];
const BOUNDS = ['west', 'south', 'east', 'north'];

function exact(value: unknown, field: string, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  const found = value as Record<string, unknown>;
  for (const key of Object.keys(found)) if (!fields.includes(key)) throw new Error(`unknown field: ${field}.${key}`);
  for (const key of fields) if (!Object.hasOwn(found, key)) throw new Error(`missing field: ${field}.${key}`);
  return found;
}

export function readCityBbox(context: CityContext): CityBbox {
  const value = exact(readCityJson(context, 'bbox.json'), 'bbox', FIELDS);
  const bbox = exact(value.bbox, 'bbox.bbox', BOUNDS);
  for (const field of BOUNDS) {
    if (typeof bbox[field] !== 'number' || !Number.isFinite(bbox[field])) throw new Error(`bbox.${field} must be a finite number`);
  }
  if ((bbox.west as number) >= (bbox.east as number) || (bbox.south as number) >= (bbox.north as number)) throw new Error('bbox coordinates must be ordered');
  for (const field of ['name', 'description']) {
    if (typeof value[field] !== 'string' || value[field] === '') throw new Error(`bbox.${field} must be a non-empty string`);
  }
  return { name: value.name as string, description: value.description as string, bbox: bbox as Bounds };
}