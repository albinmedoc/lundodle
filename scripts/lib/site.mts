import { renderTemplate } from './template.mts';
import type { CityContext } from './city.mts';
import { lstatSync, statSync } from 'node:fs';

export type Mount = { url: string, dir?: string, file?: string, cityFile?: string, generatedDir?: string, generatedFile?: string };
export type BrandingGuard = { assertDirectories: () => void };

const REQUIRED_BRANDING_ARTIFACTS = [
  'app/icons/icon.svg',
  'app/icons/icon-180.png',
  'app/icons/icon-192.png',
  'app/icons/icon-512.png',
  'app/icons/icon-maskable-512.png',
  'app/icons/og.png',
  'app/manifest.webmanifest',
];

export function assertBrandingArtifacts(context: CityContext): BrandingGuard {
  const missing = REQUIRED_BRANDING_ARTIFACTS.filter((relative) => {
    try { return !statSync(context.buildPath(relative)).isFile(); } catch { return true; }
  });
  if (missing.length) throw new Error(`missing selected city branding artifacts: ${missing.map((relative) => context.buildPath(relative)).join(', ')}`);

  const directories = ['app', 'app/icons'].map((relative) => {
    const path = context.buildPath(relative);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`unsafe selected city branding directory: ${path}`);
    return { relative, dev: stat.dev, ino: stat.ino };
  });
  return {
    assertDirectories: () => {
      for (const expected of directories) {
        const path = context.buildPath(expected.relative);
        const stat = lstatSync(path);
        if (stat.isSymbolicLink() || !stat.isDirectory() || stat.dev !== expected.dev || stat.ino !== expected.ino) {
          throw new Error(`selected city branding directory was replaced or removed: ${path}`);
        }
      }
    },
  };
}

export const mountsFor = (context: CityContext): Mount[] => [
  { url: '/', dir: context.path('src/app') },
  { url: '/icons/', generatedDir: 'app/icons' },
  { url: '/manifest.webmanifest', generatedFile: 'app/manifest.webmanifest' },
  { url: '/style.json', file: context.buildPath('style.json') },
  { url: '/data/quiz.json', file: context.buildPath('data/quiz.json') },
  { url: '/map.pmtiles', file: context.cachePath('map.pmtiles') },
  { url: '/bygg/', dir: context.path('src/day-builder') },
  { url: '/bygg/data/all.json', file: context.buildPath('data/quiz-all.json') },
  { url: '/bygg/data/longlist.json', cityFile: 'places/longlist.json' },
];

export const devMountsFor = (context: CityContext): Mount[] => [
  { url: '/dev/', dir: context.path('dev') },
  { url: '/dev/data/review.json', file: context.buildPath('review.json') },
];

export const MOVED =['/natt/', '/papper/', '/klar/'];

const MOVED_TEMPLATE = `<!doctype html>
<meta charset="utf-8">
<title>{{productName}}</title>
<link rel="canonical" href="/">
<script>location.replace('/' + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=/">
`;

export const movedPage = (productName: string): string => renderTemplate(MOVED_TEMPLATE, { productName });

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.pbf': 'application/x-protobuf',
  '.pmtiles': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
