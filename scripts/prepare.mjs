import { args, cityArg } from './lib/args.mts';
import { runNodeStep } from './lib/orchestrate.mts';

const city = cityArg();
const rootAt = args.indexOf('--city-root');
const cityRoot = rootAt >= 0 ? ['--city-root', args[rootAt + 1]] : [];
const selected = ['--city', city, ...cityRoot];
const steps = [
  ['scripts/fetch-app-assets.mjs'],
  ['scripts/build-icons.mjs'],
  ['scripts/build-style.mjs', ...selected],
  ['scripts/fetch-dev-assets.mjs'],
  ['scripts/stage-map.mjs', ...selected],
  ['scripts/build-quiz.mjs', ...selected],
  ['scripts/build-quiz.mjs', '--all', ...selected],
];

for (const step of steps) {
  const status = runNodeStep(step, 'prepare');
  if (status !== 0) process.exit(status);
}
