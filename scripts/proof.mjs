import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dateKey } from '../app/daily.mts';
import { dataPaths, differs, proofOf } from './lib/proof.mts';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';

const base = arg('--base', 'origin/main');
const context = cityContext(cityArg(), arg('--city-root', undefined));
const city = context.config.id;
const selected = runtimeCityConfig(context.config);
const today = dateKey();
const git = (...a) => execFileSync('git', a, { cwd: context.root, encoding: 'utf8' });

const data = dataPaths(context);
const touched = git('diff', '--name-only', base, '--').split('\n').filter((file) => data.some((path) => file === path || file.startsWith(`${path}/`)));
if (touched.length) {
  console.log(`proof: the data differs from ${base} (${touched.slice(0, 3).join(', ')}${touched.length > 3 ? ', …' : ''}), so the game is meant to`);
  process.exit(0);
}

const there = mkdtempSync(join(tmpdir(), 'proof-'));
git('worktree', 'add', '--detach', there, base);
let before;
try {
  const node = (...a) => execFileSync(process.execPath, a, { cwd: there, stdio: ['ignore', 'ignore', 'inherit'] });
  node(resolve(there, 'scripts/fetch-dev-assets.mjs'), '--city', city, '--city-root', there);
  node(resolve(there, 'scripts/build-quiz.mjs'), '--city', city, '--city-root', there, '--out', resolve(there, `build/${city}/data/quiz.json`), '--pmtiles', resolve(there, `data/cache/${context.config.map.file}`));
  node(resolve(there, 'scripts/build-quiz.mjs'), '--city', city, '--city-root', there, '--all', '--out', resolve(there, `build/${city}/data/quiz-all.json`), '--pmtiles', resolve(there, `data/cache/${context.config.map.file}`));
  before = await proofOf(there, today, selected);
} finally {
  git('worktree', 'remove', '--force', there);
}

const changed = differs(before, await proofOf(context.root, today, selected));
if (changed.length) {
  console.error(`proof: this build is not the game ${base} builds`);
  for (const what of changed) console.error(`  - ${what}`);
  process.exit(1);
}
console.log(`proof: the game ${base} builds, from the data files to what every day through ${Object.keys(before.days).at(-1)} asks, shows and scores`);
