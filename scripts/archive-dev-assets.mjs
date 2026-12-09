import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, explicitPath, readGeneratedFile } from './lib/city.mts';
import { devAssetPaths, devAssetsArchiveName } from './lib/dev-assets.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const output = arg('--out', context.path(devAssetsArchiveName(context)));
const stage = mkdtempSync(join(tmpdir(), `dev-assets-${context.config.id}-`));
const target = () => explicitPath(context, output);
let temporary;
try {
  for (const relative of devAssetPaths(context)) {
    const file = join(stage, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, readGeneratedFile(context, relative));
  }
  mkdirSync(dirname(target()), { recursive: true });
  temporary = join(dirname(target()), `.${basename(target())}.${process.pid}.${randomUUID()}.tmp`);
  execFileSync('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-czf', explicitPath(context, temporary), '-C', stage, ...devAssetPaths(context)], { cwd: context.root, stdio: 'inherit' });
  renameSync(explicitPath(context, temporary), target());
  process.stdout.write(`${target()}\n`);
} finally {
  rmSync(stage, { recursive: true, force: true });
  if (temporary) {
    try { rmSync(explicitPath(context, temporary), { force: true }); } catch {}
  }
}
