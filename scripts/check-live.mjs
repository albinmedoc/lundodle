import { dateKey, laterKey } from '../src/app/daily.mts';
import { AHEAD, behind } from './lib/live.mts';
import { SOONEST } from './lib/made.mts';
import { arg, readJson, requiredCityArg } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';
import { assertQuizCity } from './lib/quiz.mts';

const context = cityContext(requiredCityArg(), arg('--city-root', undefined));
const site = arg('--site', `https://${context.config.domain}`);
const file = arg('--quiz', context.buildPath('data/quiz.json'));

const res = await fetch(`${site}/data/quiz.json`, { cache: 'no-store' });
if (!res.ok) {
  console.error(`check-live: ${site}/data/quiz.json answered ${res.status}`);
  process.exit(1);
}
const live = await res.json();
const main = readJson(file);
const selected = runtimeCityConfig(context.config);
assertQuizCity(main, selected);
assertQuizCity(live, selected);
const today = dateKey();
const days = behind(live, main, today);

if (!days.length) console.log(`check-live: ${site} deals the same sets as ${file} for the next ${AHEAD} days`);
else {
  console.log(`check-live: ${site} deals another set than ${file} from ${days[0]}, on ${days.length} of the next ${AHEAD} days`);
  if (days[0] <= laterKey(today, SOONEST)) {
    console.error(`  - ${days[0]} is ${SOONEST} days away or less: release before then`);
    process.exit(1);
  }
}
