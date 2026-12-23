import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type { CityContext } from './city.mts';
import { parseReviewedAreasMode } from './reviewed-areas.mts';

export type RetainedTreeEntry = { mode: string, type: string, oid: string, path: string };
type ExpectedInput = { relative: string, bytes: Buffer };
type FileIdentity = { dev: bigint, ino: bigint };
export type RetainedReviewedAreaInputs = { mode: ReturnType<typeof parseReviewedAreasMode>, entries: ExpectedInput[], immutable: Set<string>, transformed: Set<string>, evidence: Set<string> };
export type ReviewedAreaInputOwnership = Map<string, FileIdentity>;
export type TransformedReviewedAreaInputs = Map<string, { bytes: Buffer, identity: FileIdentity }>;

const REQUIRED = ['map/reviewed-areas.mode.json', 'map/reviewed-areas.v1.json', 'editorial/area-review.json', 'learn/core.json', 'learn/pending.json', 'learn/about.json'];
const TRANSFORMED = new Set(['learn/core.json', 'learn/pending.json', 'learn/about.json']);

function sourceEvidencePaths(bytes: Buffer): Set<string> {
  let source: any;
  try { source = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('retained reviewed-area source is not valid JSON'); }
  if (!source || typeof source !== 'object' || !Array.isArray(source.areas)) throw new Error('retained reviewed-area source has no areas array');
  const paths = new Set<string>();
  for (const [index, area] of source.areas.entries()) {
    const geometrySource = area?.geometry_source, field = geometrySource?.kind === 'manual-plan' ? 'document_file' : geometrySource?.kind === 'official-vector' ? 'snapshot_file' : geometrySource?.kind === 'osm-way' || geometrySource?.kind === 'osm-relation' ? 'evidence_file' : undefined;
    if (!field || typeof geometrySource[field] !== 'string') throw new Error(`retained reviewed-area source area ${index} has no valid evidence path`);
    paths.add(geometrySource[field]);
  }
  return paths;
}

export function retainedReviewedAreaInputs(tree: RetainedTreeEntry[], directory: string, readBlob: (oid: string) => Buffer): RetainedReviewedAreaInputs | undefined {
  const prefix = `${directory}/`, byRelative = new Map(tree.filter((entry) => entry.path.startsWith(prefix)).map((entry) => [entry.path.slice(prefix.length), entry]));
  const modeEntry = byRelative.get(REQUIRED[0]);
  if (!modeEntry) return undefined;
  const entries: ExpectedInput[] = [];
  for (const relative of REQUIRED) {
    const entry = byRelative.get(relative);
    if (!entry || entry.type !== 'blob' || entry.mode !== '100644') throw new Error(`retained reviewed-area input is missing or not a regular blob: ${relative}`);
    entries.push({ relative, bytes: readBlob(entry.oid) });
  }
  const mode = parseReviewedAreasMode(entries[0].bytes), evidencePrefix = `${mode.evidence_root}/`, evidence = new Set<string>();
  for (const [relative, entry] of byRelative) if (relative.startsWith(evidencePrefix)) {
    if (entry.type !== 'blob' || entry.mode !== '100644') throw new Error(`retained reviewed-area evidence is not a regular blob: ${relative}`);
    evidence.add(relative); entries.push({ relative, bytes: readBlob(entry.oid) });
  }
  for (const path of sourceEvidencePaths(entries[1].bytes)) if (!evidence.has(path)) throw new Error(`referenced evidence is missing from the retained Git tree: ${path}`);
  return { mode, entries, immutable: new Set(entries.map(({ relative }) => relative).filter((path) => !TRANSFORMED.has(path))), transformed: new Set(TRANSFORMED), evidence };
}

function stableRegularFile(context: CityContext, local: string): { bytes: Buffer, identity: FileIdentity } {
  const path = context.cityPath(local), parts = relative(context.cityRoot, path).split(sep).filter(Boolean);
  let current = context.cityRoot;
  for (let index = 0; index < parts.length; index++) {
    current = resolve(current, parts[index]);
    const stat = lstatSync(current, { bigint: true });
    if (stat.isSymbolicLink() || (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) throw new Error(`retained reviewed-area input has unsafe path type: ${local}`);
  }
  const before = lstatSync(path, { bigint: true }), bytes = readFileSync(path), after = lstatSync(path, { bigint: true });
  if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino) throw new Error(`retained reviewed-area input changed identity while reading: ${local}`);
  return { bytes, identity: { dev: after.dev, ino: after.ino } };
}

function evidenceInventory(context: CityContext, manifest: RetainedReviewedAreaInputs): Set<string> {
  const root = context.cityPath(manifest.mode.evidence_root), found = new Set<string>(), allowedDirectories = new Set<string>();
  for (const path of manifest.evidence) for (let current = path; current.startsWith(`${manifest.mode.evidence_root}/`); current = current.slice(0, current.lastIndexOf('/'))) allowedDirectories.add(current.slice(0, current.lastIndexOf('/')));
  let rootStat;
  try { rootStat = lstatSync(root); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && manifest.evidence.size === 0) return found;
    throw new Error('retained reviewed-area evidence root is missing or unsafe');
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('retained reviewed-area evidence root is missing or unsafe');
  const walk = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const path = resolve(directory, name), local = relative(context.cityRoot, path).split(sep).join('/'), stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`retained reviewed-area evidence contains a symlink: ${local}`);
      if (stat.isDirectory()) { if (!allowedDirectories.has(local)) throw new Error(`new reviewed-area evidence path is not retained: ${local}`); walk(path); }
      else if (stat.isFile()) found.add(local);
      else throw new Error(`retained reviewed-area evidence has unsafe path type: ${local}`);
    }
  };
  walk(root);
  if (found.size !== manifest.evidence.size || [...found].some((path) => !manifest.evidence.has(path))) throw new Error('workspace reviewed-area evidence inventory differs from the retained Git tree');
  return found;
}

function assertIdentity(local: string, actual: FileIdentity, expected: FileIdentity): void {
  if (actual.dev !== expected.dev || actual.ino !== expected.ino) throw new Error(`retained reviewed-area input ownership differs from the copied Git tree: ${local}`);
}

export function captureRetainedReviewedAreaInputs(context: CityContext, manifest: RetainedReviewedAreaInputs): ReviewedAreaInputOwnership {
  evidenceInventory(context, manifest);
  const ownership: ReviewedAreaInputOwnership = new Map();
  for (const entry of manifest.entries) {
    const actual = stableRegularFile(context, entry.relative);
    if (!actual.bytes.equals(entry.bytes)) throw new Error(`retained reviewed-area input bytes differ from the Git tree: ${entry.relative}`);
    ownership.set(entry.relative, actual.identity);
  }
  return ownership;
}

export function assertRetainedReviewedAreaInputs(context: CityContext, manifest: RetainedReviewedAreaInputs, ownership: ReviewedAreaInputOwnership, phase: string): void {
  evidenceInventory(context, manifest);
  const drift: string[] = [];
  for (const entry of manifest.entries) {
    const actual = stableRegularFile(context, entry.relative), expectedIdentity = ownership.get(entry.relative);
    if (!expectedIdentity) throw new Error(`retained reviewed-area input ownership is missing: ${entry.relative}`);
    assertIdentity(entry.relative, actual.identity, expectedIdentity);
    if (!actual.bytes.equals(entry.bytes)) drift.push(entry.relative);
  }
  if (drift.length) throw new Error(`retained reviewed-area input bytes differ ${phase}: ${drift.join(', ')}`);
}

export function snapshotTransformedReviewedAreaInputs(context: CityContext, manifest: RetainedReviewedAreaInputs, ownership: ReviewedAreaInputOwnership): TransformedReviewedAreaInputs {
  const snapshot: TransformedReviewedAreaInputs = new Map();
  for (const local of manifest.transformed) {
    const actual = stableRegularFile(context, local), expectedIdentity = ownership.get(local);
    if (!expectedIdentity) throw new Error(`retained reviewed-area input ownership is missing: ${local}`);
    assertIdentity(local, actual.identity, expectedIdentity); snapshot.set(local, actual);
  }
  return snapshot;
}

export function assertTrustedReviewedAreaInputs(context: CityContext, manifest: RetainedReviewedAreaInputs, ownership: ReviewedAreaInputOwnership, transformed: TransformedReviewedAreaInputs, phase: string): void {
  evidenceInventory(context, manifest);
  const retainedDrift: string[] = [], transformedDrift: string[] = [];
  for (const entry of manifest.entries) {
    const actual = stableRegularFile(context, entry.relative), transformedEntry = transformed.get(entry.relative), expectedIdentity = transformedEntry?.identity ?? ownership.get(entry.relative);
    if (!expectedIdentity) throw new Error(`trusted reviewed-area input ownership is missing: ${entry.relative}`);
    assertIdentity(entry.relative, actual.identity, expectedIdentity);
    const expectedBytes = transformedEntry?.bytes ?? entry.bytes;
    if (!actual.bytes.equals(expectedBytes)) (transformedEntry ? transformedDrift : retainedDrift).push(entry.relative);
  }
  if (retainedDrift.length) throw new Error(`retained reviewed-area input bytes differ ${phase}: ${retainedDrift.join(', ')}`);
  if (transformedDrift.length) throw new Error(`trusted transformed input bytes differ ${phase}: ${transformedDrift.join(', ')}`);
}
