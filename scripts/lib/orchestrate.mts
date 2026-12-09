import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export function runNodeStep(step: string[], label: string, cwd = SCRIPT_ROOT): number {
  const runner = process.env.LUNDODLE_CHILD_RUNNER || process.execPath;
  console.log(`${label}: node ${step.join(' ')}`);
  const command = [resolve(SCRIPT_ROOT, step[0]), ...step.slice(1)];
  const { status, error } = spawnSync(runner, command, { cwd, stdio: 'inherit' });
  if (error) {
    console.error(`${label}: node ${step.join(' ')} failed: ${error.message}`);
    return 1;
  }
  if (status !== 0) console.error(`${label}: node ${step.join(' ')} failed`);
  return status ?? 1;
}
