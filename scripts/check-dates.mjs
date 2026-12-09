import { execFileSync } from 'node:child_process';
import { dateKey } from '../app/daily.mts';
import { DATED, dateProblems, label } from './lib/dates.mts';
import { PLAYED } from './lib/played.mts';
import { arg, cityArg, readJson } from './lib/args.mts';
import { cityContext } from './lib/city.mts';

const base = arg('--base', 'origin/main');
const context = cityContext(cityArg(), arg('--city-root', undefined));

const git = (...a) => execFileSync('git', a, { cwd: context.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const has = (ref) => { try { git('cat-file', '-e', ref); return true; } catch { return false; } };

if (!base || !has(`${base}^{commit}`)) {
  console.error(`check-dates: ${base ?? '--base'} is not a commit here; fetch it first`);
  process.exit(1);
}

const selectedPath = (file) => context.cityPath(file).slice(context.root.length + 1);
const then = Object.fromEntries(Object.entries(DATED).map(([k, file]) => [k, has(`${base}:${selectedPath(file)}`) ? JSON.parse(git('show', `${base}:${selectedPath(file)}`)) : null]));
const now = Object.fromEntries(Object.entries(DATED).map(([k, file]) => [k, readJson(context.cityPath(file))]));
const last = Object.keys(readJson(context.cityPath(PLAYED)).days).sort().at(-1);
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
