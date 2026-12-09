import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { arg, cityArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const source = context.path(`data/cache/${context.config.map.file}`);
const target = context.cachePath('map.pmtiles');
if (!existsSync(source)) throw new Error(`legacy map asset is unavailable for ${context.config.id}: ${source}`);
mkdirSync(context.cache, { recursive: true });
cpSync(source, target);
console.log(`stage-map: ${source} → ${target}`);
