import { arg, args, cityArg } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';
import { assemble, chosenFrom } from './lib/quiz/assemble.mts';
import { decoysFor } from './lib/quiz/decoys.mts';
import { readInputs } from './lib/quiz/inputs.mts';
import { quitOn, writeQuiz } from './lib/quiz/output.mts';

const everything = args.includes('--all');
const context = cityContext(cityArg(), arg('--city-root', undefined));
const outFile = arg('--out', context.buildPath(`data/quiz${everything ? '-all' : ''}.json`));
const archive = arg('--pmtiles', context.cachePath('map.pmtiles'));
const city = runtimeCityConfig(context.config);

const docs = readInputs(context, {
  places: arg('--places', context.cityPath('places/places.json')),
  core: arg('--core', context.cityPath('learn/core.json')),
  pending: arg('--pending', context.cityPath('learn/pending.json')),
  days: arg('--days', context.cityPath('learn/days.json')),
});

const problems = [];
const game = assemble(docs, { archive, everything }, (msg) => problems.push(msg));
quitOn(problems);

const items = chosenFrom(game, everything);
const { decoys, dates } = decoysFor(game, docs, everything);
const made = Object.keys(game.made).length ? game.made : undefined;
await writeQuiz(outFile, { city, items, decoys, ...(made && { made }) }, dates);
