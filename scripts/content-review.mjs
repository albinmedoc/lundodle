#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { composeContentReview, createContentReviewServer, proposedEvidencePath, validateEvidence } from './lib/content-review.mts';

function options(tokens, allowed) {
  const found = new Map();
  for (let index = 0; index < tokens.length; index += 2) {
    const option = tokens[index];
    if (!allowed.has(option)) throw new Error(`unknown option: ${option}`);
    if (found.has(option)) throw new Error(`duplicate option: ${option}`);
    const value = tokens[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${option} requires a value`);
    found.set(option, value);
  }
  return found;
}
function required(found, option) {
  const value = found.get(option);
  if (!value) throw new Error(`${option} is required`);
  return value;
}
function integer(found, option, fallback) {
  const raw = found.get(option);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${option} must be a positive integer`);
  return Number(raw);
}

async function main(argv) {
  const [mode, ...tokens] = argv;
  if (!['serve', 'validate'].includes(mode)) throw new Error('usage: node scripts/content-review.mjs <serve|validate> --kind <area|street> --city ID --workspace ABSOLUTE_PATH');
  const allowed = new Set(['--kind', '--city', '--workspace', '--root', '--start', '--limit', ...(mode === 'serve' ? ['--port'] : ['--file'])]);
  const found = options(tokens, allowed);
  const kind = required(found, '--kind');
  if (!['area', 'street'].includes(kind)) throw new Error('--kind must be area or street');
  const root = resolve(found.get('--root') ?? new URL('..', import.meta.url).pathname);
  const city = required(found, '--city');
  const workspace = required(found, '--workspace');
  const start = integer(found, '--start', 1);
  const limit = integer(found, '--limit', 10);
  const payload = composeContentReview({ kind, root, city, workspace, start, limit });
  if (mode === 'serve') {
    const port = integer(found, '--port', 8080);
    if (port > 65535) throw new Error('--port must be from 0 to 65535');
    const server = createContentReviewServer({ root, workspace, payload });
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const selectedPort = typeof address === 'object' && address ? address.port : port;
      console.log(`${kind === 'area' ? 'Områdesgranskning' : 'Gatugranskning'}: http://127.0.0.1:${selectedPort}/`);
    });
  } else {
    const file = required(found, '--file');
    const evidence = validateEvidence(payload, JSON.parse(readFileSync(file, 'utf8')));
    const destination = proposedEvidencePath({ ...payload, reviewDate: evidence.reviewDate }, root);
    console.log('Evidence is valid. No files were written.');
    console.log(`Proposed destination: ${relative(root, destination).split('\\').join('/')}`);
  }
}

try { await main(process.argv.slice(2)); }
catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
