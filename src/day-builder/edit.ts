import { SET_SIZE } from '/daily.mts';
import { assemble } from '/bygg/handmade.mts';
import { el } from '/dom.mts';
import { core, decoys, find, items } from '/bygg/atlas.ts';
import { render } from '/bygg/builder.ts';
import { frame, marksFor, renderDay, renderSelection } from '/bygg/day.ts';
import { peek } from '/bygg/layers.ts';
import { renderQuestions } from '/bygg/list.ts';
import { askPreview, stopPreview } from '/bygg/preview.ts';
import { renderSearch } from '/bygg/search.ts';
import { b, future, past, save, snapshot } from '/bygg/state.ts';
import type { Position } from '../types/game.ts';

export function change(fn: () => void): void {
  if (b.previewing) stopPreview();
  past.push(snapshot());
  if (past.length > 200) past.shift();
  future.length = 0;
  fn();
  save();
  render();
}

function restoreFrom(from: string[], to: string[]) {
  if (!from.length) return;
  if (b.previewing) stopPreview();
  to.push(snapshot());
  ({ slots: b.slots, notes: b.notes, selected: b.selected } = JSON.parse(from.pop()!));
  save();
  render();
  scrollToSelected();
}

export const undo = (): void => restoreFrom(past, future);
export const redo = (): void => restoreFrom(future, past);

export function pick(name: string, at: Position | null = null): void {
  if (!core.has(name) && !find({ target: name, at })) return;
  if (!b.swapping && b.slots.length >= SET_SIZE) return;
  const where = at ? { at } : {};
  const into = b.swapping ? b.selected : -1;
  b.swapping = false;
  el<HTMLInputElement>('search').value = '';
  b.active = -1;
  peek(null);
  if (into >= 0) {
    change(() => {
      const keep = assemble([{ ...b.slots[into], target: name, ...where }], items, decoys, find)[0].types.find((t) => t.type === b.slots[into].type)?.ok;
      b.slots[into] = { target: name, type: keep ? b.slots[into].type : 'point', seed: 1, ...where };
    });
  } else {
    change(() => {
      b.slots.push({ target: name, type: 'point', seed: 1, ...where });
      b.selected = b.slots.length - 1;
    });
  }
  scrollToSelected();
  frame(marksFor(b.entries[b.selected]));
}

export function add(name: string, at?: Position | null): void {
  b.swapping = false;
  pick(name, at);
}

export function swap(index: number, name: string, at?: Position | null): void {
  b.selected = index;
  b.swapping = true;
  pick(name, at);
}

export function startSwap(): void {
  b.swapping = true;
  renderSearch();
  el('search').focus();
  el('adder').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

export function cancelSwap(): void {
  b.swapping = false;
  renderSearch();
}

export const setType = (i: number, type: string): void => change(() => { b.slots[i] = { ...b.slots[i], type }; });
export const setSeed = (i: number, seed: number): void => change(() => { b.slots[i] = { ...b.slots[i], seed }; });

export function remove(i: number): void {
  change(() => {
    b.slots.splice(i, 1);
    if (b.selected > i) b.selected -= 1;
    else if (b.selected === i) b.selected = Math.min(i, b.slots.length - 1);
  });
}

export function shift(from: number, to: number): void {
  if (from < 0 || to < 0 || from >= b.slots.length || to >= b.slots.length || from === to) return;
  const wasSelected = b.slots[b.selected];
  change(() => {
    const [moved] = b.slots.splice(from, 1);
    b.slots.splice(to, 0, moved);
    b.selected = b.slots.indexOf(wasSelected ?? moved);
  });
  scrollToSelected();
}

function scrollToSelected() {
  el('questions').children[b.selected]?.scrollIntoView({ block: 'nearest' });
}

export function select(i: number, { moveMap = true } = {}): void {
  if (b.previewing) {
    if (i >= 0 && b.entries[i]) { b.previewing.index = i; askPreview(); }
    return;
  }
  b.selected = i >= 0 && i < b.entries.length ? i : -1;
  if (b.swapping && b.selected < 0) b.swapping = false;
  renderQuestions();
  renderSearch();
  renderDay();
  renderSelection();
  scrollToSelected();
  if (moveMap && b.selected >= 0) frame(marksFor(b.entries[b.selected]));
}
