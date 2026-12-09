import { runNodeStep } from './lib/orchestrate.mts';

if (process.env.npm_command !== 'run-script') {
  console.log('prepare: skipped during automatic npm lifecycle');
  process.exit(0);
}
const status = runNodeStep(['scripts/prepare.mjs', ...process.argv.slice(2)], 'npm prepare');
if (status !== 0) process.exit(status);
