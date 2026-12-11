import { closest, contains, distanceTo, gap, meanDistance, metersBetween, offset, radius } from './geo.mjs';
import { sv } from './text/sv.mts';
import { QUESTION_TYPE_NAMES } from './game-contract.mts';
import type { BuildInput, Built, Decoy, Geometry, Item, Kind, Option, Own, Position, Prompt, Result, Rng, Showing, Side, View } from '../types/game.ts';

type Choice = Built & { options: string[] };
type Neighbour = Choice & { from: Item, side: Side };
type Route = Choice & { from: Item, to: Item };

export const MAX_SCORE = 100;
export const NEAR_SCORE = 35;
const NEAR_FLOOR = 5;

const GRACE = { shape: 10, point: 100 };
const FALLOFF: Record<string, number> = { krog: 500, kafe: 500, street: 700, bridge: 700, museum: 700, other: 900 };

export const falloff = (target: Item): number => FALLOFF[target.category!] ?? FALLOFF[target.kind] ?? FALLOFF.other;

export const several = (it: { geometry?: Geometry }): boolean => it.geometry?.type === 'MultiPoint';

export function answerOf(q: Built): Geometry {
  if (!q.region) return q.target.geometry;
  const coordinates = (q.target.geometry.coordinates as Position[]).filter((c) => contains(q.region!.geometry, c));
  return { type: 'MultiPoint', coordinates };
}

export function distanceScore(meters: number, target: Item): number {
  const grace = target.geometry.type.endsWith('Point') ? GRACE.point : GRACE.shape;
  const over = Math.max(0, meters - grace);
  return Math.round(MAX_SCORE * Math.exp(-over / falloff(target)));
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

const REACH: Record<string, number> = { street: 60, bridge: 200, landmark: 200 };

export function tappedOn(items: Item[], point: Position, kind: Kind): Item | null {
  const sameKind = items.filter((it) => it.kind === kind);
  if (kind === 'area') return sameKind.find((it) => contains(it.geometry, point)) ?? null;
  let best: { it: Item, d: number } | null = null;
  for (const it of sameKind) {
    const d = distanceTo(it.geometry, point);
    if (d <= REACH[kind] && (!best || d < best.d)) best = { it, d };
  }
  return best?.it ?? null;
}

const NEAR_FALLOFF: Record<Kind, number> = { area: 400, street: 250, landmark: 150, bridge: 150 };

function nearMeters(target: Item, other: Option): number {
  if (target.kind === 'street') return meanDistance(other.geometry, target.geometry);
  const meters = Math.min(meanDistance(other.geometry, target.geometry), meanDistance(target.geometry, other.geometry));
  const size = Math.sqrt(radius(target.geometry, target.point) * radius(other.geometry, other.point));
  return meters / Math.max(1, size / NEAR_FALLOFF[target.kind]);
}

export function nearScore(target: Item, other?: Option | null): number {
  if (!other || other.kind !== target.kind || other.name === target.name) return 0;
  const meters = nearMeters(target, other);
  const score = Math.round(NEAR_SCORE * Math.exp(-meters / NEAR_FALLOFF[target.kind]));
  return score < NEAR_FLOOR ? 0 : score;
}

function shuffle<T>(list: T[], rng: Rng): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const CITY_MOST = 4;

const point = {
  input: 'map' as const,
  build({ target, rng, own }: { target: Item, rng?: Rng, own?: Own }): Built {
    const draw = own ? own(target.name) : rng;
    const regions = several(target) && draw ? target.regions ?? [] : [];
    if (!regions.length) return { target };
    if (target.geometry.coordinates.length <= CITY_MOST && draw!() < 0.5) return { target };
    return { target, region: regions[Math.floor(draw!() * regions.length)] };
  },
  prompt(q: Built): Prompt {
    const name = q.target.asked ?? q.target.name;
    return { title: sv.questions.pointPrompt(name, q.region?.name), detail: q.target.label };
  },
  showing: (q: Built): Showing[] => (q.region ? [{ item: q.region, named: true }] : []),
  view: (q: Built): View => (q.region ? { items: [q.region], context: 300 } : 'home'),
  grade(q: Built, tap: Position, items: Item[], street?: Option | null): Result {
    const hit = street === undefined ? tappedOn(items, tap, q.target.kind) : street;
    if (street && street.name === q.target.name) return { score: MAX_SCORE, tap, near: tap, distance: 0, hit: null };
    const { distance, point: near } = closest(answerOf(q), tap);
    const score = distanceScore(distance, q.target);
    const anywhere = q.region && closest(q.target.geometry, tap);
    const outside = anywhere && score < MAX_SCORE && anywhere.distance <= REACH.landmark && !contains(q.region!.geometry, anywhere.point);
    return {
      score,
      tap,
      near,
      distance,
      hit: hit && hit.name !== q.target.name && score < MAX_SCORE ? hit : null,
      ...(outside && { outside: true }),
    };
  },
};

const together = (a: Option, b: Option): boolean => contains(a.geometry, b.point) || contains(b.geometry, a.point);

const sameLabel = (target: Item) => (it: Option): boolean => (target.category ? it.category === target.category : it.label === target.label);

const decoy = (d: Decoy): Option => ({ ...d, kind: 'landmark', geometry: { type: 'Point', coordinates: d.point } });

const identify = {
  input: 'choice' as const,
  build({ target, items, rng, decoys = [] }: BuildInput): Choice | null {
    if (several(target)) return null;
    const nearest = (list: Option[]) => list.sort((a, b) => metersBetween(a.point, target.point) - metersBetween(b.point, target.point));
    const fits = (it: Option) => it.kind === target.kind && it.name !== target.name && !several(it) && !together(it, target);
    const kin = items.filter(fits);
    if (kin.length < 3) return null;
    const alike = (it: Option) => !target.category || it.category === target.category;
    const extra = target.kind === 'landmark' ? decoys.map(decoy).filter(fits) : [];
    const others = [
      ...nearest([...kin, ...extra].filter(alike)),
      ...nearest(kin.filter((it) => !alike(it))),
    ].slice(0, 7);
    const used = others.filter((it) => extra.includes(it));
    return {
      target,
      options: shuffle([target, ...others], rng).map((it) => it.name),
      ...(used.length && { decoys: used }),
      ...(!others.every(sameLabel(target)) && { mixed: true }),
    };
  },
  prompt: (q: Choice): Prompt => ({ title: sv.questions.identifyPrompt, detail: q.mixed ? undefined : q.target.label }),
  showing: (q: Choice): Showing[] => [{ item: q.target, named: false, role: 'ask' }],
  view: (q: Choice): View => ({ items: [q.target], context: 1500 }),
  grade(q: Choice, choice: string, items?: Item[]): Result {
    const picked = q.decoys?.find((it) => it.name === choice) ?? items?.find((it) => it.name === choice);
    const score = choice === q.target.name ? MAX_SCORE : nearScore(q.target, picked);
    return { score, choice, answer: q.target.name };
  },
};

const SIDES: Record<Side, [number, number]> = { norr: [0, 1], söder: [0, -1], öster: [1, 0], väster: [-1, 0] };

function towards(from: Item, to: Item, side: Side): boolean {
  const { east, north } = offset(from.point, to.point);
  const [x, y] = SIDES[side];
  const along = east * x + north * y;
  return along > 0.5 * Math.hypot(east, north);
}

const neighbour = {
  input: 'choice' as const,
  build({ target, items, rng, avoid }: BuildInput): Neighbour | null {
    const byName = new Map(items.map((it) => [it.name, it]));
    const sources = items.flatMap((from) => (Object.entries(from.beside ?? {}) as [Side, string][])
      .filter(([, name]) => name === target.name && !avoid.has(from.name))
      .map(([side]) => ({ from, side })));
    for (const { from, side } of shuffle(sources, rng)) {
      const adjacent = (from.neighbours ?? []).filter((n) => n !== target.name && byName.has(n)).map((n) => byName.get(n)!);
      const nearby = items
        .filter((it) => it.kind === 'area' && it.name !== from.name && it.name !== target.name && !adjacent.includes(it))
        .sort((a, b) => metersBetween(a.point, from.point) - metersBetween(b.point, from.point));
      const decoys = [...shuffle(adjacent, rng), ...nearby]
        .filter((it) => !towards(from, it, side))
        .slice(0, 3);
      if (decoys.length < 3) continue;
      return { target, from, side, options: shuffle([target, ...decoys], rng).map((it) => it.name) };
    }
    return null;
  },
  prompt: (q: Neighbour): Prompt => ({ title: sv.questions.neighbourPrompt(q.side, q.from.name), detail: q.target.label }),
  showing: (q: Neighbour): Showing[] => [{ item: q.from, named: true }, { item: q.target, named: false, role: 'ask' }],
  view: (q: Neighbour): View => ({ items: [q.from, q.target], context: 1200 }),
  grade(q: Neighbour, choice: string, items?: Item[]): Result {
    const picked = items?.find((it) => it.name === choice);
    const score = choice === q.target.name ? MAX_SCORE : nearScore(q.target, picked);
    return { score, choice, answer: q.target.name };
  },
};

const END_REACH = 150;
const ROUTE_MIN = 250;
const ROUTE_NEAR = END_REACH;
const END_RANK = ['torg', 'park', 'byggnad', 'scen', 'idrott', 'handel', 'bad', 'kyrka', 'museum'];

function ends(geometry: Geometry): { a: Position, b: Position, d: number } | null {
  const tips = ((geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates) as Position[][])
    .flatMap((line) => [line[0], line[line.length - 1]]);
  let best: { a: Position, b: Position, d: number } | null = null;
  for (let i = 0; i < tips.length; i++) {
    for (let j = i + 1; j < tips.length; j++) {
      const d = metersBetween(tips[i], tips[j]);
      if (!best || d > best.d) best = { a: tips[i], b: tips[j], d };
    }
  }
  return best;
}

function landmarkAt(end: Position, items: Item[], avoid: Set<string>): Item | null {
  const rank = (it: Item) => END_RANK.indexOf(it.category!);
  const near = items
    .filter((it) => it.kind === 'landmark' && rank(it) >= 0 && !several(it) && !avoid.has(it.name))
    .map((it) => ({ it, d: distanceTo(it.geometry, end) }))
    .filter((x) => x.d <= END_REACH)
    .sort((a, b) => rank(a.it) - rank(b.it) || a.d - b.d)[0];
  if (near) return near.it;
  return items.find((it) => it.kind === 'area' && !avoid.has(it.name) && contains(it.geometry, end)) ?? null;
}

const route = {
  input: 'choice' as const,
  build({ target, items, rng, avoid }: BuildInput): Route | null {
    const tips = ends(target.geometry);
    if (!tips || tips.d < ROUTE_MIN) return null;
    const from = landmarkAt(tips.a, items, avoid);
    const to = landmarkAt(tips.b, items, avoid);
    if (!from || !to || from === to || metersBetween(from.point, to.point) < ROUTE_MIN) return null;
    const fit = (it: Item) => gap(it.geometry, from.geometry) + gap(it.geometry, to.geometry);
    const own = fit(target);
    const joins = (it: Item) => gap(it.geometry, from.geometry) <= ROUTE_NEAR && gap(it.geometry, to.geometry) <= ROUTE_NEAR;
    if (items.some((it) => it.kind === 'street' && it !== target && joins(it) && fit(it) < own)) return null;
    const middle: Position = [(tips.a[0] + tips.b[0]) / 2, (tips.a[1] + tips.b[1]) / 2];
    const decoys = items
      .filter((it) => it.kind === 'street' && it.name !== target.name)
      .filter((it) => !joins(it))
      .sort((a, b) => distanceTo(a.geometry, middle) - distanceTo(b.geometry, middle))
      .slice(0, 3);
    if (decoys.length < 3) return null;
    const [a, b] = rng() < 0.5 ? [from, to] : [to, from];
    return {
      target,
      from: a,
      to: b,
      options: shuffle([target, ...decoys], rng).map((it) => it.name),
      ...(!decoys.every(sameLabel(target)) && { mixed: true }),
    };
  },
  prompt: (q: Route): Prompt => ({ title: sv.questions.routePrompt(q.from.name, q.to.name), detail: q.mixed ? undefined : q.target.label }),
  showing: (q: Route): Showing[] => [{ item: q.from, named: true }, { item: q.to, named: true }],
  view: (q: Route): View => ({ items: [q.from, q.to], context: 400 }),
  grade(q: Route, choice: string, items?: Item[]): Result {
    const picked = items?.find((it) => it.name === choice);
    const score = choice === q.target.name ? MAX_SCORE : nearScore(q.target, picked);
    return { score, choice, answer: q.target.name };
  },
};

export const TYPES = { point, identify, neighbour, route } satisfies Record<(typeof QUESTION_TYPE_NAMES)[number], unknown>;

export function readMore(item: Item, cityName: string): { text: string, href: string } | null {
  if (item.source) return { text: sv.questions.readMore.source, href: item.source };
  if (item.kind !== 'landmark') return null;
  return { text: sv.questions.readMore.maps, href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name}, ${cityName}`)}` };
}
