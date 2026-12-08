import { args, cityArg } from './lib/args.mts';
import { runNodeStep } from './lib/orchestrate.mts';

const city = cityArg();
const rootAt = args.indexOf('--city-root');
const cityRoot = rootAt >= 0 ? ['--city-root', args[rootAt + 1]] : [];
const selected = ['--city', city, ...cityRoot];

for (const step of [
  ['scripts/prepare.mjs', ...selected],
  ['scripts/build-site.mjs', ...selected],
]) {
  const status = runNodeStep(step, 'build');
  if (status !== 0) process.exit(status);
}
