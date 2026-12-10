import { lasting, settled } from '/daily.mts';
import { metersBetween } from '/geo.mjs';
import { KIND_ONE } from '/bygg/names.ts';
import type { Hit, Ref, Tier } from '../types/builder.ts';
import type { Quiz } from '../types/data.ts';
import type { Item, Option, Position } from '../types/game.ts';

type Longlist = { categories: Record<string, { label: string, places: { name: string, lon: number, lat: number, inGame?: boolean, osm?: string }[] }> };
type PoolItem = Item & { tier: Tier, decoy: number, pool: true };

const SAME_PLACE = 50;

const load = (url: string): Promise<any> => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const [quiz, all, longlist, style]: [Quiz, Quiz | null, Longlist | null, any] = await Promise.all([
  load('/data/quiz.json'), load('/bygg/data/all.json'), load('/bygg/data/longlist.json'), load('/style.json'),
]);

export { all, style };
export const city = quiz.city;

const inCore = new Set(quiz.items.map((it) => it.name));
const listed = settled([...quiz.items, ...(all?.items ?? []).filter((it) => !inCore.has(it.name))]);
export const items = listed.filter((it) => inCore.has(it.name));
export const decoys = lasting(quiz.decoys ?? []);
export const core = new globalThis.Map(items.map((it) => [it.name, it]));
const others = listed.filter((it) => !inCore.has(it.name));
const tied = new Set((all?.items ?? []).flatMap((it) => it.osm ?? []));
export const known = new globalThis.Map<string, Hit>([...others.map((it): [string, Hit] => [it.name, { it, tier: 'out' }]), ...items.map((it): [string, Hit] => [it.name, { it, tier: 'core' }])]);
export const decoyItems = new globalThis.Map<string, Option>(decoys.map((d) => [d.name, { ...d, kind: 'landmark', geometry: { type: 'Point', coordinates: d.point } }]));

export const CATS: Record<string, string> = {};
export const pool = decoys.map((d): { name: string, cat: string, point: Position, tier: Tier, decoy: number } => ({ name: d.name, cat: d.category, point: d.point, tier: 'out', decoy: 1 }));
const curated = new Set([...known.keys()].map((n) => n.toLowerCase()));
const placed = new globalThis.Map<string, Position[]>();
for (const d of pool) placed.set(d.name.toLowerCase(), [...(placed.get(d.name.toLowerCase()) ?? []), d.point]);
for (const [cat, { label, places }] of Object.entries(longlist?.categories ?? {})) {
  CATS[cat] = label;
  for (const p of places) {
    const name = p.name.toLowerCase();
    const point: Position = [p.lon, p.lat];
    if (p.inGame || p.lat == null || curated.has(name) || (p.osm ?? '').split(',').some((id) => tied.has(id))) continue;
    if ((placed.get(name) ?? []).some((at) => metersBetween(at, point) < SAME_PLACE)) continue;
    placed.set(name, [...(placed.get(name) ?? []), point]);
    pool.push({ name: p.name, cat, point, tier: 'long', decoy: 0 });
  }
}
for (const { it } of known.values()) if (it.kind === 'landmark') CATS[it.category!] = it.label;
const poolItems = pool.map((p): PoolItem => ({
  name: p.name, kind: 'landmark', category: p.cat, label: CATS[p.cat], point: p.point,
  geometry: { type: 'Point', coordinates: p.point }, tier: p.tier, decoy: p.decoy, pool: true,
}));
export const sameAt = (a?: Position | null, b?: Position | null): boolean => (!a && !b) || Boolean(a && b && metersBetween(a, b) < 1);
export const sameRef = (a: Ref, b: Ref): boolean => a.target === b.target && sameAt(a.at, b.at);

export function find({ target, at }: Ref): Hit['it'] | null {
  if (at) return poolItems.find((p) => p.name === target && sameAt(p.point, at)) ?? null;
  return known.get(target)?.it ?? poolItems.find((p) => p.name === target) ?? null;
}

const coreCount = (test: (it: Item) => boolean): number => items.filter(test).length;
export const catOrder = Object.keys(CATS).sort((a, b) => coreCount((it) => it.category === b) - coreCount((it) => it.category === a) || CATS[a].localeCompare(CATS[b], 'sv'));
export const things = [
  ...[...known.values()].map(({ it, tier }) => ({ tier, kind: it.kind, cat: it.kind === 'landmark' ? it.category : null })),
  ...pool.map((p) => ({ tier: p.tier, kind: 'landmark', cat: p.cat })),
];

export const fold = (text: string): string => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export const labelOf = (it: Item): string => it.label ?? KIND_ONE[it.kind];

export const everything: Hit[] = [...[...known.values()].map(({ it, tier }) => ({ it, tier })), ...poolItems.map((it) => ({ it, tier: it.tier }))];
