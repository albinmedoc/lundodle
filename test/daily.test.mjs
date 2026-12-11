import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECKS, GROUP, PRACTICE, PRACTICE_SIZE, SET_SIZE, SHOWN_GAP, SOON_DAYS, SOON_SHARE, SPLITS, dailySet, decoysOn, lasting, setId, dateKey, guestDay, hash, laterKey, plan, practiceSet, random, shareText, square, upcoming, issue, verdict } from '../src/app/daily.mts';
import { recall, remember, carry, arrive, played } from '../src/app/saved.mts';
import { MAX_SCORE, TYPES } from '../src/app/questions.mts';
import { metersBetween } from '../src/app/geo.mjs';
import { fixture } from './fixture.mjs';
import { MALMO } from './support/city.mjs';

const items = fixture();
const { spaced: SPACED } = MALMO.dates;
const JOINS = laterKey(SPACED, 40);
const joining = new Set(['Område 5-0', 'Område 5-1', 'Område 5-2', 'Område 5-3', 'Område 5-4', 'Område 5-5', 'Gata 11']);
const WAIT = { area: 5, street: 3, place: 2 };
const grown = fixture().map((it) => (joining.has(it.name) ? { ...it, since: JOINS } : it));
const full = (set) => JSON.stringify(set.map((q) => [q.type, q.target.name, q.options, q.from?.name, q.to?.name, q.side]));
const days = Array.from({ length: 60 }, (_, i) => dateKey(new Date(2027, 0, 1 + i)));

test('the date key is the local calendar day', () => {
  assert.equal(dateKey(new Date(2026, 9, 10, 23, 59)), '2026-10-10');
  assert.equal(dateKey(new Date(2026, 0, 2, 0, 1)), '2026-01-02');
});

test('the seed is stable', () => {
  assert.equal(hash('malmo:2026-10-10'), hash('malmo:2026-10-10'));
  assert.notEqual(hash('malmo:2026-10-10'), hash('malmo:2026-10-11'));
  const a = random(42);
  const b = random(42);
  for (let i = 0; i < 10; i++) assert.equal(a(), b());
});

test('the same day gives the same set', () => {
  const describe = (set) => set.map((q) => `${q.type}:${q.target.name}:${q.options?.join(',') ?? ''}`);
  assert.deepEqual(describe(dailySet(MALMO, items, '2026-10-10')), describe(dailySet(MALMO, items, '2026-10-10')));
});

test('the days before the spaced deal keep the sets they were played with', () => {
  const played = [
    ['2026-10-10', '6c675d36'],
    ['2026-10-11', '34f968ca'],
    ['2026-10-12', 'c60ec4c4'],
    ['2026-10-13', '16f6f239'],
    ['2026-10-14', 'f14deab8'],
    ['2026-10-15', '1b82f48'],
    ['2026-10-16', '94fa6bf4'],
    ['2026-10-17', 'aeec37a8'],
    ['2026-10-18', '2fe3685c'],
    ['2026-10-19', 'd0e04b1c'],
    ['2026-10-20', '7e12f4db'],
  ];
  for (const [day, id] of played) assert.equal(setId(dailySet(MALMO, items, day)), id, day);
  assert.equal(laterKey(played.at(-1)[0], 1), SPACED);
});

test('a target waits before it is asked again, from the spaced deal on and across a day items join', () => {
  for (const list of [items, grown]) {
    const last = new Map();
    for (let n = 0; n < 120; n++) {
      for (const q of dailySet(MALMO, list, laterKey(SPACED, n))) {
        const since = n - (last.get(q.target.name) ?? -Infinity);
        assert.ok(since >= WAIT[GROUP[q.target.kind]], `${q.target.name} again after ${since} days`);
        last.set(q.target.name, n);
      }
    }
  }
});

test('items that join on a date leave every day before it as it was', () => {
  const without = fixture().filter((it) => !joining.has(it.name));
  for (let day = '2026-10-10'; day < JOINS; day = laterKey(day, 1)) {
    assert.equal(full(dailySet(MALMO, grown, day)), full(dailySet(MALMO, without, day)), day);
  }
  for (let seed = 0; seed < 20; seed++) {
    for (const q of practiceSet(MALMO, grown, { key: laterKey(JOINS, -1), category: 'area', seed })) {
      for (const name of [q.target.name, ...(q.options ?? [])]) assert.ok(!joining.has(name), name);
    }
  }
});

test('items that join on a date are all asked in the first round after it, among the ones already there', () => {
  const asked = new Set();
  for (let n = 0; n < 12; n++) {
    const areas = dailySet(MALMO, grown, laterKey(JOINS, n)).filter((q) => q.target.kind === 'area').map((q) => q.target.name);
    assert.ok(areas.some((name) => !joining.has(name)), `only new areas on ${laterKey(JOINS, n)}`);
    for (const name of areas) asked.add(name);
  }
  for (let n = 0; n < 40; n++) for (const q of dailySet(MALMO, grown, laterKey(JOINS, n))) asked.add(q.target.name);
  for (const name of joining) assert.ok(asked.has(name), name);
});

const TURNS = laterKey(SPACED, 30);
const branches = [[12.957, 55.586], [12.99, 55.6], [12.96, 55.575]];
const built = fixture().map((it) => (it.kind === 'landmark' ? { ...it, category: 'byggnad' } : it));
const turned = built.map((it) => (it.name === 'Plats 5' ? {
  ...it,
  changes: [{ on: TURNS, asked: 'en Plats 5', point: branches[0], geometry: { type: 'MultiPoint', coordinates: branches } }],
} : it));

test('a place that changes on a date leaves every day before it as it was, and the deal as it was', () => {
  const names = (set) => set.map((q) => q.target.name).sort().join();
  let asked = 0;
  for (let day = '2026-10-10'; day < laterKey(TURNS, 60); day = laterKey(day, 1)) {
    if (day < TURNS) assert.equal(full(dailySet(MALMO, turned, day)), full(dailySet(MALMO, built, day)), day);
    else assert.equal(names(dailySet(MALMO, turned, day)), names(dailySet(MALMO, built, day)), day);
    for (const q of dailySet(MALMO, turned, day).filter((x) => x.target.name === 'Plats 5')) {
      assert.equal(q.target.asked, day < TURNS ? undefined : 'en Plats 5', day);
      assert.equal(q.target.geometry.type, day < TURNS ? 'Point' : 'MultiPoint', day);
      if (day >= TURNS) asked++;
    }
  }
  assert.ok(asked > 0);
  for (const [key, type] of [[laterKey(TURNS, -1), 'Point'], [TURNS, 'MultiPoint']]) {
    for (let seed = 0; seed < 20; seed++) {
      const q = practiceSet(MALMO, turned, { key, category: 'byggnad', seed }).find((x) => x.target.name === 'Plats 5');
      if (q) assert.equal(q.target.geometry.type, type, key);
    }
  }
});

const beside = (name, east) => {
  const { point } = items.find((it) => it.name === name);
  const p = [point[0] + east, point[1]];
  return { point: p, geometry: { type: 'Point', coordinates: p } };
};
const partners = [
  { name: 'Ubåten', kind: 'landmark', label: 'Sevärdhet', apart: 'Plats 5', ...beside('Plats 5', 0.002), since: JOINS },
  { name: 'Krogen', kind: 'landmark', label: 'Krog', category: 'krog', apart: 'Plats 7', ...beside('Plats 7', 0.002), since: JOINS },
];
const paired = [...fixture(), ...partners];

test('a place that names a live place as its partner leaves every day before it as it was', () => {
  for (let day = '2026-10-10'; day < JOINS; day = laterKey(day, 1)) {
    assert.equal(full(dailySet(MALMO, paired, day)), full(dailySet(MALMO, items, day)), day);
  }
});

test('from its date, a place is never asked on the same day as the live place it names, which joins its group', () => {
  const asked = new Set();
  for (let n = 0; n < 200; n++) {
    const day = laterKey(JOINS, n);
    const set = dailySet(MALMO, paired, day);
    const names = set.map((q) => q.target.name);
    assert.ok(!(names.includes('Ubåten') && names.includes('Plats 5')), day);
    assert.ok(!(names.includes('Krogen') && names.includes('Plats 7')), day);
    for (const q of set.filter((x) => x.target.name === 'Plats 5')) assert.equal(q.target.apart, 'Plats 5', day);
    names.forEach((name) => asked.add(name));
  }
  for (const name of ['Ubåten', 'Krogen', 'Plats 5', 'Plats 7']) assert.ok(asked.has(name), name);
  for (let n = 1; n <= 60; n++) {
    for (const q of dailySet(MALMO, paired, laterKey(JOINS, -n)).filter((x) => x.target.name === 'Plats 5')) assert.equal(q.target.apart, undefined);
  }
});

test('a krog that belongs with a place is dealt with the places, so the deck keeps the two apart', () => {
  const [, krogen] = partners;
  assert.equal(DECKS.food(krogen), false);
  assert.equal(DECKS.place(krogen), true);
  assert.equal(DECKS.food({ ...krogen, apart: undefined }), true);
});

const dated = items.filter((it) => it.kind === 'landmark').flatMap((it) => [
  { name: `Förr ${it.name}`, category: 'byggnad', ...beside(it.name, 0.001), until: JOINS },
  { name: `Sedan ${it.name}`, category: 'byggnad', ...beside(it.name, -0.001), since: JOINS },
  { name: `Alltid ${it.name}`, category: 'byggnad', ...beside(it.name, 0.0015) },
]).map(({ geometry, ...d }) => d);
const undated = (d) => { const { since, until, ...rest } = d; return rest; };

test('a decoy is offered from the day it comes until the day it leaves', () => {
  assert.deepEqual(decoysOn(dated, laterKey(JOINS, -1)).map((d) => d.name.split(' ')[0]).sort(), [...Array(16).fill('Alltid'), ...Array(16).fill('Förr')]);
  assert.deepEqual(decoysOn(dated, JOINS).map((d) => d.name.split(' ')[0]).sort(), [...Array(16).fill('Alltid'), ...Array(16).fill('Sedan')]);
  assert.deepEqual(lasting(dated).map((d) => d.name.split(' ')[0]).sort(), [...Array(16).fill('Alltid'), ...Array(16).fill('Sedan')]);
  const before = dated.filter((d) => !d.since).map(undated);
  const after = dated.filter((d) => !d.until).map(undated);
  const offered = new Set();
  for (let n = -60; n < 60; n++) {
    const day = laterKey(JOINS, n);
    const set = dailySet(MALMO, built, day, dated);
    assert.equal(full(set), full(dailySet(MALMO, built, day, n < 0 ? before : after)), day);
    for (const q of set) for (const name of q.options ?? []) offered.add(`${n < 0 ? 'before' : 'after'} ${name.split(' ')[0]}`);
    for (const q of practiceSet(MALMO, built, { key: day, category: 'byggnad', seed: n + 100, decoys: dated })) {
      for (const name of q.options ?? []) assert.ok(!name.startsWith(n < 0 ? 'Sedan' : 'Förr'), `${day}: ${name}`);
    }
  }
  assert.ok(offered.has('before Förr') && offered.has('after Sedan'), [...offered].join());
  assert.ok(!offered.has('before Sedan') && !offered.has('after Förr'), [...offered].join());
});

const MADE_ON = laterKey(SPACED, 45);
const lately = (group) => new Set(Array.from({ length: Math.max(WAIT[group], SHOWN_GAP) }, (_, n) => dailySet(MALMO, items, laterKey(MADE_ON, -1 - n))).flat()
  .flatMap((q) => [q.target, q.from, q.to]).filter((it) => it && GROUP[it.kind] === group).map((it) => it.name));
const free = (kind) => items.filter((it) => it.kind === kind && !lately(GROUP[kind]).has(it.name)).map((it) => it.name);
const madeSlots = [
  ...free('area').slice(0, 4).map((target, i) => [target, ['point', 'identify', 'neighbour', 'point'][i]]),
  ...free('street').slice(0, 2).map((target, i) => [target, ['point', 'identify'][i]]),
  ...free('landmark').slice(0, 3).map((target, i) => [target, ['point', 'identify', 'point'][i]]),
  [free('bridge')[0], 'point'],
].map(([target, type], i) => ({ target, type, seed: 100 + i }));
const made = { [MADE_ON]: { by: 'Anna', slots: madeSlots } };

test('a day made by hand is played as it was made, and the days before it keep their deal', () => {
  const set = dailySet(MALMO, items, MADE_ON, [], made);
  assert.deepEqual(set.map((q) => [q.target.name, q.type]), madeSlots.map((s) => [s.target, s.type]));
  assert.equal(full(dailySet(MALMO, items, MADE_ON, [], made)), full(set));
  for (let day = '2026-10-10'; day < MADE_ON; day = laterKey(day, 1)) {
    assert.equal(full(dailySet(MALMO, items, day, [], made)), full(dailySet(MALMO, items, day)), day);
  }
});

const unordered = (set) => set.map((q) => (q.options ? { ...q, options: [...q.options].sort() } : q));

test('a day made by hand asks the same on any date, whatever is asked around it', () => {
  const on = (day) => full(unordered(dailySet(MALMO, items, day, [], { [day]: made[MADE_ON] })));
  for (let n = 1; n <= 30; n++) assert.equal(on(laterKey(MADE_ON, n)), on(MADE_ON), laterKey(MADE_ON, n));
});

test('a day made by hand puts each answer in a place of its own that day, and the places move from day to day', () => {
  const slots = madeSlots.map((s) => ({ ...s, type: 'identify', seed: 1 }));
  const firsts = new Set();
  let compared = 0;
  for (let n = 0; n < 30; n++) {
    const day = laterKey(MADE_ON, n);
    const set = dailySet(MALMO, items, day, [], { [day]: { by: null, slots } }).filter((q) => q.options);
    assert.deepEqual(set, dailySet(MALMO, items, day, [], { [day]: { by: null, slots } }).filter((q) => q.options));
    const at = set.map((q) => q.options.indexOf(q.target.name));
    const room = Math.min(...set.map((q) => q.options.length));
    if (set.length <= room) assert.equal(new Set(at).size, at.length, `${day}: ${at}`);
    if (set.length > 1) compared++;
    firsts.add(at[0]);
  }
  assert.ok(compared >= 10, `${compared} days compared`);
  assert.ok(firsts.size >= 4, `the first answer took ${firsts.size} places`);
});

test('after a day made by hand, its targets wait like any other, and the days around it keep what they show apart', () => {
  const last = new Map();
  for (let n = 0; n < 120; n++) {
    for (const q of dailySet(MALMO, items, laterKey(SPACED, n), [], made)) {
      const since = n - (last.get(q.target.name) ?? -Infinity);
      assert.ok(since >= WAIT[GROUP[q.target.kind]], `${q.target.name} again after ${since} days`);
      last.set(q.target.name, n);
    }
  }
  checkShown(items, made, MADE_ON);
});

test('what a question names on the map is not asked days before or after, also across a day items join', () => {
  for (const list of [items, grown]) checkShown(list);
});

function checkShown(list, made, madeOn) {
  const sets = Array.from({ length: 60 }, (_, n) => dailySet(MALMO, list, laterKey(SPACED, n), [], made));
  const byHand = madeOn ? Math.round((Date.parse(madeOn) - Date.parse(SPACED)) / 86400000) : -1;
  sets.forEach((set, n) => {
    if (n === byHand) return;
    for (const q of set) {
      for (const shown of [q.from, q.to].filter(Boolean)) {
        for (let m = Math.max(0, n - SHOWN_GAP); m <= Math.min(sets.length - 1, n + SHOWN_GAP); m++) {
          if (m === byHand) continue;
          assert.ok(!sets[m].some((x) => x.target.name === shown.name), `${shown.name} shown ${n}, asked ${m}`);
        }
      }
    }
  });
}

test('different days give different sets', () => {
  const firsts = new Set(days.map((d) => dailySet(MALMO, items, d).map((q) => q.target.name).join()));
  assert.equal(firsts.size, days.length);
});

test('a set is at least half pointing', () => {
  for (const day of days) {
    const set = dailySet(MALMO, items, day);
    assert.equal(set.length, SET_SIZE);
    const count = (...types) => set.filter((q) => types.includes(q.type)).length;
    assert.ok(count('point') >= count('identify', 'neighbour', 'route'));
  }
});

test('each kind keeps to its share of question types', () => {
  for (let i = 0; i < 500; i++) {
    const slots = plan(random(i));
    const of = (group, type) => slots.filter((x) => x.group === group && x.type === type).length;
    assert.ok(of('area', 'point') >= 1 && of('area', 'point') <= 3);
    assert.ok(of('area', 'identify') >= 1 && of('area', 'identify') <= 2);
    assert.ok(of('area', 'neighbour') <= 1);
    assert.ok(of('street', 'point') >= 1 && of('street', 'identify') <= 2 && of('street', 'route') <= 1);
    const places = slots.filter((x) => x.group === 'place').length;
    assert.ok(of('place', 'identify') >= 1 && of('place', 'identify') <= Math.ceil(places / 3));
    assert.equal(slots.filter((x) => x.group === 'place').length, of('place', 'point') + of('place', 'identify'));
  }
});

test('every day starts by pointing at an area', () => {
  for (const day of days) {
    const [first] = dailySet(MALMO, items, day);
    assert.equal(first.type, 'point', day);
    assert.equal(first.target.kind, 'area', day);
  }
});

test('every day has 3–5 areas, 1–3 streets and 3–5 places', () => {
  for (const day of days) {
    const groups = dailySet(MALMO, items, day).map((q) => GROUP[q.target.kind]);
    const count = (g) => groups.filter((x) => x === g).length;
    assert.ok(count('area') >= 3 && count('area') <= 5, day);
    assert.ok(count('street') >= 1 && count('street') <= 3, day);
    assert.ok(count('place') >= 3 && count('place') <= 5, day);
  }
});

test('every split fills a set, and 4–2–4 is the most common', () => {
  for (const s of SPLITS) assert.equal(s.area + s.street + s.place, SET_SIZE);
  const seen = {};
  for (let i = 0; i < 2000; i++) {
    const slots = plan(random(i));
    const key = ['area', 'street', 'place'].map((g) => slots.filter((x) => x.group === g).length).join('-');
    seen[key] = (seen[key] ?? 0) + 1;
  }
  const [top] = Object.entries(seen).sort((a, b) => b[1] - a[1]);
  assert.equal(top[0], '4-2-4');
});

test('places that sit together are never asked on the same day', () => {
  for (const day of days) {
    const set = dailySet(MALMO, items, day);
    const groups = set.map((q) => q.target.apart).filter(Boolean);
    assert.equal(new Set(groups).size, groups.length, day);
  }
});

test('both special questions turn up over a year', () => {
  const year = Array.from({ length: 365 }, (_, n) => laterKey(SPACED, n));
  const seen = new Set(year.flatMap((d) => dailySet(MALMO, items, d).map((q) => q.type)));
  assert.ok(seen.has('neighbour') && seen.has('route'));
});

test('everything is asked within two rounds of its deck', () => {
  const asked = new Set(days.flatMap((d) => dailySet(MALMO, items, d).map((q) => q.target.name)));
  for (const it of items) if (Object.values(DECKS).some((d) => d(it))) assert.ok(asked.has(it.name), it.name);
});

test('no target is asked twice in a day', () => {
  for (const day of days) {
    const names = dailySet(MALMO, items, day).map((q) => q.target.name);
    assert.equal(new Set(names).size, names.length);
  }
});

test('choice questions offer the answer once', () => {
  for (const day of days) {
    for (const q of dailySet(MALMO, items, day)) {
      if (TYPES[q.type].input !== 'choice') continue;
      const right = q.target.name;
      assert.equal(q.options.filter((o) => o === right).length, 1);
      assert.equal(new Set(q.options).size, q.options.length);
    }
  }
});

test('identify offers things of the same kind', () => {
  for (const day of days) {
    for (const q of dailySet(MALMO, items, day).filter((x) => x.type === 'identify')) {
      for (const name of q.options) assert.equal(items.find((it) => it.name === name).kind, q.target.kind);
    }
  }
});

test('the neighbour answer is the one area on that side, and no decoy is on that side', () => {
  for (const day of days) {
    for (const q of dailySet(MALMO, items, day).filter((x) => x.type === 'neighbour')) {
      assert.equal(q.from.beside[q.side], q.target.name);
      for (const name of q.options) {
        if (name === q.target.name) continue;
        assert.notEqual(q.from.beside[q.side], name);
        assert.notEqual(name, q.from.name);
      }
    }
  }
});

test('the shared result is the day, the score and a square per question', () => {
  const text = shareText(MALMO, { key: '2026-10-10', scores: [100, 50, 0], url: 'https://example.org' });
  assert.equal(text, `Malmödle 2026-10-10\n150/${3 * MAX_SCORE}\n🟩🟧🟥\nhttps://example.org`);
  assert.equal(shareText(MALMO, { key: '2026-10-10', scores: [100, 50, 0] }), `Malmödle 2026-10-10\n150/${3 * MAX_SCORE}\n🟩🟧🟥`);
  assert.equal(square(MAX_SCORE), '🟩');
  assert.equal(square(99), '🟨');
  assert.equal(square(80), '🟨');
  assert.equal(square(79), '🟧');
  assert.equal(square(40), '🟧');
  assert.equal(square(39), '🟥');
  assert.equal(square(0), '🟥');
});

test('verdict thresholds keep their exact inclusive boundaries', () => {
  const cases = [[1000, 'Snyggt!'], [900, 'Snyggt!'], [899, 'Riktigt bra!'], [700, 'Riktigt bra!'], [699, 'Bra jobbat!'],
    [500, 'Bra jobbat!'], [499, 'På god väg.'], [300, 'På god väg.'], [299, 'Öva en gång till.'], [0, 'Öva en gång till.']];
  for (const [total, expected] of cases) assert.equal(verdict(total, 1000), expected, String(total));
});

test('daily verdicts append tomorrow copy except in the lowest band', () => {
  assert.equal(verdict(900, 1000, true), 'Snyggt! Välkommen tillbaka imorgon.');
  assert.equal(verdict(700, 1000, true), 'Riktigt bra! Ses imorgon.');
  assert.equal(verdict(500, 1000, true), 'Bra jobbat! Ny omgång imorgon.');
  assert.equal(verdict(300, 1000, true), 'På god väg. Försök igen imorgon.');
  assert.equal(verdict(299, 1000, true), 'Försök igen imorgon.');
  assert.equal(verdict(0, 1000, true), 'Försök igen imorgon.');
});

test('days count on across months and years', () => {
  assert.equal(laterKey('2026-10-31', 1), '2026-11-01');
  assert.equal(laterKey('2026-12-28', 7), '2027-01-04');
});

test('the coming days are the targets ahead, each with the first day it is asked', () => {
  const soon = upcoming(MALMO, items, '2026-10-20');
  const first = new Map();
  for (let n = SOON_DAYS; n >= 1; n--) for (const q of dailySet(MALMO, items, laterKey('2026-10-20', n))) first.set(q.target.name, n);
  assert.deepEqual([...soon].sort(), [...first].sort());
});

test('practice takes what is asked soonest', () => {
  const soon = upcoming(MALMO, items, '2026-10-20');
  for (const kind of PRACTICE.filter((k) => ['area', 'street'].includes(k.id))) {
    for (const seed of [1, 2, 3]) {
      const set = practiceSet(MALMO, items, { key: '2026-10-20', category: kind.id, seed });
      const picked = set.map((q) => q.target.name).filter((name) => soon.has(name));
      const days = picked.map((name) => soon.get(name)).sort((a, b) => a - b);
      const passed = items.filter((it) => kind.has(it) && soon.has(it.name) && !picked.includes(it.name));
      for (const it of passed) assert.ok(soon.get(it.name) >= days[SOON_SHARE - 1], `${it.name} is sooner than what practice took`);
    }
  }
});

test('practice asks ten of one kind, some of them coming soon', () => {
  const soon = upcoming(MALMO, items, '2026-10-10');
  for (const kind of PRACTICE.filter((k) => ['area', 'street'].includes(k.id))) {
    for (const seed of [1, 2, 3]) {
      const set = practiceSet(MALMO, items, { key: '2026-10-10', category: kind.id, seed });
      assert.equal(set.length, PRACTICE_SIZE);
      assert.equal(new Set(set.map((q) => q.target.name)).size, PRACTICE_SIZE);
      for (const q of set) assert.ok(kind.has(q.target), q.target.name);
      const today = new Set(dailySet(MALMO, items, '2026-10-10').map((q) => q.target.name));
      const later = items.filter((it) => kind.has(it) && !soon.has(it.name) && !today.has(it.name)).length;
      const coming = set.filter((q) => soon.has(q.target.name)).length;
      if (later >= PRACTICE_SIZE - SOON_SHARE) assert.equal(coming, SOON_SHARE, kind.id);
      else assert.equal(coming, PRACTICE_SIZE - later, kind.id);
    }
  }
});

test('practice mixes in the other question types', () => {
  const types = new Set(practiceSet(MALMO, items, { key: '2026-10-10', category: 'area', seed: 1 }).map((q) => q.type));
  assert.ok(types.has('point') && types.has('identify'));
});

const answer = (q, score) => ({ q, result: { score, distance: 120, choice: q.options?.[0], tap: [13, 55], hit: q.target } });
const stored = (value) => JSON.parse(JSON.stringify(value));

test('a finished day comes back on the same day only', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const results = set.map((q) => answer(q, 80));
  const saved = stored(remember(null, { key, set, results, finished: true }));
  const back = recall(saved, key, set);
  assert.equal(back.length, set.length);
  assert.deepEqual(back.map((r) => r.q), set);
  assert.deepEqual(back.map((r) => r.result.score), results.map((r) => r.result.score));
  assert.equal(back[0].result.hit, undefined);
  assert.deepEqual(recall(saved, '2026-10-11', dailySet(MALMO, items, '2026-10-11')), []);
});

test('a round in progress resumes where it stopped', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const saved = stored(remember(null, { key, set, results: set.slice(0, 4).map((q) => answer(q, 50)), finished: false }));
  assert.equal(recall(saved, key, set).length, 4);
});

test('a replay in progress keeps the finished day until it ends', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const done = stored(remember(null, { key, set, results: set.map((q) => answer(q, 100)), finished: true }));
  const replay = stored(remember(done, { key, set, results: [answer(set[0], 0)], finished: false }));
  assert.equal(replay.done.length, set.length);
  assert.equal(recall(replay, key, set).length, 1);
  const again = stored(remember(replay, { key, set, results: set.map((q) => answer(q, 0)), finished: true }));
  assert.equal(again.playing, undefined);
  assert.deepEqual(recall(again, key, set).map((r) => r.result.score), set.map(() => 0));
});

test('the number of the day counts from launch day as the first', () => {
  assert.equal(issue(MALMO, '2026-10-10'), 1);
  assert.equal(issue(MALMO, '2026-10-18'), 9);
  assert.equal(issue(MALMO, '2026-11-01'), 23);
});

test('a finished round carried in a link comes back on the same day and set', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const results = set.map((q, i) => answer(q, i * 10));
  const code = carry({ key, set, results });
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  const saved = stored(arrive(null, code, key, set));
  assert.deepEqual(recall(saved, key, set).map((r) => r.result.score), results.map((r) => r.result.score));
  const tomorrow = '2026-10-11';
  assert.equal(arrive(null, code, tomorrow, dailySet(MALMO, items, tomorrow)), null);
  assert.equal(arrive(null, 'inte-en-runda', key, set), null);
  assert.equal(arrive(null, carry({ key, set, results: results.slice(0, 4) }), key, set), null);
});

test('a carried round does not replace one already finished here', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const mine = stored(remember(null, { key, set, results: set.map((q) => answer(q, 100)), finished: true }));
  const code = carry({ key, set, results: set.map((q) => answer(q, 0)) });
  assert.equal(arrive(mine, code, key, set), mine);
  const started = stored(remember(null, { key, set, results: [answer(set[0], 50)], finished: false }));
  assert.equal(recall(arrive(started, code, key, set), key, set).length, set.length);
});

test('every finished round of the day is counted once, in order', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const round = (score) => set.map((q) => answer(q, score));
  const first = stored(remember(stored(remember(null, { key, set, results: round(10).slice(0, 9), finished: false })), { key, set, results: round(10), finished: true }));
  assert.deepEqual(played(first, key, set), [100]);
  const reloaded = stored(remember(first, { key, set, results: round(10), finished: true }));
  assert.deepEqual(played(reloaded, key, set), [100]);
  const replaying = stored(remember(reloaded, { key, set, results: round(30).slice(0, 3), finished: false }));
  assert.deepEqual(played(replaying, key, set), [100]);
  const second = stored(remember(replaying, { key, set, results: round(30), finished: true }));
  assert.deepEqual(played(second, key, set), [100, 300]);
  const old = stored(remember(null, { key, set, results: round(50), finished: true }));
  delete old.rounds;
  assert.deepEqual(played(old, key, set), [500]);
});

test('a saved day for a different set is ignored', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const saved = stored(remember(null, { key, set, results: set.map((q) => answer(q, 80)), finished: true }));
  saved.targets[0] = 'Någon annanstans';
  assert.deepEqual(recall(saved, key, set), []);
  assert.deepEqual(recall(null, key, set), []);
  assert.deepEqual(recall({ key, targets: set.map((q) => q.target.name), done: 'trasig' }, key, set), []);
});

test('anything else in storage comes back as nothing', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const good = stored(remember(null, { key, set, results: set.slice(0, 3).map((q) => answer(q, 40)), finished: false }));
  const map = set.findIndex((q) => TYPES[q.type].input === 'map');
  const choice = set.findIndex((q) => TYPES[q.type].input === 'choice');
  const upTo = (i, broken) => set.slice(0, i + 1).map((q, j) => (j === i ? broken : stored(remember(null, { key, set, results: [answer(q, 40)], finished: true }).done[0])));
  const broken = [
    null, 'trasig', 42, [], {},
    { ...good, version: 0 },
    { ...good, version: undefined },
    { ...good, targets: 'alla' },
    { ...good, targets: good.targets.slice(1) },
    { ...good, playing: 'trasig' },
    { ...good, playing: [] },
    { ...good, playing: [null] },
    { ...good, playing: [{ score: 'mycket' }] },
    { ...good, playing: [{ score: MAX_SCORE + 1, distance: 0, choice: 'x' }] },
    { ...good, playing: [{ score: 40.5, distance: 0, choice: 'x' }] },
    { ...good, playing: [...good.playing, ...set.map(() => good.playing[0])] },
    { ...good, playing: upTo(map, { score: 40 }) },
    { ...good, playing: upTo(map, { score: 40, distance: -1 }) },
    { ...good, playing: upTo(choice, { score: 0 }) },
    { ...good, playing: upTo(choice, { score: 0, choice: 7 }) },
    { ...good, playing: undefined, done: good.playing },
  ];
  for (const raw of broken) assert.deepEqual(recall(raw, key, set), [], JSON.stringify(raw));
  assert.equal(recall(good, key, set).length, 3);
});

test('only the parts that parse are kept', () => {
  const key = '2026-10-10';
  const set = dailySet(MALMO, items, key);
  const done = stored(remember(null, { key, set, results: set.map((q) => answer(q, 100)), finished: true }));
  assert.equal(recall({ ...done, playing: [null] }, key, set).length, set.length);
  for (const { q, result } of recall(done, key, set)) {
    assert.deepEqual(Object.keys(result).sort(), TYPES[q.type].input === 'map' ? ['distance', 'score'] : ['choice', 'score']);
  }
  const replay = stored(remember({ ...done, done: [null] }, { key, set, results: [answer(set[0], 0)], finished: false }));
  assert.equal(replay.done, undefined);
});

test('a day made by hand is a Gästfredag on a Friday and a Gästdag on any other day', () => {
  assert.equal(guestDay('2026-12-11'), 'Gästfredag');
  assert.equal(guestDay('2026-12-10'), 'Gästdag');
  assert.equal(guestDay('2026-12-12'), 'Gästdag');
});
