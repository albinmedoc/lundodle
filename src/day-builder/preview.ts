import { MAX_SCORE, TYPES, formatDistance } from '/questions.mts';
import { around, bounds, union } from '/geo.mjs';
import { clear, show, showTap } from '/map.ts';
import { el } from '/dom.mts';
import { core, decoyItems, items } from '/bygg/atlas.ts';
import { render } from '/bygg/builder.ts';
import { applyView } from '/bygg/filters.ts';
import { closePop } from '/bygg/hover.ts';
import { map, peek } from '/bygg/layers.ts';
import { make } from '/bygg/make.ts';
import { b } from '/bygg/state.ts';
import type { Box, Position, QuestionType, TypeName } from '../types/game.ts';
import type { Entry } from '/bygg/handmade.mts';

function fitBox(box: Box | null, maxZoom: number) {
  map.fitBounds(box, { padding: { top: el('player').offsetHeight + 40, bottom: 30, left: 30, right: 30 }, maxZoom, duration: 500 });
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.round(q * (sorted.length - 1))];
}

function frameView(q: NonNullable<Entry['q']>) {
  const shown = (TYPES[q.type as TypeName] as QuestionType).view(q);
  if (shown === 'home') {
    const lng = items.map((it) => it.point[0]);
    const lat = items.map((it) => it.point[1]);
    fitBox([[quantile(lng, 0.1), quantile(lat, 0.1)], [quantile(lng, 0.9), quantile(lat, 0.9)]], 13.5);
    return;
  }
  let box: Box | null = null;
  for (const it of shown.items) {
    const b = union(bounds([it.geometry]), around(it.point, shown.context));
    box = box ? union(box, b) : b;
  }
  fitBox(box, 15.5);
}

export function startPreview(from = 0): void {
  if (!b.entries.length) return;
  closePop();
  peek(null);
  el('tip').hidden = true;
  b.previewing = { index: from, scores: [], done: null };
  applyView();
  el('preview').setAttribute('aria-pressed', 'true');
  el('preview').textContent = 'Sluta spela';
  askPreview();
}

export function stopPreview(): void {
  b.previewing = null;
  clear();
  el('player').hidden = true;
  el('preview').setAttribute('aria-pressed', 'false');
  el('preview').textContent = 'Provspela';
  applyView();
  render();
}

function playerNav(done: boolean) {
  const last = b.previewing!.index + 1 >= b.entries.length;
  return make('div', { className: 'strip' },
    make('button', { type: 'button', className: done ? 'primary' : '', onclick: nextPreview }, done ? (last ? 'Se resultatet' : 'Nästa ›') : 'Hoppa över ›'),
    done ? make('button', { type: 'button', onclick: askPreview }, 'Igen') : null,
    make('span', { style: 'flex: 1' }),
    make('button', { type: 'button', onclick: stopPreview }, 'Sluta'));
}

export function askPreview(): void {
  const p = b.previewing!;
  const entry = b.entries[p.index];
  p.done = null;
  clear();
  const box = el('player');
  const count = make('p', { className: 'count' }, `Fråga ${p.index + 1} av ${b.entries.length}`);
  for (const [i, node] of [...el('questions').children].entries()) node.setAttribute('aria-current', String(i === p.index));
  if (!entry.q) {
    box.replaceChildren(count, make('h2', {}, 'Frågan går inte att bygga'), make('p', { className: 'detail' }, entry.problem), playerNav(false));
    box.hidden = false;
    return;
  }
  const type = TYPES[entry.type as TypeName] as QuestionType;
  const { title, detail } = type.prompt(entry.q);
  const body = type.input === 'choice'
    ? make('div', { className: 'choices' }, entry.q.options!.map((option, i) => make('button', {
      type: 'button', title: `${i + 1}`, onclick: (e: MouseEvent) => choose(option, e.currentTarget as HTMLElement),
    }, option[0].toUpperCase() + option.slice(1))))
    : make('p', { className: 'detail' }, 'Klicka på kartan där du tror att det ligger.');
  box.replaceChildren(...[count, make('h2', {}, title), detail ? make('p', { className: 'detail' }, detail) : null, body, make('p', { className: 'said', id: 'said', hidden: true }), playerNav(false)].filter(Boolean) as HTMLElement[]);
  box.hidden = false;
  show(type.showing(entry.q).map(({ item, named, role = 'context' }) => ({ item, named, role })));
  frameView(entry.q);
}

function answered(text: string, score: number) {
  const p = b.previewing!;
  p.done = score;
  p.scores[p.index] = score;
  const said = el('said');
  said.textContent = `${score} p. ${text}`;
  said.hidden = false;
  el('player').lastElementChild!.replaceWith(playerNav(true));
  el('player').querySelector<HTMLElement>('.strip .primary')?.focus();
}

export function guessAt(lngLat: { lng: number, lat: number }): void {
  const entry = b.entries[b.previewing!.index];
  if (!entry?.q || TYPES[entry.type as TypeName].input !== 'map' || b.previewing!.done != null) return;
  const tap: Position = [lngLat.lng, lngLat.lat];
  const result = TYPES.point.grade(entry.q, tap, items);
  show([{ item: entry.item!, role: 'answer', named: true }]);
  showTap(tap, result.near);
  fitBox(union(bounds([entry.item!.geometry]), around(tap, 150)), 15);
  const off = result.score === MAX_SCORE ? 'Mitt i prick.' : `${formatDistance(result.distance!)} bort.`;
  answered(result.hit ? `${off} Du klickade på ${result.hit.name}.` : off, result.score);
}

function choose(option: string, button: HTMLElement) {
  const entry = b.entries[b.previewing!.index];
  if (b.previewing!.done != null) return;
  const { score } = (TYPES[entry.type as TypeName] as QuestionType).grade(entry.q!, option, items);
  for (const b of el('player').querySelectorAll<HTMLButtonElement>('.choices button')) {
    b.disabled = true;
    if (b.textContent!.toLowerCase() === entry.target.toLowerCase()) b.classList.add('right');
  }
  if (score < MAX_SCORE) button.classList.add('wrong');
  const picked = core.get(option) ?? decoyItems.get(option);
  const marks = (TYPES[entry.type as TypeName] as QuestionType).showing(entry.q!).filter((m) => m.role !== 'ask').map(({ item, named }) => ({ item, named, role: 'context' }));
  marks.push({ item: entry.item!, role: 'answer', named: true });
  if (picked && score < MAX_SCORE) marks.push({ item: picked, role: 'hit', named: true });
  show(marks);
  answered(score === MAX_SCORE ? 'Rätt.' : `Rätt svar: ${entry.target}.`, score);
}

function nextPreview() {
  if (b.previewing!.index + 1 < b.entries.length) {
    b.previewing!.index += 1;
    askPreview();
    return;
  }
  const scores = b.entries.map((_, i) => b.previewing!.scores[i]);
  const total = scores.reduce((sum, s) => sum + (s ?? 0), 0);
  clear();
  el('player').replaceChildren(
    make('p', { className: 'count' }, 'Klart'),
    make('h2', {}, `${total} av ${b.entries.length * MAX_SCORE}`),
    make('ol', { className: 'options' }, b.entries.map((e, i) => make('li', {},
      make('span', {}, `${i + 1}. ${e.target}`),
      make('span', { className: 'pts' }, scores[i] == null ? 'hoppad' : `${scores[i]} p`)))),
    make('div', { className: 'strip', style: 'margin-top: 10px' },
      make('button', { type: 'button', className: 'primary', onclick: () => startPreview(0) }, 'Börja om'),
      make('button', { type: 'button', onclick: stopPreview }, 'Sluta')));
}
