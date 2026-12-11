import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dailySet, laterKey } from '../src/app/daily.mts';
import { APART, WEEKDAY, fitTogether, problems, schedule, weekdayOf } from '../scripts/lib/made.mts';
import { readJson } from '../scripts/lib/args.mts';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';
import { MALMO } from './support/city.mjs';

const QUIZ = 'build/malmo/data/quiz.json';
const skip = existsSync(QUIZ) ? false : `${QUIZ} is missing; run node scripts/build-quiz.mjs`;
const quiz = skip ? { items: [], decoys: [] } : { ...readJson(QUIZ), city: runtimeCityConfig(cityContext('malmo').config) };
const FROM = '2027-06-01';

const entryFrom = (day) => ({ by: null, slots: dailySet(MALMO, quiz.items, day, quiz.decoys, quiz.made).map((q) => ({ target: q.target.name, type: q.type, seed: 1 })) });
const gap = (a, b) => Math.abs(Math.round((Date.parse(b) - Date.parse(a)) / 86400000));

test('days scheduled together each fit, on a Friday, apart from each other and from the days already made', { skip }, () => {
  const entries = [entryFrom(laterKey(FROM, 40)), entryFrom(laterKey(FROM, 50)), entryFrom(laterKey(FROM, 60))];
  const dates = schedule(quiz, entries, FROM);
  assert.ok(dates.every(Boolean), String(dates));
  for (const day of dates) assert.ok(day >= FROM, day);
  for (const day of dates) assert.equal(weekdayOf(day), WEEKDAY, day);
  const known = [...dates, ...Object.keys(quiz.made ?? {})];
  for (const [n, a] of known.entries()) for (const b of known.slice(n + 1)) assert.ok(gap(a, b) >= APART, `${a} and ${b}`);
  assert.deepEqual(fitTogether(quiz, dates.map((day, n) => ({ day, entry: entries[n], label: `#${n}` }))), []);
});

test('one sender does not get two made days in a row while another sender waits', { skip }, () => {
  const entries = [40, 50, 60, 70].map((n, i) => ({ ...entryFrom(laterKey(FROM, n)), sent: i + 1 }));
  const sender = new Map([[1, 'a'], [2, 'a'], [3, 'a'], [4, 'b']]);
  const dates = schedule(quiz, entries, FROM, { who: (entry) => sender.get(entry.sent) ?? null });
  assert.ok(dates.every(Boolean), String(dates));
  const order = entries.map((entry, n) => [dates[n], sender.get(entry.sent)]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, s]) => s);
  assert.deepEqual(order, ['a', 'b', 'a', 'a']);
});

test('days are suggested on Fridays a week apart, and two days on one date do not fit together', { skip }, () => {
  const a = entryFrom(laterKey(FROM, 40));
  const b = entryFrom(laterKey(FROM, 70));
  const [first, second] = schedule(quiz, [a, b], FROM);
  assert.equal(gap(first, second), APART);
  const twice = fitTogether(quiz, [{ day: first, entry: a, label: '#1' }, { day: first, entry: b, label: '#2' }]);
  assert.match(twice.join('\n'), /#2: .* already has a day made by hand/);
  assert.deepEqual(problems(quiz, laterKey(first, 1), a), []);
});

test('a day that asks what another made day asks does not fit, in any order, and is not scheduled', { skip }, () => {
  const a = entryFrom(laterKey(FROM, 40));
  const again = { ...a, slots: [...a.slots].reverse() };
  const [first] = schedule(quiz, [a], FROM);
  const withA = { ...quiz, made: { ...(quiz.made ?? {}), [first]: a } };
  assert.match(problems(withA, laterKey(first, 14), again).join('\n'), new RegExp(`asks what the day on ${first} asks`));
  assert.deepEqual(schedule(withA, [again], FROM), [null]);
  const both = fitTogether(quiz, [{ day: first, entry: a, label: '#1' }, { day: laterKey(first, 14), entry: again, label: '#2' }]);
  assert.match(both.join('\n'), /#2: it asks what/);
  for (const [day, entry] of Object.entries(quiz.made ?? {})) assert.deepEqual(problems(quiz, day, entry).filter((p) => /asks what/.test(p)), [], day);
});
