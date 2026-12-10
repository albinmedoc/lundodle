import { arg, cityArg } from './lib/args.mts';
import { assertCityCoreContent, cityContext } from './lib/city.mts';
import { runNodeStep } from './lib/orchestrate.mts';

const city = cityArg();
const root = arg('--city-root', undefined);
const context = cityContext(city, root);
try {
  assertCityCoreContent(context);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const cityRoot = root ? ['--city-root', root] : [];
const selected = ['--city', city, ...cityRoot];

for (const step of [
  ['scripts/prepare.mjs', ...selected],
  ['scripts/build-site.mjs', ...selected],
]) {
  const status = runNodeStep(step, 'build');
  if (status !== 0) process.exit(status);
}
