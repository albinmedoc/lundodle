import { dateKey } from '../src/app/daily.mts';
import { PLAYED, pin, pinned } from './lib/played.mts';
import { arg, cityArg, readJson } from './lib/args.mts';
import { cityContext, readCityJson, runtimeCityConfig, writeCityText } from './lib/city.mts';
import { assertQuizCity } from './lib/quiz.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const quiz = readJson(context.buildPath('data/quiz.json'));
assertQuizCity(quiz, runtimeCityConfig(context.config));
const played = PLAYED;
const { days } = readCityJson(context, played);
const today = dateKey();
const now = pin(quiz, days, today);
writeCityText(context, played, pinned(now));
console.log(`${Object.keys(now).length - Object.keys(days).length} days added, ${Object.keys(now).length} in all, through ${today}`);
