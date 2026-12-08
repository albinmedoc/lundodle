import { renderTemplate } from './template.mts';

type Mount = { url: string, dir?: string, file?: string };

export const MOUNTS: Mount[] = [
  { url: '/', dir: 'app' },
  { url: '/style.json', file: 'build/style.json' },
  { url: '/data/quiz.json', file: 'build/data/quiz.json' },
  { url: '/malmo.pmtiles', file: 'data/cache/malmo.pmtiles' },
  { url: '/bygg/', dir: 'bygg' },
  { url: '/bygg/data/all.json', file: 'build/data/quiz-all.json' },
  { url: '/bygg/data/longlist.json', file: 'places/longlist.json' },
];

export const DEV_MOUNTS: Mount[] = [
  { url: '/dev/', dir: 'dev' },
  { url: '/dev/data/review.json', file: 'build/review.json' },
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
