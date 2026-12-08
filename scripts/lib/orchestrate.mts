import { spawnSync } from 'node:child_process';

export function runNodeStep(step: string[], label: string): number {
  const runner = process.env.LUNDODLE_CHILD_RUNNER || process.execPath;
  console.log(`${label}: node ${step.join(' ')}`);
  const { status, error } = spawnSync(runner, step, { stdio: 'inherit' });
  if (error) {
    console.error(`${label}: node ${step.join(' ')} failed: ${error.message}`);
    return 1;
  }
  if (status !== 0) console.error(`${label}: node ${step.join(' ')} failed`);
  return status ?? 1;
}
