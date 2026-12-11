import { contains, metersBetween } from '../../../src/app/geo.mjs';
import { PLACE_LABEL, curatedOf, placesOf } from './places.mts';
import { roundCoords } from './shapes.mts';
import type { Decoy, Item } from '../../../src/types/game.ts';
import type { Bounds, Candidate, Inputs, PlaceEntry } from '../../../src/types/data.ts';
import type { Game } from './assemble.mts';
import type { Version } from './places.mts';

type Live = { it: Item, osm: string[], ties: boolean };
type World = {
  asked: Item[],
  items: Item[],
  named: string[],
  versions: Map<string, Version[]>,
  placeByName: Map<string, PlaceEntry>,
  curated: Set<string>,
  longlist: Inputs['longlist'],
  bbox: Bounds,
};

const DECOY_KINDS: Record<string, string[] | ((kind: string) => boolean)> = {
  kyrka: ['christian'],
  scen: ['theatre', 'cinema', 'arts_centre', 'music_venue', 'events_venue', 'nightclub'],
  krog: ['restaurant', 'pub', 'bar'],
  kafe: ['cafe', 'ice_cream', 'confectionery', 'pastry', 'cafe;bar'],
  byggnad: (kind) => kind !== 'church',
};
const DECOY_SKIP = new Set([
  'Friskis & Svettis', 'Nudism beach', 'Ribersborgs hundbadplats', 'itrim', 'Improv!', 'Rusta', 'ÖoB', 'Tintin',
]);
const DECOY_SAME_M = 50;
const DECOY_PER_PLACE = 10;

const fits = (category: string, kind: string): boolean => {
  const rule = DECOY_KINDS[category];
  return !rule || (typeof rule === 'function' ? rule(kind) : rule.includes(kind));
};
const several = (it: Item): boolean => it.geometry.type === 'MultiPoint';
const osmIds = (p: Candidate): string[] => p.osm?.split(',') ?? [];

function placesOn(day: string, { asked, versions, placeByName, curated }: World): Live[] {
  return asked.filter((it) => !it.since || it.since <= day).map((it) => {
    const version = (versions.get(it.name) ?? []).findLast((v) => v.on <= day);
    return { it: version?.item ?? it, osm: version?.osm ?? placeByName.get(it.name)!.osm ?? [], ties: Boolean(it.since || version || !curated.has(it.name)) };
  });
}

function poolAt(live: Live[], { items, named, longlist, bbox }: World): Decoy[] {
  const { west, south, east, north } = bbox;
  const playing = new Set(live.map(({ it }) => it.name));
  const waiting = new Set(items.filter((it) => it.kind === 'landmark' && !playing.has(it.name)).map((it) => it.name));
  const taken = new Set([...playing, ...named].map((name) => name.toLowerCase()));
  const tied = new Set(live.filter((p) => p.ties).flatMap((p) => p.osm));
  const pool: Decoy[] = [];
  for (const [category, { places }] of Object.entries(longlist.categories)) {
    if (!PLACE_LABEL[category]) continue;
    for (const p of places) {
      if (p.lat == null || (p.inGame && !waiting.has(p.inGame)) || DECOY_SKIP.has(p.name) || taken.has(p.name.toLowerCase()) || !fits(category, p.kind)) continue;
      if (p.lon! < west || p.lon! > east || p.lat < south || p.lat > north) continue;
      if (osmIds(p).some((id) => tied.has(id))) continue;
      const point = roundCoords([p.lon!, p.lat]);
      if (live.some(({ it }) => !several(it) && it.category === category && metersBetween(it.point, point) < DECOY_SAME_M)) continue;
      taken.add(p.name.toLowerCase());
      pool.push({ name: p.name, category, point });
    }
  }
  return pool;
}

function decoysAt(day: string, world: World): Set<Decoy> {
  const live = placesOn(day, world);
  const pool = poolAt(live, world);
  const picked = new Set<Decoy>();
  for (const { it } of live.filter((p) => !several(p.it))) {
    pool
      .filter((d) => d.category === it.category && !contains(it.geometry, d.point))
      .sort((a, b) => metersBetween(a.point, it.point) - metersBetween(b.point, it.point))
      .slice(0, DECOY_PER_PLACE)
      .forEach((d) => picked.add(d));
  }
  return picked;
}

function spansOf(turns: string[], world: World): { d: Decoy, on: number[] }[] {
  const spans = new Map<string, { d: Decoy, on: number[] }>();
  turns.forEach((day, n) => {
    for (const d of decoysAt(day, world)) {
      const key = JSON.stringify(d);
      if (!spans.has(key)) spans.set(key, { d, on: [] });
      spans.get(key)!.on.push(n);
    }
  });
  return [...spans.values()];
}

export function decoysFor({ items, core, versions, named }: Game, docs: Inputs, everything: boolean): { decoys: Decoy[], dates: number } {
  const asked = items.filter((it) => it.kind === 'landmark' && (everything || core.has(it.name)));
  const placeByName = new Map(placesOf(docs.places, docs.pending).map((p) => [p.name, p]));
  const world = { asked, items, named, versions, placeByName, curated: curatedOf(docs.places), longlist: docs.longlist, bbox: docs.bbox.bbox };
  const dated = asked.flatMap((it) => [it.since, ...(versions.get(it.name) ?? []).map((v) => v.on)]).filter(Boolean) as string[];
  const turns = ['', ...new Set(dated.sort())];
  const decoys: Decoy[] = [];
  for (const { d, on } of spansOf(turns, world)) {
    on.forEach((n, i) => {
      if (i > 0 && on[i - 1] === n - 1) return;
      let last = n;
      while (on.includes(last + 1)) last++;
      decoys.push({ ...d, ...(n > 0 && { since: turns[n] }), ...(last + 1 < turns.length && { until: turns[last + 1] }) });
    });
  }
  const order = (d: Decoy) => `${d.name}\u0000${d.since ?? ''}`;
  decoys.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  return { decoys, dates: turns.length - 1 };
}
