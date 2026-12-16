import { metersBetween } from '../../../src/app/geo.mjs';
import { bboxGap, bboxOf, distance } from '../geo.mjs';
import { layerFeatures, tiles } from '../pmtiles.mjs';
import { roundCoords, simplifyLine } from './shapes.mts';
import type { Geometry, Item, Position } from '../../../src/types/game.ts';
import type { IndexedStreet, Inputs, StreetEntry } from '../../../src/types/data.ts';
import type { Fail } from './inputs.mts';

export type Pieces = Map<string, Position[][]>;

const STREET_ZOOM = 14;
const STREET_LINK_M = 500;
const STREET_LABEL: Record<number, string> = { 1: 'Motorväg', 2: 'Huvudgata', 3: 'Genomfartsgata' };

export function* layerLines(archive: string, layer: string): Generator<{ properties: Record<string, any>, lines: Position[][] }> {
  for (const tile of tiles(archive, { zoom: STREET_ZOOM })) {
    for (const f of layerFeatures(tile.data, layer, tile)) {
      const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates
        : f.geometry.type === 'LineString' ? [f.geometry.coordinates] : [];
      yield { properties: f.properties, lines };
    }
  }
}

export function streetPieces(archive: string): Pieces {
  const pieces: Pieces = new Map();
  for (const { properties, lines } of layerLines(archive, 'transportation_name')) {
    const name: string = properties.name;
    if (!name) continue;
    if (!pieces.has(name)) pieces.set(name, []);
    for (const line of lines) if (line.length > 1) pieces.get(name)!.push(line);
  }
  return pieces;
}

function streetGeometry(lines: Position[][], near: Position): Geometry | null {
  const pieces = lines.map((line) => ({ line, box: bboxOf(line) }));
  if (!pieces.length) return null;
  const seed = pieces.reduce((best, p, i) => {
    const d = Math.min(...p.line.map((c) => distance(c, near)));
    return d < best.d ? { d, i } : best;
  }, { d: Infinity, i: -1 });
  if (seed.d > STREET_LINK_M) return null;
  const keep = new Set([seed.i]);
  const queue = [seed.i];
  while (queue.length) {
    const i = queue.pop()!;
    for (let j = 0; j < pieces.length; j++) {
      if (keep.has(j) || bboxGap(pieces[i].box, pieces[j].box) > STREET_LINK_M) continue;
      keep.add(j);
      queue.push(j);
    }
  }
  const seen = new Set<string>();
  const kept: Position[][] = [];
  for (const i of keep) {
    const line = roundCoords(simplifyLine(pieces[i].line, 3));
    const key = JSON.stringify(line);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(line);
  }
  return { type: 'MultiLineString', coordinates: kept };
}

export function selectStreet(named: IndexedStreet[], s: StreetEntry, fail: Fail): IndexedStreet | undefined {
  const best = Math.min(...named.map((st) => st.rank));
  const top = named.filter((st) => st.rank === best);
  if (top.length < 2) return top[0];
  const { near } = s;
  if (!near) { fail(`${s.name}: ${top.length} streets of that name and class, and no near in streets.json to say which`); return top[0]; }
  return top.reduce((a, st) => (metersBetween(st.point, near) < metersBetween(a.point, near) ? st : a));
}

export function streetItems(streetsDoc: Inputs['streets'], streetIndex: IndexedStreet[], pieces: Pieces, fail: Fail): Item[] {
  const streetsNamed = Map.groupBy(streetIndex, (st) => st.name);
  return streetsDoc.streets.map((s): Item | null => {
    const hit = selectStreet(streetsNamed.get(s.name) ?? [], s, fail);
    if (!hit) { fail(`${s.name}: street not in the street index`); return null; }
    const geometry = streetGeometry(pieces.get(s.name) ?? [], hit.point);
    if (!geometry) { fail(`${s.name}: no geometry in the basemap`); return null; }
    return {
      name: s.name,
      kind: 'street',
      label: STREET_LABEL[hit.rank] ?? 'Gata',
      point: roundCoords(hit.point),
      geometry,
      about: s.description ?? null,
      source: s.source ?? null,
    };
  }).filter((it): it is Item => Boolean(it));
}
