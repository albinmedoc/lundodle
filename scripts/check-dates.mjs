import { dateKey } from '../src/app/daily.mts';
import { DATED, dateProblems, label } from './lib/dates.mts';
import { PLAYED } from './lib/played.mts';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, readCityJson } from './lib/city.mts';
import { gitCityTextAtCommit, resolveGitCommit } from './lib/git-city.mts';

const base = arg('--base', 'origin/main');
const context = cityContext(cityArg(), arg('--city-root', undefined));

let commit;
try { commit = resolveGitCommit(context, base); } catch (error) {
  console.error(`check-dates: ${error.message}`);
  process.exit(1);
}

const then = Object.fromEntries(Object.entries(DATED).map(([k, file]) => {
  const text = gitCityTextAtCommit(context, commit, file);
  return [k, text === null ? null : JSON.parse(text)];
}));
const now = Object.fromEntries(Object.entries(DATED).map(([k, file]) => [k, readCityJson(context, file)]));
const last = Object.keys(readCityJson(context, PLAYED).days).sort().at(-1);
const today = dateKey();
const { fresh, problems } = dateProblems(then, now, last, today);

if (!fresh.length) console.log(`check-dates: no date differs from ${base}`);
else {
  console.log(`check-dates: compared with ${base} on ${today}`);
  for (const d of fresh) console.log(`  ${label(d)}`);
}
if (problems.length) {
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
