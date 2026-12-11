import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { GROUP, PRACTICE, PRACTICE_SIZE, SHOWN_GAP, dailySet, dateKey, decoysOn, lasting, laterKey, practiceSet, setId } from '../src/app/daily.mts';
import { contains, distanceTo } from '../src/app/geo.mjs';
import { TYPES } from '../src/app/questions.mts';
import { WAIT } from '../scripts/lib/made.mts';
import { readJson } from '../scripts/lib/args.mts';
import { MALMO } from './support/city.mjs';

const QUIZ = 'build/malmo/data/quiz.json';
const skip = existsSync(QUIZ) ? false : `${QUIZ} is missing; run node scripts/build-quiz.mjs`;
const { items, decoys, made } = skip ? { items: [], decoys: [] } : readJson(QUIZ);
const { launch: LAUNCH, spaced: SPACED } = MALMO.dates;
const core = readJson('cities/malmo/learn/core.json').core;

test('the app gets exactly the names in core.json', { skip }, () => {
  const expected = Object.values(core).flat().sort();
  assert.deepEqual(items.map((it) => it.name).sort(), expected);
});

test('no pending name reaches the app', { skip }, () => {
  const pending = new Set(Object.values(readJson('cities/malmo/learn/pending.json')).flat().map((e) => (typeof e === 'string' ? e : e.name)));
  assert.equal(readJson('cities/malmo/learn/core.json').pending, undefined);
  assert.deepEqual(items.filter((it) => pending.has(it.name)).map((it) => it.name), []);
});

const played = readJson('cities/malmo/learn/played.json').days;
const lastPlayed = Object.keys(played).sort().at(-1);

test('every day already played is still the set it was played as', { skip }, () => {
  assert.equal(Object.keys(played).sort()[0], LAUNCH);
  assert.equal(Object.keys(played).length, Math.round((Date.parse(lastPlayed) - Date.parse(LAUNCH)) / 86400000) + 1);
  for (const [day, id] of Object.entries(played)) assert.equal(setId(dailySet(MALMO, items, day, decoys, made)), id, day);
});

test('a name with a since date joins after the days already played, and is in core.json', { skip }, () => {
  const since = readJson('cities/malmo/learn/core.json').since ?? {};
  const listed = new Set(Object.values(core).flat());
  for (const [day, names] of Object.entries(since)) {
    assert.ok(day > SPACED, day);
    assert.ok(day > lastPlayed, day);
    for (const name of names) {
      assert.ok(listed.has(name), name);
      assert.equal(items.find((it) => it.name === name).since, day, name);
    }
  }
});

test('a place that changes on a date changes after the spaced deal began, keeping its kind and category', { skip }, () => {
  const curated = new Map(readJson('cities/malmo/places/places.json').places.map((p) => [p.name, p]));
  for (const it of items.filter((x) => x.changes)) {
    assert.equal(it.kind, 'landmark', it.name);
    assert.deepEqual(it.changes.map((c) => c.on), Object.keys(curated.get(it.name).changes).sort(), it.name);
    for (const change of it.changes) {
      assert.ok(change.on > SPACED, `${it.name} ${change.on}`);
      assert.ok(change.on > lastPlayed, `${it.name} ${change.on}`);
      for (const field of ['name', 'kind', 'label', 'category', 'apart', 'since']) assert.ok(!(field in change), `${it.name} ${field}`);
    }
  }
});

test('a day made by hand comes after the spaced deal began and is played as it was made', { skip }, () => {
  for (const [day, { slots }] of Object.entries(made ?? {})) {
    assert.ok(day > SPACED, day);
    assert.ok(day > lastPlayed || played[day], day);
    const set = dailySet(MALMO, items, day, decoys, made);
    assert.deepEqual(set.map((q) => [q.target.name, q.type]), slots.map((s) => [s.target, s.type]), day);
  }
});

test('a name without a link has none, and every link is a web address', { skip }, () => {
  const { unlinked } = readJson('cities/malmo/learn/sources.json');
  assert.deepEqual(unlinked, [...new Set(unlinked)].sort());
  for (const it of items) {
    if (unlinked.includes(it.name)) assert.equal(it.source, null, it.name);
    else if (it.source !== null) assert.match(it.source, /^https:\/\/[^\s]+$/, it.name);
  }
});

test('every kind in core.json is in the app', { skip }, () => {
  const KIND = { areas: 'area', streets: 'street', bridges: 'bridge', landmarks: 'landmark' };
  for (const [section, names] of Object.entries(core)) {
    for (const name of names) assert.equal(items.find((it) => it.name === name).kind, KIND[section], name);
  }
});

test('every item has a name, a label, a point and a geometry', { skip }, () => {
  for (const it of items) {
    assert.ok(it.name && it.label, it.name);
    assert.ok(Number.isFinite(it.point[0]) && Number.isFinite(it.point[1]), it.name);
    assert.ok(it.geometry?.type, it.name);
  }
});

test('an area\'s point is inside it', { skip }, () => {
  for (const it of items.filter((x) => x.kind === 'area')) assert.ok(contains(it.geometry, it.point), it.name);
});

test('a street\'s point is on it', { skip }, () => {
  for (const it of items.filter((x) => x.kind === 'street')) {
    assert.ok(distanceTo(it.geometry, it.point) < 60, `${it.name} is ${Math.round(distanceTo(it.geometry, it.point))} m from its point`);
  }
});

test('every item has a street view point near it', { skip }, () => {
  for (const it of items) {
    assert.ok(Number.isFinite(it.streetview?.[0]) && Number.isFinite(it.streetview?.[1]), it.name);
    const d = distanceTo(it.geometry, it.streetview);
    assert.ok(d < 400, `${it.name} is ${Math.round(d)} m from its street view point`);
  }
});

test('an area\'s street view point is inside it', { skip }, () => {
  for (const it of items.filter((x) => x.kind === 'area')) assert.ok(contains(it.geometry, it.streetview), it.name);
});

test('a decoy is named apart from what the game asks while it is offered, and a church is asked among churches', { skip }, () => {
  const joins = new Map(items.map((it) => [it.name.toLowerCase(), it.since ?? '']));
  for (const d of decoys) {
    const since = joins.get(d.name.toLowerCase());
    assert.ok(since === undefined || (since !== '' && d.until !== undefined && d.until <= since), d.name);
  }
  for (const day of [LAUNCH, ...new Set(decoys.flatMap((d) => [d.since, d.until]).filter(Boolean))]) {
    const names = decoysOn(decoys, day).map((d) => d.name);
    assert.equal(new Set(names).size, names.length, day);
  }
  const settled = lasting(decoys);
  const category = new Map([...settled, ...items].map((it) => [it.name, it.category]));
  for (const target of items.filter((it) => it.category === 'kyrka')) {
    const q = TYPES.identify.build({ target, items, rng: Math.random, decoys: settled });
    for (const name of q.options) assert.equal(category.get(name), 'kyrka', `${target.name}: ${name}`);
  }
});

test('over two years, a place is never asked on the same day as the place it names as its partner', { skip }, () => {
  const groupOf = new Map();
  for (const it of items) if (it.apart) for (const name of [it.name, it.apart]) groupOf.set(name, it.apart);
  for (let n = 0; n < 730; n++) {
    const day = laterKey(LAUNCH, n);
    if (made?.[day]) continue;
    const groups = dailySet(MALMO, items, day, [], made).map((q) => groupOf.get(q.target.name)).filter(Boolean);
    assert.equal(new Set(groups).size, groups.length, day);
  }
});

test('a choice question names a label only when every option carries it', { skip }, () => {
  const LABEL = Object.fromEntries(items.filter((it) => it.category).map((it) => [it.category, it.label]));
  const label = new Map([...decoys.map((d) => [d.name, LABEL[d.category]]), ...items.map((it) => [it.name, it.label])]);
  for (let i = 0; i < 365; i++) {
    for (const q of dailySet(MALMO, items, dateKey(new Date(2027, 0, 1 + i)), decoys)) {
      if (TYPES[q.type].input !== 'choice') continue;
      const { detail } = TYPES[q.type].prompt(q);
      if (detail) for (const name of q.options) assert.equal(label.get(name), detail, `${q.target.name}: ${name}`);
    }
  }
});

test('a year of daily sets can be built from the real data', { skip }, () => {
  for (let i = 0; i < 365; i++) {
    const set = dailySet(MALMO, items, dateKey(new Date(2027, 0, 1 + i)));
    assert.equal(set.length, 10);
    assert.equal(new Set(set.map((q) => q.target.name)).size, 10);
    assert.equal(set[0].target.kind, 'area');
    const apart = set.map((q) => q.target.apart).filter(Boolean);
    assert.equal(new Set(apart).size, apart.length);
    const count = (g) => set.filter((q) => GROUP[q.target.kind] === g).length;
    assert.ok(count('area') >= 3 && count('area') <= 5 && count('street') >= 1 && count('street') <= 3 && count('place') >= 3 && count('place') <= 5);
  }
});

test('over a year, an area waits a week before it is asked again, a street or place two, except around a day made by hand', { skip }, () => {
  const last = new Map();
  for (let n = 0; n < 365; n++) {
    const key = laterKey(SPACED, n);
    if (made?.[key]) continue;
    for (const q of dailySet(MALMO, items, key, [], made)) {
      const since = n - (last.get(q.target.name) ?? -Infinity);
      assert.ok(since >= WAIT[GROUP[q.target.kind]], `${q.target.name} again after ${since} days`);
      last.set(q.target.name, n);
    }
  }
});

test('over a year, what a question names on the map is not asked days around it', { skip }, () => {
  const sets = Array.from({ length: 365 }, (_, n) => dailySet(MALMO, items, laterKey(SPACED, n), [], made));
  const byHand = (n) => Boolean(made?.[laterKey(SPACED, n)]);
  const asked = new Map();
  sets.forEach((set, n) => byHand(n) || set.forEach((q) => asked.set(q.target.name, [...(asked.get(q.target.name) ?? []), n])));
  sets.forEach((set, n) => {
    if (byHand(n)) return;
    for (const q of set) {
      for (const shown of [q.from, q.to].filter(Boolean)) {
        const near = (asked.get(shown.name) ?? []).filter((m) => Math.abs(m - n) <= SHOWN_GAP);
        assert.deepEqual(near, [], `${shown.name} shown on day ${n}`);
      }
    }
  });
});

test('every kind turns up over a month', { skip }, () => {
  const kinds = new Set();
  for (let i = 0; i < 30; i++) for (const q of dailySet(MALMO, items, dateKey(new Date(2027, 0, 1 + i)))) kinds.add(q.target.kind);
  assert.deepEqual([...kinds].sort(), ['area', 'bridge', 'landmark', 'street']);
});

test('every item is in exactly one practice kind, and each kind fills a round', { skip }, () => {
  for (const it of items) assert.equal(PRACTICE.filter((k) => k.has(it)).length, 1, it.name);
  for (const kind of PRACTICE) {
    assert.ok(items.filter(kind.has).length >= PRACTICE_SIZE, kind.label);
    assert.equal(practiceSet(MALMO, items, { key: dateKey(), category: kind.id, seed: 1 }).length, PRACTICE_SIZE, kind.label);
  }
});
