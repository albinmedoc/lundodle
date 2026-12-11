import { TYPES, answerOf } from '/questions.mts';
import { bounds } from '/geo.mjs';
import { show } from '/map.ts';
import { core, decoyItems, items } from '/bygg/atlas.ts';
import { fade } from '/bygg/filters.ts';
import { collection, feature, map } from '/bygg/layers.ts';
import { b } from '/bygg/state.ts';
import type { Mark } from '../types/builder.ts';
import type { QuestionType, TypeName } from '../types/game.ts';
import type { Entry } from '/bygg/handmade.mts';

export function renderDay(): void {
  const placed = b.entries.map((e, i) => ({ e, i })).filter(({ e }) => e.item);
  const day = (geometry: unknown, { e, i }: { e: Entry, i: number }) => feature(geometry, { n: i + 1, name: e.target, kind: e.item!.kind, selected: i === b.selected, broken: Boolean(e.problem) });
  map.getSource('day').setData(collection(placed.map((x) => day(x.e.item!.geometry, x))));
  const badgeAt = (e: Entry) => (e.q?.region ? answerOf(e.q).coordinates[0] ?? e.item!.point : e.item!.point);
  map.getSource('day-points').setData(collection(placed.map((x) => day({ type: 'Point', coordinates: badgeAt(x.e) }, x))));
}

export function marksFor(entry?: Entry): Mark[] {
  if (!entry?.item) return [];
  const { q } = entry;
  const marks: Mark[] = [{ item: q?.region ? { ...entry.item, geometry: answerOf(q) } : entry.item, role: 'answer', named: true }];
  if (!q) return marks;
  for (const it of [q.from, q.to, q.region]) if (it) marks.push({ item: it, role: 'context', named: true });
  for (const option of q.options ?? []) {
    if (option === q.target.name) continue;
    const item = core.get(option) ?? decoyItems.get(option);
    if (!item) continue;
    const { score } = (TYPES[q.type as TypeName] as QuestionType).grade(q, option, items);
    marks.push(score ? { item: { ...item, name: `${option} · ${score} p` }, role: 'close', named: true } : { item, role: 'hit', named: true });
  }
  return marks;
}

export function frame(marks: Mark[]): void {
  if (!marks.length) return;
  const [sw, ne] = bounds(marks.map((m) => m.item.geometry));
  const shown = map.getBounds();
  if (shown.contains(sw) && shown.contains(ne)) return;
  const camera = map.cameraForBounds([sw, ne], { padding: 80, maxZoom: 15.5 });
  if (camera) map.easeTo({ center: camera.center, zoom: Math.min(camera.zoom, Math.max(map.getZoom(), 13)), duration: 400 });
}

export function renderSelection(): void {
  if (b.previewing) return;
  const entry = b.entries[b.selected];
  show(marksFor(entry));
  fade();
}
