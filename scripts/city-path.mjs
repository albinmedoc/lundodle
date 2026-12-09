import { cityArg, takeArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';

const args = process.argv.slice(2);
const city = cityArg(args);
const root = takeArg(args, '--city-root', undefined);
takeArg(args, '--city', undefined);
if (args.length !== 1) throw new Error('usage: node scripts/city-path.mjs [--city id] [--city-root root] relative-path');
process.stdout.write(cityContext(city, root).cityPath(args[0]));
