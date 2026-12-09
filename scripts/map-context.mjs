import { arg, cityArg } from './lib/args.mts';
import { cityContext } from './lib/city.mts';
import { mapAssets } from './lib/map-assets.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const generated = arg('--generated', undefined);
if (generated !== undefined) {
  process.stdout.write(context.generatedPath(generated));
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  ...mapAssets(context),
  root: context.root,
  minZoom: context.config.map.minZoom,
  maxZoom: context.config.map.maxZoom,
}));
