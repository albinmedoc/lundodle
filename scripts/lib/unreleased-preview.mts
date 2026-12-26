import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { assertCitySourceContent } from './city-source-content.mts';
import { cityContext, readCityJson, runtimeCityConfig, writeGeneratedFiles } from './city.mts';
import { loadReviewedAreas } from './reviewed-areas.mts';
import { assertRetainedReviewedAreaInputs, assertTrustedReviewedAreaInputs, captureRetainedReviewedAreaInputs, retainedReviewedAreaInputs, snapshotTransformedReviewedAreaInputs } from './reviewed-area-preview-trust.mts';
import { validateDevAsset } from './map-asset-validation.mts';
import { assertQuizCity } from './quiz.mts';
import { assertBrandingArtifacts } from './site.mts';
import { CONTENT_REVIEW_MANIFEST, clearContentReviewAttestation, createContentReviewTrust, writeContentReviewAttestation } from './content-review-attestation.mts';
import { dailySet } from '../../src/app/daily.mts';

const CONTROLLER_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url))), MODES = new Set(['build', 'serve']), MARKER = '.lundodle-unreleased-preview.json';

type Identity = { path: string, dev: bigint, ino: bigint }; type ChildSpec = { stage: string, city: string, executable: string, args: string[], cwd: string, quiet?: boolean };
type TreeEntry = { mode: string, type: string, oid: string, path: string }; type EntryType = 'directory' | 'file' | 'symlink' | 'other';
type WorkspaceEntry = { path: string, type: EntryType, dev: bigint, ino: bigint };
type PathBaseline = Map<string, Omit<WorkspaceEntry, 'path'>>;
type BuildSignals = {
  forwarded?: NodeJS.Signals,
  beforeChild(): void,
  activate(child: ChildProcess): void,
  close(child: ChildProcess): void,
  dispose(): void,
};

function parseOptions(tokens: string[], allowed: Set<string>): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < tokens.length; index += 2) {
    const option = tokens[index];
    if (!option?.startsWith('--')) throw new Error(`unknown argument: ${option}`);
    if (!allowed.has(option)) throw new Error(`unknown option: ${option}`);
    if (values.has(option)) throw new Error(`duplicate option: ${option}`);
    const value = tokens[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${option} requires a value`);
    values.set(option, value);
  }
  return values;
}

function required(options: Map<string, string>, option: string): string {
  const value = options.get(option);
  if (!value) throw new Error(`${option} is required`);
  return value;
}

function citySyntax(city: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(city)) throw new Error(`unknown city: ${city}`);
}

function citySources(root: string, city: string): { directory: string, registry: string } {
  const context = cityContext(city, root);
  const parent = relative(root, dirname(context.cityRoot)).split(sep).join('/');
  return { directory: `${parent}/${city}`, registry: `${parent}/released.json` };
}

function overlapsController(path: string): boolean {
  return path === CONTROLLER_ROOT || path.startsWith(`${CONTROLLER_ROOT}${sep}`) || CONTROLLER_ROOT.startsWith(`${path}${sep}`);
}

function safeNonexistentWorkspace(value: string): string {
  if (!isAbsolute(value)) throw new Error('--workspace must be absolute');
  const workspace = resolve(value);
  if (overlapsController(workspace)) throw new Error('--workspace must be outside the controller repository');
  let current = parse(workspace).root;
  for (const part of relative(current, workspace).split(sep).filter(Boolean)) {
    current = resolve(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) throw new Error(`--workspace path contains a symlink: ${current}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw error;
    }
  }
  if (existsSync(workspace)) throw new Error('--workspace must not exist');
  let ancestor = dirname(workspace);
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  const realAncestor = realpathSync(ancestor);
  if (overlapsController(realAncestor)) throw new Error('--workspace resolves through the controller repository');
  return workspace;
}

function safeExistingWorkspace(value: string): string {
  if (!isAbsolute(value)) throw new Error('--workspace must be absolute');
  const workspace = resolve(value);
  if (overlapsController(workspace)) throw new Error('--workspace must be outside the controller repository');
  let current = parse(workspace).root;
  for (const part of relative(current, workspace).split(sep).filter(Boolean)) {
    current = resolve(current, part);
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error(`--workspace path contains a symlink: ${current}`);
  }
  if (!lstatSync(workspace).isDirectory()) throw new Error('--workspace must be an existing directory');
  if (realpathSync(workspace) !== workspace) throw new Error('--workspace has an unsafe alias');
  return workspace;
}

function included(file: string, city: string): boolean {
  const { directory, registry } = citySources(CONTROLLER_ROOT, city);
  const selected = ['package.json', 'package-lock.json', 'tsconfig.json', registry].includes(file)
    || ['src/', 'scripts/', 'dev/', `${directory}/`].some((prefix) => file.startsWith(prefix));
  return selected && !new RegExp(`^${directory}/wrangler(?:\\.|/)`).test(file);
}

function git(operation: string, args: string[]): Buffer {
  const runner = ['head', 'dirty', 'head-recheck'].includes(operation) ? process.env.LUNDODLE_PREVIEW_GIT_RUNNER : undefined;
  const result = runner
    ? spawnSync(process.execPath, [runner, JSON.stringify({ operation, args, cwd: CONTROLLER_ROOT })], { cwd: CONTROLLER_ROOT, encoding: null, env: process.env })
    : spawnSync('git', args, { cwd: CONTROLLER_ROOT, encoding: null });
  if (result.status !== 0) {
    const detail = Buffer.isBuffer(result.stderr) ? result.stderr.toString().trim() : '';
    throw new Error(`git ${operation} failed with ${result.signal ? `signal ${result.signal}` : `status ${result.status}`}${detail ? `: ${detail}` : ''}`);
  }
  return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.alloc(0);
}

function revision(operation = 'head'): string {
  const value = git(operation, ['rev-parse', '--verify', 'HEAD^{commit}']).toString().trim();
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error('cannot resolve controller revision');
  return value;
}

function validatedRevision(operation: string, retained: string): string {
  const resolved = git(operation, ['rev-parse', '--verify', `${retained}^{commit}`]).toString().trim();
  if (!/^[0-9a-f]{40}$/.test(resolved) || resolved !== retained) throw new Error('preview marker controller revision is invalid');
  return resolved;
}

function retainedTree(retained: string, city: string): TreeEntry[] {
  return git('tree', ['ls-tree', '-rz', '--full-tree', retained]).toString().split('\0').filter(Boolean).map((entry) => {
    const match = /^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/.exec(entry);
    if (!match) throw new Error(`invalid Git tree entry: ${entry}`);
    return { mode: match[1], type: match[2], oid: match[3], path: match[4] };
  }).filter((entry) => included(entry.path, city));
}


function assertUnreleasedRevision(city: string, tree: TreeEntry[]): void {
  const { directory, registry } = citySources(CONTROLLER_ROOT, city);
  if (!tree.some((entry) => entry.path === `${directory}/city.json`)) throw new Error(`unknown city: ${city}`);
  const releasedEntry = tree.find((entry) => entry.path === registry);
  if (!releasedEntry) throw new Error('retained revision has no city release registry');
  let released: unknown;
  try { released = JSON.parse(git('blob', ['cat-file', 'blob', releasedEntry.oid]).toString()); } catch { throw new Error('retained revision has an invalid city release registry'); }
  if (!Array.isArray(released) || released.some((id) => typeof id !== 'string')) throw new Error('retained revision has an invalid city release registry');
  if (released.includes(city)) throw new Error(`city is already released: ${city}`);
}

function retainRevision(city: string): { retained: string, tree: TreeEntry[] } {
  const retained = revision();
  const tree = retainedTree(retained, city);
  assertUnreleasedRevision(city, tree);
  const dirty = git('dirty', ['diff', '--name-only', '-z', retained, '--']).toString().split('\0').filter((file) => file && included(file, city));
  if (dirty.length) throw new Error(`included controller files are dirty: ${dirty.join(', ')}`);
  for (const entry of tree) if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw new Error(`unsupported retained tree entry: ${entry.path}`);
  return { retained, tree };
}

function currentIdentity(path: string): string | { dev: bigint, ino: bigint } {
  try {
    const stat = lstatSync(path, { bigint: true });
    if (stat.isSymbolicLink()) return 'symlink';
    if (!stat.isDirectory()) return 'non-directory';
    return { dev: stat.dev, ino: stat.ino };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    return `error ${(error as Error).message}`;
  }
}

function requireOwned(identity: Identity, phase: string): void {
  const current = currentIdentity(identity.path);
  if (typeof current === 'object' && current.dev === identity.dev && current.ino === identity.ino) return;
  const found = typeof current === 'object' ? `replacement dev=${current.dev} ino=${current.ino}` : current;
  throw new Error(`workspace ownership mismatch ${phase}: workspace=${identity.path}; owned dev=${identity.dev} ino=${identity.ino}; current ${found}`);
}

function ownedStep<T>(identity: Identity, phase: string, action: () => T): T {
  requireOwned(identity, `before ${phase}`);
  const result = action();
  requireOwned(identity, `after ${phase}`);
  return result;
}

function cleanupOwned(identity: Identity): void {
  const current = currentIdentity(identity.path);
  if (typeof current !== 'object' || current.dev !== identity.dev || current.ino !== identity.ino) {
    const found = typeof current === 'object' ? `replacement dev=${current.dev} ino=${current.ino}` : current;
    throw new Error(`cleanup refused: workspace=${identity.path}; owned dev=${identity.dev} ino=${identity.ino}; current ${found}`);
  }
  rmSync(identity.path, { recursive: true });
}

function copyWorkspace(identity: Identity, tree: TreeEntry[]): void {
  for (const entry of tree) ownedStep(identity, `copy ${entry.path}`, () => {
    const target = resolve(identity.path, entry.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, git('blob', ['cat-file', 'blob', entry.oid]));
    chmodSync(target, entry.mode === '100755' ? 0o755 : 0o644);
  });
}

function buildSignals(): BuildSignals {
  const state: BuildSignals & { active?: ChildProcess, open: boolean, count: number, escalation?: NodeJS.Timeout } = {
    open: false,
    count: 0,
    beforeChild() {
      if (state.forwarded) throw new Error(`preview build interrupted by ${state.forwarded}`);
    },
    activate(child) {
      state.active = child;
      state.open = true;
    },
    close(child) {
      if (state.active !== child) return;
      state.open = false;
      state.active = undefined;
      if (state.escalation) clearTimeout(state.escalation);
      state.escalation = undefined;
    },
    dispose() {
      if (state.escalation) clearTimeout(state.escalation);
      process.removeListener('SIGINT', sigint);
      process.removeListener('SIGTERM', sigterm);
    }
  };
  const forward = (signal: NodeJS.Signals) => {
    state.forwarded ??= signal;
    if (!state.open || !state.active) return;
    state.active.kill(signal);
    state.count += 1;
    if (state.escalation) clearTimeout(state.escalation);
    state.escalation = setTimeout(() => { if (state.open && state.active) state.active.kill('SIGKILL'); }, state.count === 1 ? 1000 : 100);
    state.escalation.unref();
  };
  const sigint = () => forward('SIGINT');
  const sigterm = () => forward('SIGTERM');
  process.on('SIGINT', sigint);
  process.on('SIGTERM', sigterm);
  return state;
}

async function runChild(spec: ChildSpec, signals: BuildSignals): Promise<void> {
  signals.beforeChild();
  const runner = process.env.LUNDODLE_PREVIEW_CHILD_RUNNER;
  const child = runner
    ? spawn(process.execPath, [runner, JSON.stringify(spec)], { cwd: spec.cwd, stdio: spec.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', env: process.env })
    : spawn(spec.executable, spec.args, { cwd: spec.cwd, stdio: spec.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', env: process.env });
  signals.activate(child);
  let stdout = '';
  let stderr = '';
  if (spec.quiet) {
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => stdout += chunk);
    child.stderr?.on('data', (chunk) => stderr += chunk);
  }
  const result = await new Promise<{ status: number | null, signal: NodeJS.Signals | null }>((finish, reject) => {
    child.once('error', reject);
    child.once('close', (status, signal) => finish({ status, signal }));
  }).finally(() => signals.close(child));
  if (signals.forwarded) throw new Error(`preview build interrupted by ${signals.forwarded}`);
  if (result.status !== 0) {
    const outcome = result.signal ? `signal ${result.signal}` : `status ${result.status}`;
    const detail = spec.quiet ? `${stdout}${stderr}`.trim() : '';
    throw new Error(`${spec.stage} failed with ${outcome}${detail ? `: ${detail}` : ''}`);
  }
}

function transformWorkspace(identity: Identity, city: string): void {
  const cityRoot = cityContext(city, identity.path).cityRoot;
  const read = (file: string): any => JSON.parse(readFileSync(resolve(cityRoot, file), 'utf8'));
  ownedStep(identity, 'source validation before transformation', () => assertCitySourceContent({ id: city, read }));
  const core = read('learn/core.json');
  const pending = read('learn/pending.json');
  const places = read('places/places.json');
  const pendingLandmarks = [...(pending.landmarks ?? [])];
  const sections = ['areas', 'streets', 'bridges', 'landmarks'];
  const names = new Set(sections.flatMap((section) => core.core[section]));
  for (const section of sections) {
    const entries = pending[section] ?? [];
    const pendingNames = section === 'landmarks' ? entries.map((entry: any) => entry.name) : entries;
    for (const name of pendingNames) {
      if (names.has(name)) throw new Error(`preview content collision: ${name}`);
      names.add(name);
      core.core[section].push(name);
    }
    pending[section] = [];
  }
  places.places.push(...pendingLandmarks);
  const write = (file: string, value: unknown) => ownedStep(identity, `write ${file}`, () => writeFileSync(resolve(cityRoot, file), `${JSON.stringify(value, null, 2)}\n`));
  write('learn/core.json', core);
  write('learn/pending.json', pending);
  write('places/places.json', places);
  ownedStep(identity, 'source validation after transformation', () => {
    assertCitySourceContent({ id: city, read });
    if (!sections.some((section) => core.core[section].length)) throw new Error(`preview city ${city} has no core content`);
  });
}

const cityArgs = (city: string, workspace: string): string[] => ['--city', city, '--city-root', workspace];
const nodeStep = (stage: string, script: string, city: string, workspace: string, extra: string[] = []): ChildSpec => ({ stage, city, executable: process.execPath, args: [resolve(workspace, 'scripts', script), ...cityArgs(city, workspace), ...extra], cwd: workspace });

function validateAssets(workspace: string, city: string): void {
  const core = readCityJson(cityContext(city, workspace), 'learn/core.json').core;
  const assets = [
    { file: `build/${city}/data/districts.geojson`, allowEmpty: core.areas.length === 0 },
    { file: `.cache/${city}/map.pmtiles`, allowEmpty: false },
    { file: `.cache/${city}/streets.json`, allowEmpty: core.streets.length === 0 },
    { file: `.cache/${city}/shapes.json`, allowEmpty: core.bridges.length === 0 && core.landmarks.length === 0 }
  ];
  for (const { file, allowEmpty } of assets) validateDevAsset(file, readFileSync(resolve(workspace, file)), { allowEmpty });
}

type StreetBuildMode = 'empty' | 'bbox' | 'canonical';

function previewStreetBuildMode(workspace: string, city: string, reviewedAreas: boolean): StreetBuildMode {
  const context = cityContext(city, workspace);
  const core = readCityJson(context, 'learn/core.json').core;
  const districtsBytes = readFileSync(context.buildPath('data/districts.geojson'));
  validateDevAsset(`build/${city}/data/districts.geojson`, districtsBytes, { allowEmpty: true });
  if (reviewedAreas) {
    if (core.streets.length) return 'bbox';
    writeGeneratedFiles(context, [{ relative: relative(context.root, context.cachePath('streets.json')), data: '[]' }]);
    return 'empty';
  }
  if (JSON.parse(districtsBytes.toString('utf8')).features.length || core.areas.length) return 'canonical';
  if (core.streets.length) return 'bbox';
  writeGeneratedFiles(context, [{ relative: relative(context.root, context.cachePath('streets.json')), data: '[]' }]);
  return 'empty';
}

function validatePlayability(workspace: string, city: string): void {
  const context = cityContext(city, workspace);
  const selected = runtimeCityConfig(context.config);
  const style = JSON.parse(readFileSync(context.buildPath('style.json'), 'utf8'));
  const normal = JSON.parse(readFileSync(context.buildPath('data/quiz.json'), 'utf8'));
  const all = JSON.parse(readFileSync(context.buildPath('data/quiz-all.json'), 'utf8'));
  if (!isDeepStrictEqual(style?.metadata?.['lundodle:builder-center'], context.config.map.builderCenter)) throw new Error('preview builder center metadata does not match city profile');
  assertQuizCity(normal, selected);
  assertQuizCity(all, selected);
  if (!Array.isArray(normal.items) || normal.items.length === 0) throw new Error('preview normal quiz must contain items');
  const allNames = new Set(all.items.map((item: any) => item.name));
  for (const item of normal.items) if (!allNames.has(item.name)) throw new Error(`preview all quiz does not contain normal item ${item.name}`);
  const launch = dailySet(normal.city, normal.items, normal.city.dates.launch, normal.decoys ?? [], normal.made);
  const expectedLaunch = Math.min(10, normal.items.length);
  if (launch.length !== expectedLaunch) throw new Error(`preview launch set must contain ${expectedLaunch} questions, got ${launch.length}`);
}

function entryType(stat: { isSymbolicLink(): boolean, isDirectory(): boolean, isFile(): boolean }): EntryType {
  if (stat.isSymbolicLink()) return 'symlink';
  if (stat.isDirectory()) return 'directory';
  if (stat.isFile()) return 'file';
  return 'other';
}

function walk(root: string, found: WorkspaceEntry[] = []): WorkspaceEntry[] {
  if (!existsSync(root)) return found;
  for (const name of readdirSync(root)) {
    const path = resolve(root, name);
    const stat = lstatSync(path, { bigint: true });
    found.push({ path, type: entryType(stat), dev: stat.dev, ino: stat.ino });
    if (stat.isDirectory()) walk(path, found);
  }
  return found;
}

function copiedPathBaseline(workspace: string): PathBaseline {
  return new Map(walk(workspace).map(({ path, ...identity }) => [relative(workspace, path), identity]));
}

function validateBaseline(workspace: string, baseline: PathBaseline): void {
  for (const [local, expected] of baseline) {
    let stat;
    try {
      stat = lstatSync(resolve(workspace, local), { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`post-install baseline entry is missing: ${local}`);
      throw error;
    }
    const type = entryType(stat);
    if (type !== expected.type || stat.dev !== expected.dev || stat.ino !== expected.ino) {
      throw new Error(`post-install baseline entry was replaced: ${local}; expected type=${expected.type} dev=${expected.dev} ino=${expected.ino}; current type=${type} dev=${stat.dev} ino=${stat.ino}`);
    }
  }
}

function forbiddenPublicationPath(path: string): boolean {
  return path.split(sep).some((part) => {
    const lower = part.toLowerCase();
    if (/^\.?wrangler(?:[.-]|$)/.test(lower) || /^\.?cloudflare(?:[.-]|$)/.test(lower)) return true;
    const tokens = lower.split(/[-_.]+/);
    return ['archive', 'publication', 'release', 'stamp'].some((token) => tokens.includes(token));
  });
}

function validateContamination(workspace: string, city: string, baseline: PathBaseline): void {
  validateBaseline(workspace, baseline);
  for (const root of ['build', '.cache']) {
    const path = resolve(workspace, root);
    if (!existsSync(path)) continue;
    for (const entry of readdirSync(path, { withFileTypes: true })) if (entry.name !== city || !entry.isDirectory() || entry.isSymbolicLink()) throw new Error(`preview created forbidden state: ${root}/${entry.name}`);
  }
  for (const entry of walk(workspace)) {
    const local = relative(workspace, entry.path);
    if (baseline.has(local)) continue;
    if (entry.type === 'symlink') throw new Error(`preview created forbidden new symlink: ${local}`);
    if (forbiddenPublicationPath(local)) throw new Error(`preview created forbidden publication state: ${local}`);
  }
}

function validateSite(workspace: string, city: string, baseline: PathBaseline): void {
  const context = cityContext(city, workspace);
  assertBrandingArtifacts(context).assertDirectories();
  const style = JSON.parse(readFileSync(context.buildPath('style.json'), 'utf8'));
  if (style.name !== context.config.cityName || style.sources?.openmaptiles?.url !== 'pmtiles://map.pmtiles') throw new Error('preview style has the wrong city or map identity');
  const manifest = JSON.parse(readFileSync(context.buildPath('app/manifest.webmanifest'), 'utf8'));
  if (manifest.name !== context.config.productName) throw new Error('preview manifest has the wrong product identity');
  const brand = JSON.parse(readFileSync(context.cityPath('assets/brand.json'), 'utf8'));
  const icon = readFileSync(context.buildPath('app/icons/icon.svg'), 'utf8');
  for (const color of Object.values(brand.colors) as string[]) if (!icon.includes(color)) throw new Error(`preview icon is missing brand color ${color}`);
  if (!readFileSync(context.buildPath('site/index.html'), 'utf8').includes(context.config.productName)) throw new Error('preview site has the wrong product identity');
  if (!existsSync(context.buildPath('site/map.pmtiles'))) throw new Error('preview site has no map');
  validateContamination(workspace, city, baseline);
}

function shell(value: string): string {
  return /^[A-Za-z0-9_./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

function success(city: string, workspace: string): void {
  console.log(`Preview workspace: ${workspace}`);
  console.log(`Preview site: ${resolve(workspace, 'build', city, 'site')}`);
  console.log(`Serve: npm run preview:serve -- --city ${city} --workspace ${shell(workspace)}`);
  console.log(`Cleanup: rm -rf -- ${shell(workspace)}`);
  console.log('Warning: this preview is local-only, non-releasable, and performs no publication.');
}

async function buildPreview(city: string, workspace: string): Promise<void> {
  const { retained, tree } = retainRevision(city), directory = citySources(CONTROLLER_ROOT, city).directory;
  const retainedReviewed = retainedReviewedAreaInputs(tree, directory, (oid) => git('blob', ['cat-file', 'blob', oid]));
  clearContentReviewAttestation(CONTROLLER_ROOT, workspace, city, retained);
  const signals = buildSignals();
  let identity: Identity | undefined;
  let attested = false;
  let terminalSignal: NodeJS.Signals | undefined;
  try {
    mkdirSync(workspace);
    const stat = lstatSync(workspace, { bigint: true });
    identity = { path: workspace, dev: stat.dev, ino: stat.ino };
    requireOwned(identity, 'after creation');
    copyWorkspace(identity, tree);
    const reviewedContext = cityContext(city, workspace), reviewedOwnership = retainedReviewed ? captureRetainedReviewedAreaInputs(reviewedContext, retainedReviewed) : undefined;
    let transformedReviewed: ReturnType<typeof snapshotTransformedReviewedAreaInputs> | undefined;
    let baseline: PathBaseline | undefined;
    const child = async (spec: ChildSpec) => {
      requireOwned(identity!, `before child ${spec.stage}`);
      await runChild(spec, signals);
      requireOwned(identity!, `after child ${spec.stage}`);
      if (baseline) validateBaseline(workspace, baseline);
    };
    await child({ stage: 'install', city, executable: 'npm', args: ['ci', '--ignore-scripts'], cwd: workspace });
    if (retainedReviewed && reviewedOwnership) assertRetainedReviewedAreaInputs(reviewedContext, retainedReviewed, reviewedOwnership, 'after install');
    baseline = ownedStep(identity, 'post-install path baseline', () => copiedPathBaseline(workspace)); if (retainedReviewed) ownedStep(identity, 'retained reviewed-area source validation', () => loadReviewedAreas(reviewedContext));
    transformWorkspace(identity, city);
    if (retainedReviewed && reviewedOwnership) transformedReviewed = snapshotTransformedReviewedAreaInputs(reviewedContext, retainedReviewed, reviewedOwnership);
    await child({ stage: 'fetch-app-assets', city, executable: process.execPath, args: [resolve(workspace, 'scripts/fetch-app-assets.mjs')], cwd: workspace });
    await child({ stage: 'build-basemap', city, executable: resolve(workspace, 'scripts/build-basemap.sh'), args: cityArgs(city, workspace), cwd: workspace });
    if (retainedReviewed && reviewedOwnership && transformedReviewed) assertTrustedReviewedAreaInputs(reviewedContext, retainedReviewed, reviewedOwnership, transformedReviewed, 'before build-reviewed-areas');
    await child(retainedReviewed ? nodeStep('build-reviewed-areas', 'build-reviewed-areas.mjs', city, workspace) : nodeStep('build-districts', 'build-districts.mjs', city, workspace));
    const streetBuildMode = ownedStep(identity, 'preview street mode', () => previewStreetBuildMode(workspace, city, retainedReviewed !== undefined));
    if (streetBuildMode === 'canonical') await child(nodeStep('build-streets', 'build-streets.mjs', city, workspace));
    if (streetBuildMode === 'bbox') await child(nodeStep('build-preview-streets', 'build-preview-streets.mjs', city, workspace));
    await child(nodeStep('build-shapes', 'build-shapes.mjs', city, workspace));
    ownedStep(identity, 'dev asset validation', () => validateAssets(workspace, city));
    for (const step of [nodeStep('build-icons', 'build-icons.mjs', city, workspace), nodeStep('build-style', 'build-style.mjs', city, workspace), nodeStep('build-quiz', 'build-quiz.mjs', city, workspace), nodeStep('build-quiz-all', 'build-quiz.mjs', city, workspace, ['--all'])]) await child(step);
    ownedStep(identity, 'quiz validation', () => validatePlayability(workspace, city));
    await child({ ...nodeStep('build-site', 'build-site.mjs', city, workspace), quiet: true });
    ownedStep(identity, 'site and contamination validation', () => validateSite(workspace, city, baseline!));
    ownedStep(identity, 'controller revision recheck', () => { if (revision('head-recheck') !== retained) throw new Error(`controller revision changed during preview build from ${retained}`); });
    if (retainedReviewed && reviewedOwnership && transformedReviewed) assertTrustedReviewedAreaInputs(reviewedContext, retainedReviewed, reviewedOwnership, transformedReviewed, 'before trust and attestation');
    const trust = ownedStep(identity, 'review trust creation', () => createContentReviewTrust(workspace, city, retained));
    ownedStep(identity, 'marker write', () => {
      writeFileSync(resolve(workspace, MARKER), `${JSON.stringify({ version: 1, city, workspace, controllerRevision: retained, mode: 'unreleased-local-preview' }, null, 2)}\n`);
      writeFileSync(resolve(workspace, CONTENT_REVIEW_MANIFEST), trust.manifestBytes);
    });
    requireOwned(identity, 'before attestation write');
    writeContentReviewAttestation(CONTROLLER_ROOT, workspace, city, retained, trust.attestation); attested = true;
    success(city, workspace);
  } catch (error) {
    if (attested) clearContentReviewAttestation(CONTROLLER_ROOT, workspace, city, retained);
    if (!identity) {
      if (signals.forwarded) terminalSignal = signals.forwarded;
      else throw error;
    } else {
      let cleanupError: unknown;
      try {
        cleanupOwned(identity);
      } catch (cleanup) {
        cleanupError = cleanup;
      }
      if (signals.forwarded) {
        terminalSignal = signals.forwarded;
        if (cleanupError) console.error(`${(error as Error).message}; ${(cleanupError as Error).message}`);
      } else if (cleanupError) {
        throw new Error(`${(error as Error).message}; ${(cleanupError as Error).message}`);
      } else {
        throw new Error(`${(error as Error).message}; removed preview workspace ${workspace}`);
      }
    }
  } finally {
    signals.dispose();
  }
  if (terminalSignal) process.kill(process.pid, terminalSignal);
}

function readMarker(workspace: string, city: string): void {
  const file = resolve(workspace, MARKER);
  let stat;
  try { stat = lstatSync(file); } catch { throw new Error(`preview marker is missing or invalid: ${file}`); }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('preview marker must be a regular file, not a symlink');
  let marker: any;
  try { marker = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error(`preview marker is missing or invalid: ${file}`); }
  const fields = ['version', 'city', 'workspace', 'controllerRevision', 'mode'];
  if (!marker || typeof marker !== 'object' || Array.isArray(marker) || Object.keys(marker).sort().join() !== fields.toSorted().join()) throw new Error('preview marker has invalid fields');
  if (marker.version !== 1) throw new Error('preview marker version is invalid');
  if (marker.city !== city) throw new Error(`preview marker city does not match ${city}`);
  if (marker.workspace !== workspace) throw new Error('preview marker workspace does not match');
  if (!/^[0-9a-f]{40}$/.test(marker.controllerRevision)) throw new Error('preview marker controller revision is invalid');
  if (marker.mode !== 'unreleased-local-preview') throw new Error('preview marker mode is invalid');
  const retained = validatedRevision('marker-revision', marker.controllerRevision);
  assertUnreleasedRevision(city, retainedTree(retained, city));
}

async function servePreview(city: string, workspace: string, port: string | undefined): Promise<void> {
  readMarker(workspace, city);
  if (port !== undefined && (!/^\d+$/.test(port) || Number(port) > 65535)) throw new Error('--port must be an integer from 0 to 65535');
  const serveScript = resolve(workspace, 'scripts/serve.mjs');
  let serveStat;
  try { serveStat = lstatSync(serveScript); } catch { throw new Error(`preview serve script is missing or invalid: ${serveScript}`); }
  if (serveStat.isSymbolicLink() || !serveStat.isFile()) throw new Error('preview serve script must be a regular file, not a symlink');
  const args = [serveScript, ...cityArgs(city, workspace), '--host', '127.0.0.1', '--db', ':memory:'];
  if (port !== undefined) args.push('--port', port);
  const spec = { stage: 'serve', city, executable: process.execPath, args, cwd: workspace };
  const runner = process.env.LUNDODLE_PREVIEW_CHILD_RUNNER;
  const child = runner ? spawn(process.execPath, [runner, JSON.stringify(spec)], { cwd: workspace, stdio: 'inherit', env: process.env }) : spawn(spec.executable, spec.args, { cwd: workspace, stdio: 'inherit', env: process.env });
  let forwarded: NodeJS.Signals | undefined;
  let childOpen = true;
  let signalCount = 0;
  let escalation: NodeJS.Timeout | undefined;
  const forward = (signal: NodeJS.Signals) => {
    forwarded ??= signal;
    if (!childOpen) return;
    child.kill(signal);
    signalCount += 1;
    if (escalation) clearTimeout(escalation);
    escalation = setTimeout(() => { if (childOpen) child.kill('SIGKILL'); }, signalCount === 1 ? 1000 : 100);
    escalation.unref();
  };
  const sigint = () => forward('SIGINT');
  const sigterm = () => forward('SIGTERM');
  process.on('SIGINT', sigint);
  process.on('SIGTERM', sigterm);
  const result = await new Promise<{ code: number | null, signal: NodeJS.Signals | null }>((finish, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      childOpen = false;
      finish({ code, signal });
    });
  }).finally(() => {
    if (escalation) clearTimeout(escalation);
    process.removeListener('SIGINT', sigint);
    process.removeListener('SIGTERM', sigterm);
  });
  const signal = forwarded ?? result.signal;
  if (signal) process.kill(process.pid, signal);
  if (result.code) process.exitCode = result.code;
}

export async function previewUnreleased(argv: string[]): Promise<void> {
  const [mode, ...tokens] = argv;
  if (!MODES.has(mode)) throw new Error('usage: node scripts/preview-unreleased.mjs <build|serve> --city ID --workspace ABSOLUTE_PATH');
  const allowed = mode === 'build' ? new Set(['--city', '--workspace']) : new Set(['--city', '--workspace', '--port']);
  const options = parseOptions(tokens, allowed);
  const city = required(options, '--city');
  const workspaceValue = required(options, '--workspace');
  if (mode === 'build') {
    citySyntax(city);
    await buildPreview(city, safeNonexistentWorkspace(workspaceValue));
  } else {
    citySyntax(city);
    await servePreview(city, safeExistingWorkspace(workspaceValue), options.get('--port'));
  }
}
