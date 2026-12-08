import { cityContext } from './city.mts';
import { devMountsFor, mountsFor } from './site.mts';

const root = new URL('../../', import.meta.url);
const dirs = [...mountsFor(cityContext('malmo')), ...devMountsFor(cityContext('malmo'))].filter((m) => m.dir).sort((a, b) => b.url.length - a.url.length);
const served = dirs.map((m) => new URL(`${m.dir}/`, root).href);

export async function resolve(specifier: string, context: { parentURL?: string }, next: (specifier: string, context: object) => unknown) {
  const fromSite = served.some((dir) => context.parentURL?.startsWith(dir));
  const mount = fromSite && specifier.startsWith('/') ? dirs.find((m) => specifier.startsWith(m.url)) : null;
  if (!mount) return next(specifier, context);
  return next(new URL(`${mount.dir}/${specifier.slice(mount.url.length)}`, root).href, context);
}
