import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { dateKey } from '../src/app/daily.mts';
import { differs, proofOf, proofOfHistoricalAppLayout } from './lib/proof.mts';
import { gitDataChangesAtCommit, resolveGitCommit } from './lib/git-city.mts';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, runtimeCityConfig } from './lib/city.mts';
import { devAssetPaths } from './lib/dev-assets.mts';

const base = arg('--base', 'origin/main');
const context = cityContext(cityArg(), arg('--city-root', undefined));
const city = context.config.id;
const selected = runtimeCityConfig(context.config);
const today = dateKey();
const git = (...a) => execFileSync('git', a, { cwd: context.root, encoding: 'utf8' });
const commit = resolveGitCommit(context, base);
const has = (path) => {
  try { git('cat-file', '-e', `${commit}:${path}`); return true; } catch { return false; }
};
const oldSources = ['app/daily.mts', 'app/questions.mts'].every(has);
const currentSources = ['src/app/daily.mts', 'src/app/questions.mts'].every(has);
if (oldSources === currentSources) throw new Error(`proof: ${base} must contain exactly one supported source layout`);

const touched = gitDataChangesAtCommit(context, commit);
if (touched.length) {
  console.log(`proof: the data differs from ${base} (${touched.slice(0, 3).join(', ')}${touched.length > 3 ? ', …' : ''}), so the game is meant to`);
  process.exit(0);
}

const there = mkdtempSync(join(tmpdir(), 'proof-'));
git('worktree', 'add', '--detach', there, commit);
let before;
try {
  const node = (...a) => execFileSync(process.execPath, a, { cwd: there, stdio: ['ignore', 'ignore', 'inherit'] });
  for (const file of devAssetPaths(context)) {
    mkdirSync(resolve(there, file, '..'), { recursive: true });
    cpSync(context.generatedPath(file), resolve(there, file));
  }
  const inputs = resolve(there, 'scripts/lib/quiz/inputs.mts');
  const rebased = readFileSync(inputs, 'utf8')
    .replace(/districts: readJson\(context\.path\([^)]+\)\)/, "districts: readJson(context.buildPath('data/districts.geojson'))")
    .replace(/streetIndex: readJson\(context\.path\([^)]+\)\)/, "streetIndex: readJson(context.cachePath('streets.json'))")
    .replace(/shapes: readJson\(context\.path\([^)]+\)\)/, "shapes: readJson(context.cachePath('shapes.json'))");
  writeFileSync(inputs, rebased);
  const map = resolve(there, `.cache/${city}/map.pmtiles`);
  node(resolve(there, 'scripts/build-quiz.mjs'), '--city', city, '--city-root', there, '--out', resolve(there, `build/${city}/data/quiz.json`), '--pmtiles', map);
  node(resolve(there, 'scripts/build-quiz.mjs'), '--city', city, '--city-root', there, '--all', '--out', resolve(there, `build/${city}/data/quiz-all.json`), '--pmtiles', map);
  const historicalCityFile = resolve(there, relative(context.root, context.cityPath('city.json')));
  const historicalCity = JSON.parse(readFileSync(historicalCityFile, 'utf8'));
  if (historicalCity?.map && !Object.hasOwn(historicalCity.map, 'builderCenter')
      && JSON.stringify(Object.keys(historicalCity.map).sort()) === JSON.stringify(['maxZoom', 'minZoom'])) {
    historicalCity.map.builderCenter = context.config.map.builderCenter;
    writeFileSync(historicalCityFile, `${JSON.stringify(historicalCity, null, 2)}\n`);
  }
  const historicalProof = oldSources ? proofOfHistoricalAppLayout : proofOf;
  before = await historicalProof(there, today, selected, { allowLegacyMissingCityName: true });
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
