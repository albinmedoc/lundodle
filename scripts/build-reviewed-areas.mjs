import { relative } from 'node:path';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, writeGeneratedFiles } from './lib/city.mts';
import { loadReviewedAreas } from './lib/reviewed-areas.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const { source, output } = loadReviewedAreas(context);
const target = relative(context.root, context.buildPath('data/districts.geojson'));
writeGeneratedFiles(context, [{ relative: target, data: output }]);
console.log(`-> ${context.buildPath('data/districts.geojson')}   ${source.areas.length} reviewed areas`);
