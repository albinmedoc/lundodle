import type { CityContext } from './city.mts';
import { readCityJson } from './city.mts';

type Bounds = { west: number, south: number, east: number, north: number };
type CityBbox = { name: string, description: string, bbox: Bounds };

const FIELDS = ['name', 'description', 'bbox'];
const BOUNDS = ['west', 'south', 'east', 'north'] as const;
const RANGE = {
  west: [-180, 180],
  south: [-90, 90],
  east: [-180, 180],
  north: [-90, 90],
} as const;

function exact(value: unknown, field: string, fields: readonly string[]): Record<string, unknown> {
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
    const path = `bbox.bbox.${field}`;
    const coordinate = bbox[field];
    if (typeof coordinate !== 'number' || !Number.isFinite(coordinate)) throw new Error(`${path} must be a finite number`);
    const [minimum, maximum] = RANGE[field];
    if (coordinate < minimum || coordinate > maximum) throw new Error(`${path} must be between ${minimum} and ${maximum}`);
  }
  if ((bbox.west as number) >= (bbox.east as number)) throw new Error('bbox.bbox.west must be less than bbox.bbox.east');
  if ((bbox.south as number) >= (bbox.north as number)) throw new Error('bbox.bbox.south must be less than bbox.bbox.north');
  for (const field of ['name', 'description']) {
    if (typeof value[field] !== 'string' || value[field] === '') throw new Error(`bbox.${field} must be a non-empty string`);
  }
  return { name: value.name as string, description: value.description as string, bbox: bbox as Bounds };
}