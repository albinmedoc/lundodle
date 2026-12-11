import { GROUP_NAMES, TYPE_NAMES, another, typical } from '/bygg/handmade.mts';
import { LEVELS, reach } from '/bygg/falloff.js';
import { MAX_SCORE, TYPES, answerOf, formatDistance, several } from '/questions.mts';
import { el } from '/dom.mts';
import { city, decoys, items, labelOf } from '/bygg/atlas.ts';
import { remove, select, setSeed, setType, shift, startSwap } from '/bygg/edit.ts';
import { make } from '/bygg/make.ts';
import { BROKEN, COLOR, TYPE_TIPS } from '/bygg/names.ts';
import { suggestions } from '/bygg/notes.ts';
import { startPreview } from '/bygg/preview.ts';
import { b } from '/bygg/state.ts';
import type { QuestionType, TypeName } from '../types/game.ts';
import type { Entry } from '/bygg/handmade.mts';

type Cell = { n: number, range: number[] | null, usual: boolean };

export function renderTally(): void {
  const look = b.flagged.flatMap((f, i) => (f.some(([kind]) => kind === 'warn') ? [i] : []));
  el('tally').replaceChildren(...(look.length
    ? [make('button', { type: 'button', onclick: () => select(look[0]) }, `${look.length === 1 ? 'En fråga' : `${look.length} frågor`} att se över`)]
    : []));
}

const spanText = ([lo, hi]: number[]) => (lo === hi ? `${lo}` : `${lo}–${hi}`);
const upper = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;

function usualCell(c?: Cell) {
  if (!c) return make('td', { className: 'none' }, '–');
  const usual = c.range ? spanText(c.range) : 'resten';
  return make('td', { className: c.usual ? null : 'off', 'data-tip': c.usual ? null : `Brukar vara ${usual}` }, make('b', {}, String(c.n)), make('small', {}, usual));
}

export function renderTypical(): void {
  const t = typical(b.entries);
  el('mixrows').replaceChildren(...t.rows.flatMap((r) => [
    make('tr', {},
      make('th', { scope: 'row' }, upper(GROUP_NAMES[r.group][1])),
      usualCell(r),
      [0, 1, 2].map((k) => usualCell(r.types[k]))),
    r.group === 'place' ? make('tr', { className: 'sub' }, make('th', { scope: 'row' }, 'varav krogar'), usualCell(t.food), make('td', { colSpan: 3 })) : null,
  ].filter(Boolean) as HTMLElement[]));
  el('lead').replaceChildren(...[
    'Första frågan är alltid att peka ut ett område.',
    t.lead.usual ? null : make('small', { className: 'off' }, ` Din: ${t.lead.now}.`),
    ' Fördelningen brukar se ut så här:',
  ].filter(Boolean) as (string | HTMLElement)[]);
  const off = [...t.rows.flatMap((r) => [r, ...r.types]), t.food].filter((c) => !c.usual).length + (t.lead.usual ? 0 : 1);
  el('guidenote').textContent = off ? `${off} ${off === 1 ? 'skillnad' : 'skillnader'}` : '';
}

function askedAs({ q, type }: Entry) {
  if (q?.to) return `Från ${q.from!.name} till ${q.to.name}`;
  if (q?.from) return `Direkt ${q.side} om ${q.from.name}`;
  if (q?.region) return `Peka ut i ${q.region.name}`;
  return TYPE_NAMES[type] ?? type;
}

function questionRow(entry: Entry, i: number) {
  const { item } = entry;
  const current = i === b.selected;
  const meta = [askedAs(entry), item ? labelOf(item) : null].filter(Boolean).join(' · ');
  const marks = b.flagged[i] ?? [];
  const pick = make('button', { type: 'button', className: 'pick', draggable: true, 'aria-expanded': String(current), onclick: () => select(current ? -1 : i) },
    make('span', { className: 'n' }, String(i + 1)),
    make('span', { className: 'title' }, entry.target),
    make('span', { className: 'meta' }, meta),
    marks.length ? make('span', { className: 'flags' }, marks.map(([kind, text]) => make('span', { className: `flag ${kind}` }, text))) : null);
  const tools = make('div', { className: 'tools' },
    make('button', { type: 'button', title: 'Flytta upp (⌥↑)', 'aria-label': `Flytta fråga ${i + 1} upp`, disabled: i === 0, onclick: () => shift(i, i - 1) }, '↑'),
    make('button', { type: 'button', title: 'Flytta ner (⌥↓)', 'aria-label': `Flytta fråga ${i + 1} ner`, disabled: i === b.entries.length - 1, onclick: () => shift(i, i + 1) }, '↓'),
    make('button', { type: 'button', title: 'Ta bort (⌫)', 'aria-label': `Ta bort fråga ${i + 1}`, onclick: () => remove(i) }, '✕'));
  const li = make('li', { className: 'q', 'aria-current': current ? 'true' : null, style: `--c: ${item && !entry.problem ? COLOR[item.kind] : BROKEN}` }, pick, tools, current ? editor(entry, i) : null);
  pick.addEventListener('dragstart', (e) => {
    b.dragFrom = i;
    li.classList.add('dragging');
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', entry.target);
  });
  pick.addEventListener('dragend', () => { b.dragFrom = -1; li.classList.remove('dragging'); clearDrops(); });
  li.addEventListener('dragover', (e) => {
    if (b.dragFrom < 0) return;
    e.preventDefault();
    const after = e.clientY > li.getBoundingClientRect().top + li.offsetHeight / 2;
    clearDrops();
    li.classList.add(after ? 'drop-after' : 'drop-before');
  });
  li.addEventListener('drop', (e) => {
    if (b.dragFrom < 0) return;
    e.preventDefault();
    const after = li.classList.contains('drop-after');
    const at = after ? i + 1 : i;
    const from = b.dragFrom;
    clearDrops();
    shift(from, at > from ? at - 1 : at);
  });
  return li;
}

function clearDrops() {
  for (const node of el('questions').querySelectorAll('.drop-before, .drop-after')) node.classList.remove('drop-before', 'drop-after');
}

const section = (title: string, ...body: unknown[]) => make('div', {}, make('h3', {}, title), body);
const variantButton = (i: number, seed: number) => make('div', { className: 'strip', style: 'margin-top: 6px' }, make('button', { type: 'button', onclick: () => setSeed(i, seed) }, '⟳ En annan variant'));

function editor(entry: Entry, i: number) {
  const { item, q } = entry;
  const parts: HTMLElement[] = [];
  if (entry.types.length) {
    parts.push(section('Typ',
      make('div', { className: 'types' }, entry.types.map(({ type, ok, why }) => make('button', {
        type: 'button', 'aria-pressed': String(type === entry.type), disabled: !ok && type !== entry.type, 'data-tip': ok ? TYPE_TIPS[type] : why,
        onclick: () => setType(i, type),
      }, TYPE_NAMES[type]))),
      entry.types.filter((t) => !t.ok).map((t) => make('p', { className: 'why' }, `${TYPE_NAMES[t.type]} går inte: ${t.why}`))));
  } else if (entry.problem) {
    parts.push(section('Problem', make('p', { className: 'why' }, `${entry.problem} Byt mål eller ta bort frågan.`)));
  }
  if (q?.type === 'point') {
    const edge = several(item!) ? 'från närmaste ställe' : item!.geometry.type === 'Point' ? 'från punkten' : 'från kanten';
    parts.push(section('Poäng',
      make('p', {}, `${LEVELS.map((s) => `${s} p inom ${formatDistance(reach(s, item!))}`).join(' · ')} ${edge}.`)));
    if (several(item!)) {
      const all = item!.geometry.coordinates.length;
      const seed = another(entry, items, decoys);
      parts.push(section('Var',
        make('p', {}, q.region ? `I ${q.region.name}, där ${answerOf(q).coordinates.length} av de ${all} ställena räknas.` : `I hela ${city.cityName}, där alla ${all} ställen räknas.`),
        seed ? variantButton(i, seed) : null));
    }
  }
  if (q?.from) {
    parts.push(section('Visas på kartan', make('p', {}, q.to
      ? `${q.from.name} och ${q.to.name}, med namn.`
      : `${q.from.name}, med namn. Svaret ligger direkt ${q.side} om det.`)));
  }
  if (q?.options) {
    const seed = another(entry, items, decoys);
    parts.push(section('Alternativ',
      make('ul', { className: 'options' }, q.options.map((option) => {
        const score = option === q.target.name ? MAX_SCORE : (TYPES[q.type as TypeName] as QuestionType).grade(q, option, items).score;
        return make('li', { className: option === q.target.name ? 'answer' : '' }, make('span', {}, option), make('span', { className: 'pts' }, `${score} p`));
      })),
      seed ? variantButton(i, seed) : null));
  }
  if (item) {
    const [lng, lat] = item.streetview ?? item.point;
    const links = [
      ['Källa', item.source],
      ['Gatuvy', `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`],
      ['Google Maps', `https://www.google.com/maps/search/?api=1&query=${item.point[1]},${item.point[0]}`],
      ['OpenStreetMap', `https://www.openstreetmap.org/#map=17/${item.point[1]}/${item.point[0]}`],
    ].filter(([, href]) => href);
    parts.push(make('details', { className: 'more', open: b.aboutOpen, ontoggle: (e: Event) => { b.aboutOpen = (e.target as HTMLDetailsElement).open; } },
      make('summary', {}, 'Om målet'),
      make('p', { className: 'soft' }, [labelOf(item), item.apart && item.apart !== item.name ? `hör ihop med ${item.apart}` : null].filter(Boolean).join(' · ')),
      item.about ? make('div', { className: 'about' }, make('p', {}, item.about)) : null,
      make('p', { className: 'links' }, links.map(([text, href]) => make('a', { href, target: '_blank', rel: 'noopener' }, text)))));
  }
  if (entry.outside) {
    parts.unshift(make('p', { className: 'callout' }, 'Finns inte i spelet än, så dagen föreslår att det tas med.'));
  }
  parts.push(make('div', { className: 'strip' },
    make('button', { type: 'button', onclick: startSwap }, 'Byt mål'),
    entry.q ? make('button', { type: 'button', onclick: () => startPreview(i) }, 'Provspela den här') : null));
  if (item) parts.push(suggestions({ target: entry.target, ...(entry.at && { at: entry.at }) }, entry.outside ? 'out' : 'core'));
  return make('div', { className: 'edit' }, parts);
}

export function renderQuestions(): void {
  el('questions').replaceChildren(...b.entries.map(questionRow));
}
