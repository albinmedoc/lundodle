import { sv } from '../../src/app/text/sv.mts';
import type { CityConfig } from '../../src/types/city.ts';

const PLACEHOLDER = /{{([A-Za-z][A-Za-z0-9]*)}}/g;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] as string);
}

export function renderTemplate(template: string, values: Record<string, string>): string {
  if (/{{{|}}}/.test(template)) throw new Error('unknown template placeholder: triple braces');
  if (/{{|}}/.test(template.replace(PLACEHOLDER, ''))) throw new Error('unknown template placeholder');
  const used = new Set<string>();
  const rendered = template.replace(PLACEHOLDER, (_, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`missing template value: ${name}`);
    used.add(name);
    return escapeHtml(values[name]);
  });
  const unused = Object.keys(values).find((name) => !used.has(name));
  if (unused) throw new Error(`unused template value: ${unused}`);
  return rendered;
}

export function siteModel(city: CityConfig): Record<string, string> {
  return {
    productName: city.productName,
    cityId: city.id,
    storageNamespace: city.storageNamespace,
    description: sv.site.description(city.cityName),
    canonicalUrl: `https://${city.domain}/`,
    ogImageUrl: `https://${city.domain}/icons/og.png`,
    ogImageAlt: city.ogImageAlt,
    keyboardHint: sv.site.keyboardHint,
    guestThanksBefore: sv.site.guestThanksBefore,
    guestThanksMiddle: sv.site.guestThanksMiddle,
    begin: sv.site.begin,
    guess: sv.site.guess,
    unpinLabel: sv.site.unpinLabel,
    points: sv.site.points,
    next: sv.site.next,
    close: sv.site.close,
    readMore: sv.site.readMore,
    streetView: sv.site.streetView,
    elsewhereLink: sv.site.elsewhereLink(city.domain),
    elsewhereAfter: sv.site.elsewhereAfter,
    builderLink: sv.site.builderLink,
    builderPhone: sv.site.builderPhone,
    share: sv.site.share,
    shareNative: sv.site.shareNative,
    practise: sv.site.practise,
    again: sv.site.again,
    showMap: sv.site.showMap,
    install: sv.site.install,
    reportUrl: `https://github.com/${city.repository}/issues/new`,
    report: sv.site.report,
    mapTipLabel: sv.site.mapTipLabel,
    mapTipText: sv.site.mapTipText,
    tagline: sv.site.tagline(city.cityName),
  };
}
