import { neighbourhood } from '../adjacency.mjs';
import { areaItems, districtsByName, regionsOf } from './areas.mts';
import { bridgeItems } from './bridges.mts';
import { checkPending, checkWhere, coreNames, joinDates, madeDays } from './checks.mts';
import { placeItems } from './places.mts';
import { onShape, roundCoords } from './shapes.mts';
import { streetItems, streetPieces } from './streets.mts';
import { streetviews } from './streetview.mts';
import type { Item, Made, Position } from '../../../src/types/game.ts';
import type { Inputs, Sources } from '../../../src/types/data.ts';
import type { Fail } from './inputs.mts';
import type { Version } from './places.mts';

type Options = { archive: string, everything: boolean };
type Versions = Map<string, Version[]>;
type Link = (it: Item, name: string) => void;
type Change = NonNullable<Item['changes']>[number];
export type Game = { items: Item[], core: Set<string>, versions: Versions, made: Made, named: string[] };

const PRECEDENCE = ['landmark', 'area', 'bridge', 'street'];
const VARIES = ['asked', 'point', 'geometry', 'regions', 'about', 'source', 'streetview'] as const;

function mergedByName(found: Item[]): Map<string, Item> {
  const byName = new Map<string, Item>();
  for (const it of found) {
    const prev = byName.get(it.name);
    if (!prev) { byName.set(it.name, it); continue; }
    const [keep, drop] = PRECEDENCE.indexOf(it.kind) < PRECEDENCE.indexOf(prev.kind) ? [it, prev] : [prev, it];
    if (!keep.about && drop.about) { keep.about = drop.about; keep.source = drop.source; }
    byName.set(keep.name, keep);
  }
  return byName;
}

function linker(sourcesDoc: Sources, byName: Map<string, Item>, fail: Fail): Link {
  const sources = sourcesDoc.sources ?? {};
  const unlinked = new Set(sourcesDoc.unlinked ?? []);
  for (const name of unlinked) if (!byName.has(name)) fail(`sources.json: ${name} is unlinked but is not in the data`);
  return (it, name) => {
    if (unlinked.has(name)) it.source = null;
    else if (!it.source && sources[name]) it.source = sources[name];
  };
}

function dateChanges(versions: Versions, byName: Map<string, Item>, link: Link, streetview: (it: Item) => Position | null | undefined): void {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const [name, list] of versions) {
    const it = byName.get(name);
    if (it?.kind !== 'landmark' || !list.length) continue;
    it.changes = list.map(({ on, item }) => {
      link(item, name);
      item.point = onShape(item.geometry, item.point);
      item.streetview = roundCoords(streetview(item) ?? item.point);
      return { on, ...Object.fromEntries(VARIES.filter((k) => !same(item[k], it[k])).map((k) => [k, item[k] ?? null])) } as Change;
    });
  }
}

function found(docs: Inputs, { archive, everything }: Options, fail: Fail) {
  const districtByName = districtsByName(docs.districts);
  const areas = areaItems(docs.districts, docs.about);
  const regions = regionsOf(docs.regions, districtByName, fail);
  const { landmarks, versions } = placeItems(docs.places, docs.pending, { shapes: docs.shapes.shapes, districtByName, regions, everything, fail });
  const bridges = bridgeItems(docs.bridges, docs.shapes.shapes, fail);
  const pieces = streetPieces(archive);
  const streets = streetItems(docs.streets, docs.streetIndex, pieces, fail);
  return { areas, landmarks, bridges, streets, versions, pieces };
}

export function assemble(docs: Inputs, options: Options, fail: Fail): Game {
  const { areas, landmarks, bridges, streets, versions, pieces } = found(docs, options, fail);
  const byName = mergedByName([...areas, ...landmarks, ...bridges, ...streets]);
  const items = [...byName.values()];
  const link = linker(docs.sources, byName, fail);
  for (const it of items) link(it, it.name);
  const core = coreNames(docs.core, byName, fail);
  checkPending(docs.pending, docs.places, byName, core, fail);
  joinDates(docs.core, byName, core, fail);
  const made = madeDays(docs.days, byName, core, fail);
  checkWhere(items, fail);
  for (const it of items) if (it.point && it.geometry) it.point = onShape(it.geometry, it.point);
  const streetview = streetviews(options.archive, pieces, docs.shapes.streets);
  for (const it of items) if (it.point && it.geometry) it.streetview = roundCoords(streetview(it) ?? it.point);
  dateChanges(versions, byName, link, streetview);
  return { items, core, versions, made, named: [...areas, ...bridges, ...streets].map((it) => it.name) };
}

export function chosenFrom({ items, core }: Game, everything: boolean): Item[] {
  const chosen = everything ? items : items.filter((it) => core.has(it.name));
  const kept = new Set(chosen.map((it) => it.name));
  const around = neighbourhood(items.filter((it) => it.kind === 'area'), kept);
  for (const it of chosen) if (around.has(it.name)) Object.assign(it, around.get(it.name));
  return chosen;
}
