import { MAX_SCORE, TYPES } from './questions.mts';
import { SET_SIZE } from './game-contract.mts';
import { sv } from './text/sv.mts';
import { gameCityKey, snapshotGameCity, validateScheduleDay } from './city.mts';
import type { Built, Decoy, Item, Kind, Made, MadeDay, Own, Question, Result, Rng, Slot, TypeName } from '../types/game.ts';
import type { GameCityConfig } from '../types/city.ts';

type Group = 'area' | 'street' | 'place';
type DeckName = 'area' | 'street' | 'food' | 'place';
type Planned = { group: Group, deck: DeckName, type: TypeName };
type Tally = Record<DeckName, number>;
type Deck = { size: number, at: (n: number) => Item };
type Dealt = { slots: Planned[] | null, targets: (Item | null)[] };
type Era = { decks: Record<DeckName, Deck>, cursor: (key: string) => Tally, deal: (key: string) => { slots: Planned[], targets: Item[] } };
type Mix = { point: [number, number], identify: [number, number], special: [number, number], type: TypeName };
type Band = 'green' | 'yellow' | 'orange' | 'red';
type Named = { target: { name: string } };
type VerdictKey = keyof typeof sv.daily.verdict.copy;

export const SPLITS = [
  { area: 4, street: 2, place: 4, weight: 4 },
  { area: 3, street: 2, place: 5, weight: 1 },
  { area: 3, street: 3, place: 4, weight: 1 },
  { area: 4, street: 1, place: 5, weight: 1 },
  { area: 4, street: 3, place: 3, weight: 1 },
  { area: 5, street: 1, place: 4, weight: 1 },
  { area: 5, street: 2, place: 3, weight: 1 },
];

export { SET_SIZE } from './game-contract.mts';

export const GROUP: Record<Kind, Group> = { area: 'area', street: 'street', landmark: 'place', bridge: 'place' };

const food = (it: Item): boolean => it.kind === 'landmark' && it.category === 'krog' && !it.apart;

export const DECKS: Record<DeckName, (it: Item) => boolean> = {
  area: (it) => it.kind === 'area',
  street: (it) => it.kind === 'street',
  food,
  place: (it) => GROUP[it.kind] === 'place' && !food(it),
};

const FOOD_SHARE = 0.2;
const APART_GAP = 6;
const SPACING = 0.75;
export const SHOWN_GAP = 3;

export const MIXES: Record<'area' | 'street', Mix> = {
  area: { point: [1, 3], identify: [1, 2], special: [0, 1], type: 'neighbour' },
  street: { point: [1, 3], identify: [0, 2], special: [0, 1], type: 'route' },
};

export function dateKey(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function random(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rng: Rng): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function weighted<T extends { weight?: number }>(list: T[], rng: Rng): T {
  let roll = rng() * list.reduce((sum, x) => sum + (x.weight ?? 1), 0);
  for (const x of list) {
    roll -= x.weight ?? 1;
    if (roll < 0) return x;
  }
  return list[0];
}

function mixFor(group: Group, n: number, rng: Rng): TypeName[] {
  if (group === 'place') {
    const identify = n >= 5 && rng() < 0.5 ? 2 : 1;
    return [...Array(n - identify).fill('point'), ...Array(identify).fill('identify')];
  }
  const m = MIXES[group];
  const options: { p: number, i: number, sp: number }[] = [];
  for (let p = m.point[0]; p <= m.point[1]; p++) {
    for (let i = m.identify[0]; i <= m.identify[1]; i++) {
      const sp = n - p - i;
      if (sp >= m.special[0] && sp <= m.special[1]) options.push({ p, i, sp });
    }
  }
  const { p, i, sp } = options.length ? options[Math.floor(rng() * options.length)] : { p: n, i: 0, sp: 0 };
  return [...Array(p).fill('point'), ...Array(i).fill('identify'), ...Array(sp).fill(m.type)];
}

export function plan(rng: Rng): Planned[] {
  const split = weighted(SPLITS, rng);
  const slots: Planned[] = [];
  for (const group of ['area', 'street', 'place'] as const) {
    for (const type of shuffle(mixFor(group, split[group], rng), rng)) {
      const deck = group === 'place' ? (rng() < FOOD_SHARE ? 'food' : 'place') : group;
      slots.push({ group, deck, type });
    }
  }
  const first = slots.findIndex((x) => x.group === 'area' && x.type === 'point');
  const [lead] = slots.splice(first, 1);
  return [lead, ...shuffle(slots, rng)];
}

const dayRandom = (city: GameCityConfig, key: string): Rng => random(hash(`${city.seedNamespace}:plan:${key}`));

const utc = (key: string): number => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const dayCount = (from: string, to: string): number => Math.max(0, Math.round((utc(to) - utc(from)) / 86400000));

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = utc(from); t < utc(to); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export const issue = (city: GameCityConfig, key: string): number => dayCount(city.dates.launch, validateScheduleDay(city, key)) + 1;

const tallies = new Map<string, Tally[]>();

function dealt(city: GameCityConfig, key: string): Tally {
  const cacheKey = gameCityKey(city);
  if (!tallies.has(cacheKey)) tallies.set(cacheKey, [Object.fromEntries(Object.keys(DECKS).map((d) => [d, 0])) as Tally]);
  const tally = tallies.get(cacheKey)!;
  const at = dayCount(city.dates.epoch, key);
  while (tally.length <= at) {
    const count = { ...tally[tally.length - 1] };
    for (const slot of plan(dayRandom(city, laterKey(city.dates.epoch, tally.length - 1)))) count[slot.deck] += 1;
    tally.push(count);
  }
  return { ...tally[at] };
}

function deck(city: GameCityConfig, items: Item[], name: DeckName): Deck {
  const cards = items.filter(DECKS[name]).sort((a, b) => (a.name < b.name ? -1 : 1));
  const rounds = new Map<number, Item[]>();
  const round = (r: number): Item[] => {
    if (!rounds.has(r)) {
      const order = shuffle(cards, random(hash(`${city.seedNamespace}:deck:${name}:${r}`)));
      for (let i = 0; i < order.length; i++) {
        const clash = (it: Item) => order.slice(Math.max(0, i - APART_GAP + 1), i).some((o) => o.apart && o.apart === it.apart);
        if (!order[i].apart || !clash(order[i])) continue;
        const j = order.findIndex((it, k) => k > i && (!it.apart || !clash(it)));
        if (j > 0) [order[i], order[j]] = [order[j], order[i]];
      }
      rounds.set(r, order);
    }
    return rounds.get(r)!;
  };
  return { size: cards.length, at: (n) => round(Math.floor(n / cards.length))[n % cards.length] };
}

function drawn(city: GameCityConfig, items: Item[], key: string, decks: Record<DeckName, Deck>): { slots: Planned[], targets: (Item | null)[] } {
  const slots = plan(dayRandom(city, key));
  const next = dealt(city, key);
  const taken = new Set<string>();
  const apartTaken = new Set<string>();
  const fits = (it: Item) => it && !taken.has(it.name) && !(it.apart && apartTaken.has(it.apart));
  const draw = (name: DeckName): Item | null => {
    const d = decks[name].size ? decks[name] : decks.place;
    const from = d === decks[name] ? name : 'place';
    for (let tries = 0; tries < d.size * 2; tries++) {
      const it = d.at(next[from]++);
      if (fits(it)) return it;
    }
    return null;
  };
  const targets = slots.map((slot) => {
    const it = draw(slot.deck);
    if (it) { taken.add(it.name); if (it.apart) apartTaken.add(it.apart); }
    return it;
  });
  return { slots, targets };
}

function spacedRound(before: Item[], rng: Rng): Item[] {
  const n = before.length;
  const wait = Math.ceil(n * SPACING);
  const left = before.map((card, p) => ({ card, ready: Math.max(0, p - (n - wait)) }));
  const groups = new Map<string, number>();
  for (const { card } of left) if (card.apart) groups.set(card.apart, (groups.get(card.apart) ?? 0) + 1);
  const out: Item[] = [];
  for (let q = 0; q < n; q++) {
    const tail = out.length >= APART_GAP - 1 ? out.slice(1 - APART_GAP) : [...before.slice(before.length - (APART_GAP - 1 - out.length)), ...out];
    const lately = new Set(tail.map((o) => o.apart).filter(Boolean));
    const fits = left.filter((x) => !lately.has(x.card.apart));
    const ready = fits.filter((x) => x.ready <= q);
    const due = fits.filter((x) => x.card.apart && (groups.get(x.card.apart)! - 1) * APART_GAP >= n - q - 1);
    const pool = due.length ? due : ready.length ? ready : fits.length ? [fits.reduce((a, b) => (b.ready < a.ready ? b : a))] : left;
    const pick = pool[Math.floor(rng() * pool.length)];
    out.push(pick.card);
    left.splice(left.indexOf(pick), 1);
    if (pick.card.apart) groups.set(pick.card.apart, groups.get(pick.card.apart)! - 1);
  }
  return out;
}

function spacedDeck(city: GameCityConfig, cards: Item[], name: string, before: Item[]): Deck {
  const rounds: Item[][] = [];
  const round = (r: number): Item[] => {
    while (rounds.length <= r) {
      const prev = rounds.length ? rounds[rounds.length - 1] : before;
      rounds.push(spacedRound(prev, random(hash(`${city.seedNamespace}:spaced:${name}:${rounds.length}`))));
    }
    return rounds[r];
  };
  return { size: cards.length, at: (n) => round(Math.floor(n / cards.length))[n % cards.length] };
}

export const inPlay = (items: Item[], key: string): Item[] => items.filter((it) => !it.since || it.since <= key);

function asOf(it: Item, key: string): Item {
  if (!it.changes) return it;
  const change = it.changes.findLast((c) => c.on <= key);
  const { changes, ...base } = it;
  if (!change) return base;
  const { on, ...fields } = change;
  return { ...base, ...fields };
}

export const onDay = (items: Item[], key: string): Item[] => items.map((it) => asOf(it, key));

function grouped(items: Item[]): Item[] {
  const groups = new Set(items.map((it) => it.apart).filter(Boolean));
  return items.map((it) => (!it.apart && groups.has(it.name) ? { ...it, apart: it.name } : it));
}

export const decoysOn = (decoys: Decoy[], key: string): Decoy[] => decoys.filter((d) => (!d.since || d.since <= key) && (!d.until || key < d.until));

export const lasting = (decoys: Decoy[]): Decoy[] => decoys.filter((d) => !d.until);

export const settled = (items: Item[]): Item[] => grouped(items.map((it) => asOf(it, it.changes?.at(-1)!.on!)));

function spread<T>(old: T[], fresh: T[]): T[] {
  const out: T[] = [];
  let f = 0;
  for (let i = 0; i < old.length + fresh.length; i++) {
    const due = Math.round(((i + 1) * fresh.length) / (old.length + fresh.length));
    out.push(f < due ? fresh[f++] : old[i - f]);
  }
  return out;
}

const NONE: Made = Object.freeze({});

export const makeQuestion = (type: TypeName, seed: number, target: Item, items: Item[], decoys: Decoy[], avoid: Set<string>): Built | null => TYPES[type].build({ target, items, rng: random(seed), avoid, decoys, own: () => random(seed) });

function madeSet(key: string, slots: Slot[], items: Item[], decoys: Decoy[]): Question[] {
  const byName = new Map(items.map((it) => [it.name, it]));
  const avoid = new Set(slots.map((s) => s.target));
  const set = slots.filter((s) => byName.has(s.target)).map(({ target, type, seed }) => {
    const it = byName.get(target)!;
    const q = makeQuestion(type, seed, it, items, decoys, avoid);
    const built: Question = q ? { type, ...q } : { type: 'point', ...TYPES.point.build({ target: it, own: () => random(seed) }) };
    for (const shown of [built.from, built.to]) if (shown) avoid.add(shown.name);
    return built;
  });
  const most = Math.max(0, ...set.map((q) => q.options?.length ?? 0));
  const places = shuffle([...Array(most).keys()], random(hash(key)));
  const taken = new Set<number>();
  for (const q of set) {
    if (!q.options) continue;
    const fits = places.filter((p) => p < q.options!.length);
    const at = fits.find((p) => !taken.has(p)) ?? fits[0];
    taken.add(at);
    const rest = shuffle(q.options.filter((name) => name !== q.target.name), random(hash(`${key}:${q.target.name}`)));
    q.options = [...rest.slice(0, at), q.target.name, ...rest.slice(at)];
  }
  return set;
}

function timeline(city: GameCityConfig, items: Item[], made: Made) {
  const { spaced } = city.dates;
  const madeOn = (key: string): MadeDay | null => (key > spaced && made[key]) || null;
  const afterMade = Object.keys(made).filter(madeOn).map((d) => laterKey(d, 1));
  const starts = [...new Set([spaced, ...items.map((it) => it.since).filter((d) => d && d > spaced), ...afterMade])].sort() as string[];
  const eraOf = (key: string): string => (key < spaced ? '' : starts.findLast((s) => s <= key)!);
  const turns = [...new Set(items.flatMap((it) => (it.changes ?? []).map((c) => c.on)))].sort();
  const turnOf = (key: string): string => turns.findLast((t) => t <= key) ?? '';
  const pools = new Map<string, { list: Item[], byName: Map<string, Item> }>();
  const version = (key: string) => {
    const era = eraOf(key);
    const turn = turnOf(key);
    const id = `${era}|${turn}`;
    if (!pools.has(id)) {
      const list = grouped(onDay(era ? inPlay(items, era) : items.filter((it) => !it.since), turn));
      pools.set(id, { list, byName: new Map(list.map((it) => [it.name, it])) });
    }
    return pools.get(id)!;
  };
  return { madeOn, starts, eraOf, version };
}

function lastShown(city: GameCityConfig, items: Item[], made: Made, start: string, dealtOn: (day: string) => Item[]): (it: Item) => string {
  const last = new Map<string, string>();
  for (const day of daysBetween(city.dates.launch, start)) {
    const shown: Built[] = day >= laterKey(start, -SHOWN_GAP) ? dailySet(city, items, day, [], made) : dealtOn(day).map((target) => ({ target }));
    for (const q of shown) for (const it of [q.target, q.from, q.to]) if (it) last.set(it.name, day);
  }
  return (it) => last.get(it.name) ?? '';
}

function eraDecks(city: GameCityConfig, cards: Item[], start: string, prev: Era | null, remade: boolean, asked: (it: Item) => string): { decks: Record<DeckName, Deck>, carried: Tally } {
  const decks = {} as Record<DeckName, Deck>;
  const carried = {} as Tally;
  for (const name of Object.keys(DECKS) as DeckName[]) {
    const mine = cards.filter(DECKS[name]).sort((a, b) => (a.name < b.name ? -1 : 1));
    const fresh = prev ? mine.filter((it) => it.since === start) : [];
    if (prev && !fresh.length && !remade) {
      decks[name] = prev.decks[name];
      carried[name] = prev.cursor(start)[name];
      continue;
    }
    const old = mine.filter((it) => !fresh.includes(it)).sort((a, b) => (asked(a) < asked(b) ? -1 : asked(a) > asked(b) ? 1 : 0));
    decks[name] = spacedDeck(city, mine, prev ? `${name}:${start}` : name, spread(old, fresh));
    carried[name] = 0;
  }
  return { decks, carried };
}

function eraFrom(city: GameCityConfig, start: string, decks: Record<DeckName, Deck>, carried: Tally): Era {
  const deckOf = (name: DeckName): DeckName => (decks[name].size ? name : 'place');
  const counts = [carried];
  const cursor = (key: string): Tally => {
    const at = dayCount(start, key);
    while (counts.length <= at) {
      const next = { ...counts[counts.length - 1] };
      for (const slot of plan(dayRandom(city, laterKey(start, counts.length - 1)))) next[deckOf(slot.deck)] += 1;
      counts.push(next);
    }
    return { ...counts[at] };
  };
  const deal = (key: string) => {
    const slots = plan(dayRandom(city, key));
    const next = cursor(key);
    const targets = slots.map((slot) => {
      const name = deckOf(slot.deck);
      return decks[name].at(next[name]++);
    });
    return { slots, targets };
  };
  return { decks, cursor, deal };
}

function dealer(city: GameCityConfig, items: Item[], made: Made) {
  const { madeOn, starts, eraOf, version } = timeline(city, items, made);
  const pool = (key: string): Item[] => version(key).list;
  const days = new Map<string, Dealt>();
  const shuffled = Object.fromEntries((Object.keys(DECKS) as DeckName[]).map((d) => [d, deck(city, pool(''), d)])) as Record<DeckName, Deck>;
  const on = (key: string): Dealt => {
    if (!days.has(key)) {
      const now = version(key).byName;
      if (madeOn(key)) {
        days.set(key, { slots: null, targets: madeOn(key)!.slots.map((s) => now.get(s.target) ?? null) });
        return days.get(key)!;
      }
      const { slots, targets } = key < city.dates.spaced ? drawn(city, pool(key), key, shuffled) : era(eraOf(key)).deal(key);
      days.set(key, { slots, targets: targets.map((it) => it && (now.get(it.name) ?? it)) });
    }
    return days.get(key)!;
  };
  const eras = new Map<string, Era>();
  const era = (start: string): Era => {
    if (eras.has(start)) return eras.get(start)!;
    const asked = lastShown(city, items, made, start, (day) => on(day).targets.filter(Boolean) as Item[]);
    const prev = start === city.dates.spaced ? null : era(starts[starts.indexOf(start) - 1]);
    const { decks, carried } = eraDecks(city, pool(start), start, prev, Boolean(madeOn(laterKey(start, -1))), asked);
    const it = eraFrom(city, start, decks, carried);
    eras.set(start, it);
    return it;
  };
  const ahead = (from: string, key: string) => (eraOf(from) === eraOf(key) && !madeOn(key) ? on(key) : era(eraOf(from)).deal(key)).targets.filter(Boolean) as Item[];
  return { on, pool, ahead, madeOn };
}

const dealers = new Map<string, WeakMap<Item[], WeakMap<Made, ReturnType<typeof dealer>>>>();

function dealerFor(city: GameCityConfig, items: Item[], made = NONE) {
  const key = gameCityKey(city);
  if (!dealers.has(key)) dealers.set(key, new WeakMap());
  const byItems = dealers.get(key)!;
  if (!byItems.has(items)) byItems.set(items, new WeakMap());
  const byMade = byItems.get(items)!;
  if (!byMade.has(made)) byMade.set(made, dealer(snapshotGameCity(city), items, made));
  return byMade.get(made)!;
}

const names = (targets: (Item | null)[]) => new Set(targets.filter(Boolean).map((it) => it!.name));

export function targetsOn(city: GameCityConfig, items: Item[], key: string, made = NONE): Item[] {
  validateScheduleDay(city, key);
  return dealerFor(city, items, made).on(key).targets.filter(Boolean) as Item[];
}

export function dailySet(city: GameCityConfig, items: Item[], key: string, decoys: Decoy[] = [], made = NONE): Question[] {
  validateScheduleDay(city, key);
  const { on, pool, ahead, madeOn } = dealerFor(city, items, made);
  const { slots, targets } = on(key);
  const today = decoysOn(decoys, key);
  if (madeOn(key)) return madeSet(key, madeOn(key)!.slots, pool(key), today);
  const avoid = names(targets);
  if (key >= city.dates.spaced) {
    for (let n = 1; n <= SHOWN_GAP; n++) {
      for (const it of ahead(key, laterKey(key, n))) avoid.add(it.name);
      for (const it of targetsOn(city, items, laterKey(key, -n), made)) avoid.add(it.name);
    }
  }
  const own = (name: string) => random(hash(`${city.seedNamespace}:${key}:${name}`));
  return assemble(slots!, [...targets], pool(key), random(hash(`${city.seedNamespace}:${key}`)), avoid, today, own);
}

function assemble(slots: { group: Group, type: TypeName }[], targets: (Item | null)[], items: Item[], rng: Rng, avoid: Set<string>, decoys: Decoy[], own: Own): Question[] {
  const questions: Question[] = [];
  slots.forEach((slot, i) => {
    if (!targets[i]) return;
    let q: Built | null = TYPES[slot.type].build({ target: targets[i], items, rng, avoid, decoys, own });
    for (let j = i + 1; !q && j < slots.length; j++) {
      if (slots[j].group !== slot.group || !targets[j]) continue;
      q = TYPES[slot.type].build({ target: targets[j]!, items, rng, avoid, decoys, own });
      if (q) [targets[i], targets[j]] = [targets[j], targets[i]];
    }
    const type = q ? slot.type : 'point';
    q ??= TYPES.point.build({ target: targets[i]!, own });
    for (const shown of [q.from, q.to]) if (shown) avoid.add(shown.name);
    questions.push({ type, ...q });
  });
  return questions;
}

const among = (...categories: string[]) => (it: Item): boolean => it.kind === 'landmark' && categories.includes(it.category!);

export const PRACTICE: { id: string, label: string, group: Group, has: (it: Item) => boolean }[] = [
  { id: 'area', label: 'Stadsdelar', group: 'area', has: (it) => it.kind === 'area' },
  { id: 'street', label: 'Gator', group: 'street', has: (it) => it.kind === 'street' },
  { id: 'park', label: 'Parker', group: 'place', has: among('park') },
  { id: 'krog', label: 'Krogar', group: 'place', has: among('krog') },
  { id: 'kafe', label: 'Kaféer & handel', group: 'place', has: among('kafe', 'handel') },
  { id: 'byggnad', label: 'Byggnader & kyrkor', group: 'place', has: among('byggnad', 'kyrka', 'museum', 'skola', 'konst') },
  { id: 'scen', label: 'Scener', group: 'place', has: among('scen') },
  { id: 'torg', label: 'Torg & broar', group: 'place', has: (it) => it.kind === 'bridge' || among('torg', 'vatten', 'omrade')(it) },
  { id: 'idrott', label: 'Idrott & bad', group: 'place', has: among('idrott', 'bad') },
];

export const PRACTICE_SIZE = 10;
export const SOON_DAYS = 14;
export const SOON_SHARE = 5;

export function laterKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const FRIDAY = 5;

export const guestDay = (key: string): string => (new Date(`${key}T00:00Z`).getUTCDay() === FRIDAY ? 'Gästfredag' : 'Gästdag');

export function upcoming(city: GameCityConfig, items: Item[], key: string, days = SOON_DAYS, made = NONE): Map<string, number> {
  validateScheduleDay(city, key);
  const soon = new Map<string, number>();
  for (let n = days; n >= 1; n--) for (const it of targetsOn(city, items, laterKey(key, n), made)) soon.set(it.name, n);
  return soon;
}

export function practiceSet(city: GameCityConfig, all: Item[], { key, category, seed, decoys = [], made = NONE }: { key: string, category: string, seed: number, decoys?: Decoy[], made?: Made }): Question[] {
  validateScheduleDay(city, key);
  const items = dealerFor(city, all, made).pool(key);
  const kind = PRACTICE.find((c) => c.id === category)!;
  const pool = items.filter(kind.has).sort((a, b) => (a.name < b.name ? -1 : 1));
  const soon = upcoming(city, all, key, SOON_DAYS, made);
  const today = names(targetsOn(city, all, key, made));
  const rng = random(seed);
  const coming = shuffle(pool.filter((it) => soon.has(it.name)), rng)
    .sort((a, b) => soon.get(a.name)! - soon.get(b.name)!)
    .slice(0, SOON_SHARE);
  const later = shuffle(pool.filter((it) => !soon.has(it.name) && !today.has(it.name)), rng);
  const rest = shuffle(pool.filter((it) => !coming.includes(it) && !later.includes(it)), rng);
  const targets = shuffle([...coming, ...later, ...rest].slice(0, PRACTICE_SIZE), rng);
  const half = Math.ceil(targets.length / 2);
  const mix = [...mixFor(kind.group, half, rng), ...mixFor(kind.group, targets.length - half, rng)];
  const slots = shuffle(mix, rng).map((type) => ({ group: kind.group, type }));
  const own = (name: string) => random(hash(`practice:${seed}:${name}`));
  return assemble(slots, targets, items, rng, new Set(targets.map((it) => it.name)), decoysOn(decoys, key), own);
}

export function band(score: number): Band {
  if (score >= MAX_SCORE) return 'green';
  if (score >= 80) return 'yellow';
  if (score >= 40) return 'orange';
  return 'red';
}

export const BAND_COLORS = { green: '#2e9e4f', yellow: '#f2c230', orange: '#f08a24', red: '#db3a2f' };

const SQUARES: Record<Band, string> = { green: '🟩', yellow: '🟨', orange: '🟧', red: '🟥' };
export function square(score: number): string {
  return SQUARES[band(score)];
}

export function shareText(city: GameCityConfig, { key, scores, url }: { key: string, scores: number[], url?: string }): string {
  const total = scores.reduce((sum, s) => sum + s, 0);
  return sv.daily.shareResult(city.productName, key, total, scores.length * MAX_SCORE, scores.map(square).join(''), url);
}

const VERDICTS: [number, VerdictKey][] = [
  [0.9, 'excellent'],
  [0.7, 'great'],
  [0.5, 'good'],
  [0.3, 'progress'],
  [0, 'practice'],
];

export function verdict(total: number, max: number, daily?: boolean): string {
  const [share, key] = VERDICTS.find(([least]) => total / max >= least)!;
  return sv.daily.verdict.format(sv.daily.verdict.copy[key], Boolean(daily), Boolean(share));
}

export const targetsOf = (set: Named[]): string[] => set.map((q) => q.target.name);

export const setId = (set: Named[]): string => hash(targetsOf(set).join('\n')).toString(16);
