import type { Position } from '../types/game.ts';

const KEY = 'lundodle:builder-center';

export function builderCenter(style: unknown): Position {
  const metadata = style && typeof style === 'object' && !Array.isArray(style)
    ? (style as Record<string, unknown>).metadata
    : undefined;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('style metadata must be an object');
  const value = (metadata as Record<string, unknown>)[KEY];
  if (!Array.isArray(value) || value.length !== 2) throw new Error(`style metadata ${KEY} must be a longitude-latitude pair`);
  const [longitude, latitude] = value;
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) throw new Error(`style metadata ${KEY} longitude must be a finite number`);
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) throw new Error(`style metadata ${KEY} latitude must be a finite number`);
  if (longitude < -180 || longitude > 180) throw new Error(`style metadata ${KEY} longitude must be between -180 and 180`);
  if (latitude < -90 || latitude > 90) throw new Error(`style metadata ${KEY} latitude must be between -90 and 90`);
  return [longitude, latitude];
}
