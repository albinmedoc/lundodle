import type { GameCityConfig, RuntimeCityConfig, StorageIdentity } from '../types/city.ts';

const GAME_FIELDS = ['id', 'productName', 'seedNamespace', 'dates'];
const RUNTIME_FIELDS = [...GAME_FIELDS, 'cityName', 'domain', 'repository', 'storageNamespace'];
const DATE_FIELDS = ['epoch', 'launch', 'spaced'];
const SAFE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DAY = 86400000;
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;
export const MAX_SCHEDULE_DAYS = 5000;

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function exact(value: unknown, field: string, fields: string[]): Record<string, unknown> {
  const found = object(value, field);
  for (const key of Object.keys(found)) if (!fields.includes(key)) throw new Error(`unknown field: ${field === 'city' ? '' : `${field}.`}${key}`);
  for (const key of fields) if (!Object.hasOwn(found, key)) throw new Error(`missing field: ${field === 'city' ? '' : `${field}.`}${key}`);
  return found;
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function dayNumber(value: string): number {
  return Date.parse(`${value}T00:00:00Z`) / DAY;
}

function bounded(from: string, to: string): void {
  if (Math.abs(dayNumber(to) - dayNumber(from)) > MAX_SCHEDULE_DAYS) throw new Error(`schedule range must not exceed ${MAX_SCHEDULE_DAYS} days`);
}

export function snapshotGameCity(city: GameCityConfig): Readonly<GameCityConfig> {
  const dates = Object.freeze({ epoch: city.dates.epoch, launch: city.dates.launch, spaced: city.dates.spaced });
  return Object.freeze({ id: city.id, productName: city.productName, seedNamespace: city.seedNamespace, dates });
}

export function validateSafeIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE.test(value)) throw new Error(`${field} must be a safe identifier`);
  return value;
}

export function validateDomain(value: unknown): string {
  if (typeof value !== 'string' || value.length > 253 || !value.includes('.') || !value.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw new Error('domain must be a hostname');
  }
  return value;
}

export function validateRepository(value: unknown): string {
  if (typeof value !== 'string') throw new Error('repository must be owner/name');
  const parts = value.split('/');
  if (parts.length !== 2 || !parts.every((part) => /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(part))) throw new Error('repository must be owner/name');
  return value;
}

export function validateDisplayString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be a non-empty string`);
  if (value.trim() !== value) throw new Error(`${field} must not have leading or trailing whitespace`);
  if (CONTROL_OR_FORMAT.test(value)) throw new Error(`${field} must not contain control or format characters`);
  return value;
}

export function validateGameCity(value: unknown): Readonly<GameCityConfig> {
  const city = exact(value, 'city', GAME_FIELDS);
  const dates = exact(city.dates, 'dates', DATE_FIELDS);
  if (typeof city.id !== 'string' || !SAFE.test(city.id)) throw new Error('id must be a safe city id');
  if (typeof city.seedNamespace !== 'string' || !SAFE.test(city.seedNamespace)) throw new Error('seedNamespace must be a safe identifier');
  const productName = validateDisplayString(city.productName, 'productName');
  for (const field of DATE_FIELDS) if (!validDate(dates[field])) throw new Error(`dates.${field} must be a valid YYYY-MM-DD date`);
  const [epoch, launch, spaced] = DATE_FIELDS.map((field) => dates[field] as string);
  if (!(epoch < launch && launch < spaced)) throw new Error('date order must be epoch, launch, spaced');
  bounded(epoch, spaced);
  return snapshotGameCity({ id: city.id, productName, seedNamespace: city.seedNamespace, dates: { epoch, launch, spaced } });
}

export function validateRuntimeCity(value: unknown): Readonly<RuntimeCityConfig> {
  const city = exact(value, 'city', RUNTIME_FIELDS);
  const game = validateGameCity({ id: city.id, productName: city.productName, seedNamespace: city.seedNamespace, dates: city.dates });
  const cityName = validateDisplayString(city.cityName, 'cityName');
  const domain = validateDomain(city.domain);
  const repository = validateRepository(city.repository);
  const storageNamespace = validateSafeIdentifier(city.storageNamespace, 'storageNamespace');
  return Object.freeze({ ...game, cityName, domain, repository, storageNamespace });
}

type AttributeRoot = { getAttribute(name: string): string | null };

export function bootstrapCityIdentity(root: AttributeRoot = document.documentElement): Readonly<StorageIdentity> {
  const id = root.getAttribute('data-city-id');
  const storageNamespace = root.getAttribute('data-storage-namespace');
  if (id === null) throw new Error('missing data-city-id');
  if (storageNamespace === null) throw new Error('missing data-storage-namespace');
  return Object.freeze({
    id: validateSafeIdentifier(id, 'data-city-id'),
    storageNamespace: validateSafeIdentifier(storageNamespace, 'data-storage-namespace'),
  });
}

export function validateScheduleDay(city: GameCityConfig, value: unknown): string {
  if (!validDate(value)) throw new Error('schedule day must be a valid YYYY-MM-DD date');
  bounded(city.dates.epoch, value);
  return value;
}

export function gameCityKey(city: GameCityConfig): string {
  return JSON.stringify([city.id, city.productName, city.seedNamespace, city.dates.epoch, city.dates.launch, city.dates.spaced]);
}
