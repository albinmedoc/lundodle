import { arg, args, cityArg } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';
import { assemble, chosenFrom } from './lib/quiz/assemble.mts';
import { decoysFor } from './lib/quiz/decoys.mts';
import { readInputs } from './lib/quiz/inputs.mts';
import { quitOn, writeQuiz } from './lib/quiz/output.mts';

const outFile = arg('--out', 'build/data/quiz.json');
const archive = arg('--pmtiles', 'data/cache/malmo.pmtiles');
const everything = args.includes('--all');
const city = runtimeCityConfig(cityContext(cityArg()).config);

const docs = readInputs({
  places: arg('--places', 'places/places.json'),
  core: arg('--core', 'learn/core.json'),
  pending: arg('--pending', 'learn/pending.json'),
  days: arg('--days', 'learn/days.json'),
});

const problems = [];
const game = assemble(docs, { archive, everything }, (msg) => problems.push(msg));
quitOn(problems);

const items = chosenFrom(game, everything);
const { decoys, dates } = decoysFor(game, docs, everything);
const made = Object.keys(game.made).length ? game.made : undefined;
await writeQuiz(outFile, { city, items, decoys, ...(made && { made }) }, dates);
