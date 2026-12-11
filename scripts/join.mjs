import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DECKS, dateKey, laterKey, targetsOn } from '../src/app/daily.mts';
import { coreWritten, move, pendingWritten, pick, placesWritten, undescribed } from './lib/join.mts';
import { LEAD, SOONEST } from './lib/made.mts';
import { PLAYED, pin, pinned } from './lib/played.mts';
import { buildQuiz, untouched } from './lib/rebuild.mts';
import { cityArg, takeArg } from './lib/args.mts';
import { cityContext, readCityJson, writeCityFiles } from './lib/city.mts';

const AHEAD = 60;
const USAGE = 'usage: node scripts/join.mjs [areas] [streets] [bridges] [landmarks] [--names "A, B"] [--on YYYY-MM-DD] [--dry]';

const args = process.argv.slice(2);
const selectedCity = cityArg(args);
const cityRoot = takeArg(args, '--city-root', undefined);
takeArg(args, '--city', undefined);
const context = cityContext(selectedCity, cityRoot);
const CORE = 'learn/core.json';
const PENDING = 'learn/pending.json';
const PLACES = 'places/places.json';
const PLAYED_FILE = PLAYED;
const on = takeArg(args, '--on', null);
const named = takeArg(args, '--names', null);
const dry = args.includes('--dry');
const sections = args.filter((a) => a !== '--dry');

const dir = mkdtempSync(join(tmpdir(), 'lundodle-join-'));

const build = (name, ...extra) => buildQuiz(context, join(dir, name), ...extra);

function run() {
  const unknown = sections.filter((a) => a.startsWith('-'));
  if (unknown.length || on === '' || named === '') throw new Error(USAGE);

  const today = dateKey();
  const before = build('before.json');
  const played = readCityJson(context, PLAYED_FILE).days;
  const days = pin(before, played, today);
  const added = Object.keys(days).length - Object.keys(played).length;
  console.log(`${PLAYED}: ${added} day${added === 1 ? '' : 's'} to pin, ${Object.keys(days).length} in all, through ${today}`);

  const coreDoc = readCityJson(context, CORE);
  const pendingDoc = readCityJson(context, PENDING);
  const picked = pick(pendingDoc, sections, named ? named.split(',').map((n) => n.trim()).filter(Boolean) : []);
  const joining = new Set(Object.values(picked).flat());

  const day = on ?? laterKey(today, LEAD);
  const soonest = laterKey(today, SOONEST);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || laterKey(day, 0) !== day) throw new Error(`${day} is not a date`);
  if (day < soonest) throw new Error(`${day} is too soon: a browser still on the old version would deal the old set, so the first date is ${soonest}`);

  const missing = undescribed(picked, { about: readCityJson(context, 'learn/about.json'), streets: readCityJson(context, 'learn/streets.json'), bridges: readCityJson(context, 'learn/bridges.json'), pending: pendingDoc });
  if (missing.length) throw new Error(missing.join('\n'));

  const moved = move({ core: coreDoc, pending: pendingDoc, places: readCityJson(context, PLACES) }, picked, day);
  const files = {
    [CORE]: coreWritten(moved.core),
    [PENDING]: pendingWritten(moved.pending),
    ...(picked.landmarks && { [PLACES]: placesWritten(moved.places) }),
    [PLAYED_FILE]: pinned(days),
  };
  writeFileSync(join(dir, 'core.json'), files[CORE]);
  writeFileSync(join(dir, 'pending.json'), files[PENDING]);
  writeFileSync(join(dir, 'places.json'), placesWritten(moved.places));
  const after = build('after.json', '--core', join(dir, 'core.json'), '--pending', join(dir, 'pending.json'), '--places', join(dir, 'places.json'));

  untouched(before, after, days, today, day);

  const ahead = Math.round((Date.parse(day) - Date.parse(today)) / 86400000);
  console.log(`\n${joining.size} names join on ${day}, in ${ahead} days:`);
  const live = after.items.filter((it) => !it.since || it.since <= day);
  for (const [deck, has] of Object.entries(DECKS)) {
    const fresh = live.filter((it) => has(it) && joining.has(it.name)).length;
    if (fresh) console.log(`  ${deck.padEnd(7)} ${String(fresh).padStart(3)} new, ${live.filter(has).length} in the deck`);
  }
  const keys = Object.keys(days).sort();
  console.log(`\nThe ${keys.length} days played, ${keys[0]} to ${keys.at(-1)}, keep their sets, and every day until ${day} asks what it would have.`);

  const first = new Map();
  for (let n = 0; n < AHEAD; n++) {
    const key = laterKey(day, n);
    for (const it of targetsOn(after.city, after.items, key, after.made)) if (joining.has(it.name) && !first.has(it.name)) first.set(it.name, key);
  }
  console.log(`\nFirst asked, over the ${AHEAD} days from ${day}:`);
  const byDay = Map.groupBy(first.keys(), (name) => first.get(name));
  for (const [key, names] of byDay) console.log(`  ${key}  ${names.join(', ')}`);
  const unasked = [...joining].filter((name) => !first.has(name));
  console.log(unasked.length ? `Not asked within those ${AHEAD} days: ${unasked.join(', ')}` : `Every one is asked within those ${AHEAD} days.`);

  if (dry) console.log(`\nNothing written (--dry).`);
  else {
    writeCityFiles(context, Object.entries(files).map(([relative, data]) => ({ relative, data })));
    console.log(`\nWritten: ${Object.keys(files).join(', ')}.`);
  }
  console.log(`\nLeft to do:
  node scripts/build-quiz.mjs --city ${context.config.id}
  node scripts/build-quiz.mjs --city ${context.config.id} --all
  node --test 'test/*.test.mjs'
  commit, open a pull request, merge it, and release it with the Deploy workflow by ${laterKey(day, -SOONEST)}, ${SOONEST} days before ${day}`);
  if (picked.landmarks) console.log(`  ${PLACES} is an input of the map data, so the Check fails at the fetch until a release for the new inputs is published (CONTRIBUTING.md)`);
}

try {
  run();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
