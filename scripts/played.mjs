import { writeFileSync } from 'node:fs';
import { dateKey } from '../app/daily.mts';
import { PLAYED, pin, pinned } from './lib/played.mts';
import { arg, cityArg, readJson } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';
import { assertQuizCity } from './lib/quiz.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const quiz = readJson(context.buildPath('data/quiz.json'));
assertQuizCity(quiz, runtimeCityConfig(context.config));
const played = context.cityPath(PLAYED);
const { days } = readJson(played);
const today = dateKey();
const now = pin(quiz, days, today);
writeFileSync(played, pinned(now));
console.log(`${Object.keys(now).length - Object.keys(days).length} days added, ${Object.keys(now).length} in all, through ${today}`);
