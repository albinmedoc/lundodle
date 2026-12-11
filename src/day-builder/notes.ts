import { LIMITS, WHAT, proposals } from '/bygg/handmade.mts';
import { el } from '/dom.mts';
import { all, core, find, sameRef } from '/bygg/atlas.ts';
import { change } from '/bygg/edit.ts';
import { closePop } from '/bygg/hover.ts';
import { collection, feature, map, peek } from '/bygg/layers.ts';
import { make } from '/bygg/make.ts';
import { renderSend } from '/bygg/send.ts';
import { b, save } from '/bygg/state.ts';
import type { Note } from '/bygg/handmade.mts';

type Where = Pick<Note, 'target' | 'at'>;
type Proposal = ReturnType<typeof proposals>[number];

export function suggestions(ref: Where, tier: string): HTMLElement {
  return make('div', { className: 'suggest' }, 'Föreslå: ', (tier === 'core' ? ['remove', 'fix'] : ['add', 'fix']).map((what) => {
    const made = b.notes.some((n) => sameRef(n, ref) && n.what === what);
    return make('button', { type: 'button', 'aria-pressed': String(made), onclick: () => { closePop(); suggest(ref, what); } }, WHAT[what]);
  }));
}

function suggest(ref: Where, what: string) {
  if (!b.notes.some((n) => sameRef(n, ref) && n.what === what)) change(() => { b.notes.push({ ...ref, what, text: '' }); });
  const i = proposals(b.entries, b.notes).findIndex((p) => sameRef(p, ref) && p.what === what);
  const row = el('notes').children[i];
  row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row?.querySelector('textarea')?.focus({ preventScroll: true });
}

function noteText(p: Proposal, text: string) {
  let note = b.notes.find((n) => sameRef(n, p) && n.what === p.what);
  if (!note) {
    note = { target: p.target, ...(p.at && { at: p.at }), what: p.what, text: '' };
    b.notes.push(note);
  }
  note.text = text;
  save();
  renderSend();
}

function showOnMap(ref: Where) {
  const it = core.get(ref.target) ?? find(ref);
  if (!it) return;
  peek(it.name, ref.at);
  map.easeTo({ center: it.point, zoom: Math.max(map.getZoom(), 14), duration: 500 });
}

export function renderNotes(): void {
  const all = proposals(b.entries, b.notes);
  el('notecount').textContent = all.length ? ` (${all.length})` : '';
  el('suggested').hidden = all.length === 0;
  el('notes').replaceChildren(...all.map((p) => {
    const what = make('b', {}, WHAT[p.what]);
    const name = make('button', { type: 'button', className: 'linkish', onclick: () => showOnMap(p) }, p.target);
    const where = p.question ? ` · fråga ${p.question}` : '';
    const drop = p.auto ? null : make('button', {
      type: 'button', className: 'drop', 'aria-label': `Ta bort förslaget om ${p.target}`,
      onclick: () => change(() => { b.notes = b.notes.filter((n) => !(sameRef(n, p) && n.what === p.what)); }),
    }, '✕');
    const text = make('textarea', {
      rows: 2, maxLength: LIMITS.note, value: p.text,
      placeholder: p.what === 'fix' ? 'Vad ser fel ut?' : 'Varför? (valfritt)',
      'aria-label': `${WHAT[p.what]}: ${p.target}`,
      oninput: (e: Event) => noteText(p, (e.target as HTMLTextAreaElement).value),
    });
    return make('li', {}, make('div', { className: 'head' }, what, ' · ', name, where, drop), text);
  }));
  const shown = b.notes.map((n) => n.at ?? (core.get(n.target) ?? find(n))?.point).filter(Boolean);
  map.getSource('noted').setData(collection(shown.map((point) => feature({ type: 'Point', coordinates: point }, {}))));
}
