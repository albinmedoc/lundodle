import type { StorageIdentity } from '../types/city.ts';

export type StorageKeys = {
  save: string;
  posted: string;
  builder: string;
  player: string;
  rescued: string;
  greeted: string;
  mapCache: string;
};

export function storageKeys({ id, storageNamespace }: StorageIdentity): Readonly<StorageKeys> {
  const legacy = id === 'malmo' && storageNamespace === 'malmodle';
  const prefix = legacy ? storageNamespace : `city:${storageNamespace}`;
  return Object.freeze({
    save: legacy ? prefix : `${prefix}:save`,
    posted: legacy ? `${prefix}-posted` : `${prefix}:posted`,
    builder: legacy ? `${prefix}-builder` : `${prefix}:builder`,
    player: legacy ? `${prefix}-player` : `${prefix}:player`,
    rescued: legacy ? `${prefix}-rescued` : `${prefix}:rescued`,
    greeted: legacy ? `${prefix}-greeted` : `${prefix}:greeted`,
    mapCache: id === 'malmo' && legacy ? 'malmo-map' : `city:${id}:${storageNamespace}:map`,
  });
}

const VERSION = '[0-9a-f]{12}';

export function rescueCacheNames(identity: StorageIdentity, names: string[]): string[] {
  const code = identity.id === 'malmo' ? new RegExp(`^malmo-code-${VERSION}$`) : new RegExp(`^city:${identity.id}:code:${VERSION}$`);
  const steady = identity.id === 'malmo' ? 'malmo-steady' : `city:${identity.id}:steady`;
  return names.filter((name) => code.test(name) || name === steady);
}

const LEGACY_BUILDER_PREFIX = 'malmodle-bygg';
export const DRAFT_KEY = LEGACY_BUILDER_PREFIX;
export const GUIDE_KEY = `${LEGACY_BUILDER_PREFIX}-riktlinjer`;
export const VIEW_KEY = `${LEGACY_BUILDER_PREFIX}-visa`;

const PLAYER = /^[0-9a-f]{32}$/;
const box = (session: boolean): Storage => (session ? sessionStorage : localStorage);

export function readText(key: string, session = false): string | null {
  try { return box(session).getItem(key); } catch { return null; }
}

export function writeText(key: string, value: string, session = false): boolean {
  try { box(session).setItem(key, value); return true; } catch { return false; }
}

export function forget(key: string, session = false): void {
  try { box(session).removeItem(key); } catch {}
}

export function readJson(key: string): any {
  try { return JSON.parse(localStorage.getItem(key)!); } catch { return null; }
}

export function writeJson(key: string, value: unknown): boolean {
  try { return writeText(key, JSON.stringify(value)); } catch { return false; }
}

const sessionPlayers = new Map<string, string>();

export function playerId(identity: StorageIdentity): string {
  const { player } = storageKeys(identity);
  const id = readText(player);
  if (id && PLAYER.test(id)) return id;
  const fresh = sessionPlayers.get(player) ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!writeText(player, fresh)) sessionPlayers.set(player, fresh);
  return fresh;
}
