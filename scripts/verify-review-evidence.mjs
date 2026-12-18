#!/usr/bin/env node
import { resolve } from 'node:path';
import { applyVerification, verificationPlan, verificationSummary } from './lib/review-evidence-verification.mts';

const USAGE = `usage: node scripts/verify-review-evidence.mjs <check|apply> --city ID --landmarks PATH --areas PATH --streets PATH

check validates complete committed evidence and writes nothing.
apply atomically changes only the selected verified flags after the same validation.`;

function options(tokens) {
  const allowed = new Set(['--city', '--landmarks', '--areas', '--streets', '--root']);
  const found = new Map();
  for (let index = 0; index < tokens.length; index += 2) {
    const option = tokens[index];
    if (!allowed.has(option)) throw new Error(`unknown option: ${option}\n${USAGE}`);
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
function main(argv) {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    console.log(USAGE);
    return argv.length === 0 ? 1 : 0;
  }
  const [mode, ...tokens] = argv;
  if (!['check', 'apply'].includes(mode)) throw new Error(`unknown command: ${mode}\n${USAGE}`);
  const found = options(tokens);
  const root = resolve(found.get('--root') ?? new URL('..', import.meta.url).pathname);
  const plan = verificationPlan({
    root,
    city: required(found, '--city'),
    evidence: {
      landmarks: required(found, '--landmarks'),
      areas: required(found, '--areas'),
      streets: required(found, '--streets'),
    },
  });
  if (mode === 'apply') applyVerification(plan);
  process.stdout.write(verificationSummary(plan, mode));
  return 0;
}

try { process.exitCode = main(process.argv.slice(2)); }
catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
