import { writeFileSync } from 'node:fs';
import { dateKey } from '../app/daily.mts';
import { PLAYED, pin, pinned } from './lib/played.mts';
import { arg, cityArg, readJson } from './lib/args.mts';
import { cityContext } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const quiz = readJson(context.buildPath('data/quiz.json'));
const { days } = readJson(PLAYED);
const today = dateKey();
const now = pin(quiz, days, today);
writeFileSync(PLAYED, pinned(now));
console.log(`${Object.keys(now).length - Object.keys(days).length} days added, ${Object.keys(now).length} in all, through ${today}`);
