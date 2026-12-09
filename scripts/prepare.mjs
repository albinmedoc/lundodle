import { arg, cityArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';
import { runNodeStep } from './lib/orchestrate.mts';

const city = cityArg();
const root = arg('--city-root', undefined);
const context = cityContext(city, root);
const cityRoot = root ? ['--city-root', root] : [];
const selected = ['--city', city, ...cityRoot];
const steps = [
  ['scripts/fetch-app-assets.mjs'],
  ['scripts/build-icons.mjs'],
  ['scripts/build-style.mjs', ...selected],
  ['scripts/fetch-dev-assets.mjs', ...selected],
  ['scripts/stage-map.mjs', ...selected],
  ['scripts/build-quiz.mjs', ...selected],
  ['scripts/build-quiz.mjs', '--all', ...selected],
];

for (const step of steps) {
  const status = runNodeStep(step, 'prepare', context.root);
  if (status !== 0) process.exit(status);
}
