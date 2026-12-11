import { SET_SIZE } from '/daily.mts';
import { TYPES, formatDistance } from '/questions.mts';
import { el } from '/dom.mts';
import { CATS, find, items, known, labelOf } from '/bygg/atlas.ts';
import { add, select, swap } from '/bygg/edit.ts';
import { map, peek } from '/bygg/layers.ts';
import { make } from '/bygg/make.ts';
import { DECOY_SAY, TIERS, TIER_TIPS } from '/bygg/names.ts';
import { suggestions } from '/bygg/notes.ts';
import { guessAt } from '/bygg/preview.ts';
import { b, usedAt } from '/bygg/state.ts';
import type { Position } from '../types/game.ts';

type Spot = { x: number, y: number };
type Hover = { badge: boolean, name: string, n: number, kind: string, cat: string, tier: string, decoy?: number, point: Position | null };

const HOVER = ['day-badge', 'atlas-point', 'pool-circle', 'atlas-line-core', 'atlas-line-out', 'atlas-place-fill', 'atlas-area-fill'];

function hitsAt(point: Spot): Hover[] {
  const layers = HOVER.filter((id) => map.getLayoutProperty(id, 'visibility') !== 'none');
  if (!layers.length) return [];
  const box = [[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]];
  const hits = map.queryRenderedFeatures(box, { layers }).sort((a: any, b: any) => HOVER.indexOf(a.layer.id) - HOVER.indexOf(b.layer.id));
  const seen = new Set();
  const out: Hover[] = [];
  for (const f of hits) {
    const badge = f.layer.id === 'day-badge';
    const key = badge ? `#${f.properties.n}` : f.properties.name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ badge, ...f.properties, point: f.layer.id === 'pool-circle' ? f.geometry.coordinates : null });
  }
  return out;
}

function whatOf(hit: Hover) {
  const it = known.get(hit.name)?.it;
  const kind = it ? labelOf(it) : CATS[hit.cat] ?? 'plats';
  const n = usedAt(hit.name, hit.point ?? null);
  return [kind, TIERS[hit.tier], n ? `fråga ${n}` : null].filter(Boolean).join(' · ');
}

function tip(e: any) {
  const box = el('tip');
  const lines: (string | null)[][] = [];
  const hits = hitsAt(e.point);
  const [top] = hits;
  if (top?.badge) lines.push([`Fråga ${top.n}`, top.name]);
  else if (top) {
    const within = top.kind !== 'area' ? hits.find((h) => h.kind === 'area' && !h.badge) : null;
    lines.push([top.name, whatOf(top) + (within ? ` · i ${within.name}` : '')]);
  }
  const entry = b.entries[b.selected];
  if (!b.previewing && entry?.q?.type === 'point') {
    const { score, distance } = TYPES.point.grade(entry.q, [e.lngLat.lng, e.lngLat.lat], items);
    lines.push([`${score} p`, distance ? `${formatDistance(distance)} från fråga ${b.selected + 1}` : `på fråga ${b.selected + 1}`]);
  }
  map.getCanvas().style.cursor = hits.length && !b.previewing ? 'pointer' : '';
  if (!lines.length || b.previewing) { box.hidden = true; return; }
  box.replaceChildren(...lines.map(([strong, rest]) => make('div', {}, make('b', {}, strong), rest ? ` · ${rest}` : null)));
  const stage = el('stage');
  box.hidden = false;
  const x = Math.min(e.point.x + 14, stage.clientWidth - box.offsetWidth - 8);
  const y = Math.min(e.point.y + 14, stage.clientHeight - box.offsetHeight - 8);
  box.style.transform = `translate(${x}px, ${y}px)`;
}

export function closePop(): void {
  el('pop').hidden = true;
  peek(null);
}

function hitCard(hit: Hover) {
  const at = hit.point ?? null;
  const ref = { target: hit.name, ...(at && { at }) };
  const it = find(ref);
  const n = usedAt(hit.name, at);
  const actions = n
    ? [make('button', { type: 'button', onclick: () => { closePop(); select(n - 1, { moveMap: false }); } }, `Visa fråga ${n}`)]
    : [
      b.slots.length < SET_SIZE ? make('button', { type: 'button', className: 'primary', onclick: () => { closePop(); add(hit.name, at); } }, 'Lägg till') : null,
      b.slots.length >= SET_SIZE && b.selected < 0 ? make('span', { className: 'soft' }, 'Välj en fråga för att byta mål.') : null,
      b.selected >= 0 ? make('button', { type: 'button', onclick: () => { closePop(); swap(b.selected, hit.name, at); } }, `Byt mål i fråga ${b.selected + 1}`) : null,
    ];
  return make('div', { className: 'hit', onmouseenter: () => peek(hit.name, at), onmouseleave: () => peek(null) },
    make('p', { className: 'name' }, hit.name),
    make('p', { className: 'what' }, make('span', { className: `tier ${hit.tier}`, 'data-tip': TIER_TIPS[hit.tier] }, TIERS[hit.tier]), ' ', [it ? labelOf(it) : CATS[hit.cat], n ? `fråga ${n}` : null].filter(Boolean).join(' · ')),
    hit.decoy === 1 ? make('p', { className: 'say' }, DECOY_SAY) : null,
    it?.about ? make('p', { className: 'say soft' }, it.about) : null,
    make('div', { className: 'strip' }, actions),
    suggestions(ref, hit.tier === 'core' ? 'core' : 'out'));
}

function popup(hits: Hover[], point: Spot) {
  const box = el('pop');
  if (!hits.length) { closePop(); return; }
  box.replaceChildren(make('button', { type: 'button', className: 'close', 'aria-label': 'Stäng', onclick: closePop }, '×'), ...hits.slice(0, 4).map(hitCard));
  box.hidden = false;
  const stage = el('stage');
  let x = point.x + 14;
  if (x + box.offsetWidth > stage.clientWidth - 8) x = point.x - box.offsetWidth - 14;
  const y = Math.min(point.y + 14, stage.clientHeight - box.offsetHeight - 8);
  box.style.left = `${Math.max(8, x)}px`;
  box.style.top = `${Math.max(8, y)}px`;
}

map.on('mousemove', tip);
map.getCanvas().addEventListener('mouseleave', () => { el('tip').hidden = true; });
map.on('dragstart', closePop);
map.on('click', (e: any) => {
  if (b.previewing) { guessAt(e.lngLat); return; }
  const hits = hitsAt(e.point);
  if (hits[0]?.badge) { closePop(); select(hits[0].n - 1, { moveMap: false }); return; }
  popup(hits.filter((h) => !h.badge), e.point);
});
